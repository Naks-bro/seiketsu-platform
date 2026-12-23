import "server-only";
import { randomUUID } from "node:crypto";
import { and, eq, inArray, like, ne, or, sql } from "drizzle-orm";
import {
  areaRequests, couponRedemptions, coupons, customers, deliveryZones, enquiries, enquiryNotes, getDb, ingredients, invoiceCounters, invoices, loyaltyLedger,
  menuItems, menuItemVariants, messageLog, orderEvents, orderItemAddons, orderItems, orders, outletMenuItems, outlets, payments, recipeLines, refunds,
  staffRoles, stockMovements, storeSettings, subscriptionDeliveries, subscriptionPayments, subscriptionPlans, subscriptions, suppliers, teamMembers,
  teamPosts, ticketMessages, tickets, waConversations, waMessages, type Db,
} from "@seiketsu/db";
import { demoPhone, type DemoStep } from "@seiketsu/core/demo";
import { DEFAULT_MESSAGING } from "@seiketsu/core/messaging";
import type { OrderStatus } from "@seiketsu/core/order-status";
import { roleEvents, teamEventFor, teamOrderText, type TeamRole } from "@seiketsu/core/team";
import { isDemoOutlet } from "./demo-mode";
import { creditOrderRefund, DEMO_SERIES } from "./invoices";
import { daysAgo, istDayStart } from "./messaging/send";
import { rupees } from "./notify-customer";
import { createPosOrder, refundOrder, transitionOrder } from "./orders";
import { publish, topics } from "./realtime";
import { postToTeam, teamOrderUpdate } from "./team";

export class DemoError extends Error {}
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

const SLUG = "demo";
const HOUR = 3600_000;
const MIN = 60_000;
const NO_TAX = { enabled: false, rateBps: 0, inclusive: true, gstin: null };
const PEOPLE = ["Aarav Mehta", "Diya Shah", "Kabir Nair", "Meera Iyer", "Rohan Kulkarni", "Sana Khan", "Vikram Rao", "Nisha Patel", "Arjun Desai", "Tara Joshi", "Imran Sheikh", "Leela Menon", "Dev Kapoor", "Ananya Bose", "Farhan Ali", "Pooja Naik"];
const AREAS = [["Yari Road", "400061"], ["Lokhandwala", "400053"], ["Four Bungalows", "400053"], ["Juhu", "400049"]] as const;

/** Repeatable "random" numbers, so every demo looks the same. */
function dice(seed: number) {
  let a = seed;
  const next = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { chance: (p: number) => next() < p, int: (lo: number, hi: number) => lo + Math.floor(next() * (hi - lo + 1)), pick: <T,>(xs: readonly T[]) => xs[Math.floor(next() * xs.length)] };
}

async function chunked<T>(rows: T[], insert: (part: T[]) => Promise<unknown>) {
  for (let i = 0; i < rows.length; i += 200) await insert(rows.slice(i, i + 200));
}

export async function demoOutlet() {
  const db = await getDb();
  const [o] = await db.select().from(outlets).where(eq(outlets.isDemo, true));
  return o ?? null;
}

type Dish = { menuItemId: string; variantId: string; name: string; label: string | null; diet: "veg" | "egg" | "non_veg" | null; price: number };

async function dishesOf(tx: Tx | Db, outletId: string): Promise<Dish[]> {
  return tx
    .select({ menuItemId: menuItems.id, variantId: menuItemVariants.id, name: menuItems.name, label: menuItemVariants.label, diet: sql<Dish["diet"]>`coalesce(${menuItemVariants.diet}, ${menuItems.diet})`, price: menuItemVariants.pricePaise })
    .from(menuItemVariants)
    .innerJoin(menuItems, eq(menuItems.id, menuItemVariants.menuItemId))
    .innerJoin(outletMenuItems, and(eq(outletMenuItems.menuItemId, menuItems.id), eq(outletMenuItems.outletId, outletId)))
    .where(and(eq(outletMenuItems.isAvailable, true), eq(menuItemVariants.isActive, true), eq(menuItems.needsReview, false), sql`${menuItems.deletedAt} is null`))
    .orderBy(menuItems.slug, menuItemVariants.sort);
}

/** Creates the demo outlet with a month of sample trading, replacing any earlier one. Returns its id. */
export async function startDemo(fromOutletId: string, ownerId: string): Promise<string> {
  if (await isDemoOutlet(fromOutletId)) throw new DemoError("You are already in the demo.");
  const db = await getDb();
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('seiketsu-demo'))`);
    await removeDemo(tx);
    return fillDemo(tx, fromOutletId, ownerId);
  });
}

export async function deleteDemo() {
  const db = await getDb();
  await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('seiketsu-demo'))`);
    await removeDemo(tx);
  });
}

/** Deletes everything that belongs to demo outlets, and nothing else: every delete is tied to an outlet marked as demo. */
async function removeDemo(tx: Tx) {
  const ids = (await tx.select({ id: outlets.id }).from(outlets).where(eq(outlets.isDemo, true))).map((o) => o.id);
  if (!ids.length) return;
  const orderIds = tx.select({ id: orders.id }).from(orders).where(inArray(orders.outletId, ids));
  const paymentIds = tx.select({ id: payments.id }).from(payments).where(inArray(payments.orderId, orderIds));
  const itemIds = tx.select({ id: orderItems.id }).from(orderItems).where(inArray(orderItems.orderId, orderIds));
  // Sample customers are the only ones with 00000 numbers.
  const people = tx.select({ id: customers.id }).from(customers).where(like(customers.phone, "00000%"));
  await tx.delete(loyaltyLedger).where(or(inArray(loyaltyLedger.orderId, orderIds), inArray(loyaltyLedger.customerId, people)));
  await tx.delete(couponRedemptions).where(inArray(couponRedemptions.orderId, orderIds));
  for (const t of [messageLog, teamPosts, teamMembers, invoices, stockMovements, tickets, waConversations, areaRequests, enquiries, coupons, subscriptionPayments, subscriptions, subscriptionPlans, deliveryZones, outletMenuItems])
    await tx.delete(t).where(inArray(t.outletId, ids));
  await tx.delete(recipeLines).where(inArray(recipeLines.ingredientId, tx.select({ id: ingredients.id }).from(ingredients).where(inArray(ingredients.outletId, ids))));
  await tx.delete(ingredients).where(inArray(ingredients.outletId, ids));
  await tx.delete(suppliers).where(inArray(suppliers.outletId, ids));
  await tx.delete(refunds).where(inArray(refunds.paymentId, paymentIds));
  await tx.delete(payments).where(inArray(payments.orderId, orderIds));
  await tx.delete(orderItemAddons).where(inArray(orderItemAddons.orderItemId, itemIds));
  await tx.delete(orderItems).where(inArray(orderItems.orderId, orderIds));
  await tx.delete(orderEvents).where(inArray(orderEvents.orderId, orderIds));
  await tx.delete(orders).where(inArray(orders.outletId, ids));
  await tx.delete(customers).where(like(customers.phone, "00000%"));
  await tx.delete(staffRoles).where(inArray(staffRoles.outletId, ids));
  await tx.delete(storeSettings).where(inArray(storeSettings.outletId, ids));
  await tx.delete(invoiceCounters).where(like(invoiceCounters.financialYear, `${DEMO_SERIES}:%`));
  await tx.delete(outlets).where(and(inArray(outlets.id, ids), eq(outlets.isDemo, true)));
}

async function fillDemo(tx: Tx, fromOutletId: string, ownerId: string): Promise<string> {
  const d = dice(20261223);
  const now = Date.now();
  const [src] = await tx.select().from(outlets).where(eq(outlets.id, fromOutletId));
  const [set] = await tx.select().from(storeSettings).where(eq(storeSettings.outletId, fromOutletId));
  const [o] = await tx
    .insert(outlets)
    .values({ slug: SLUG, name: "Seiketsu Demo", addressLines: src.addressLines, phone: src.phone, instagram: src.instagram, mapUrl: src.mapUrl, lat: src.lat, lng: src.lng, isActive: false, isDemo: true })
    .returning();
  const outletId = o.id;
  await tx.insert(storeSettings).values({
    ...set, outletId, temporarilyClosed: false, closureMessage: null, deliveryEnabled: true, announcement: null,
    messaging: { ...DEFAULT_MESSAGING, rates: set.messaging?.rates ?? DEFAULT_MESSAGING.rates },
  });
  await tx.insert(staffRoles).values({ staffUserId: ownerId, outletId, role: "owner" });
  const avail = await tx.select().from(outletMenuItems).where(eq(outletMenuItems.outletId, fromOutletId));
  await chunked(avail.map((a) => ({ ...a, outletId })), (p) => tx.insert(outletMenuItems).values(p));
  const dishes = await dishesOf(tx, outletId);
  if (!dishes.length) throw new DemoError("Add at least one available dish before starting the demo.");

  // Customers, coupons
  const people = await tx.insert(customers).values(PEOPLE.map((name, i) => ({ name, phone: demoPhone(i + 1), email: `${name.split(" ")[0].toLowerCase()}@example.com`, tags: i < 3 ? ["Regular"] : [] }))).returning();
  const [coupon] = await tx.insert(coupons).values([
    { outletId, code: "DEMO10", description: "Sample: 10% off", kind: "percent", value: 10, perCustomerLimit: null },
    { outletId, code: "DEMOFLAT50", description: "Sample: Rs. 50 off", kind: "flat", value: 5000, minSubtotalPaise: 40000, perCustomerLimit: null },
  ]).returning();

  // A month of orders, then the ones in progress right now
  type Plan = { at: number; status: OrderStatus; reason?: string };
  const plan: Plan[] = [];
  for (let day = 30; day >= 0; day--) {
    const start = istDayStart(daysAgo(day)).getTime();
    for (let n = d.int(5, 11); n > 0; n--) {
      const at = start + d.pick([9, 10, 12, 13, 13, 14, 17, 19, 20, 20, 21]) * HOUR + d.int(0, 59) * MIN;
      if (at < now - 90 * MIN) plan.push(d.chance(0.05) ? { at, status: d.chance(0.5) ? "rejected" : "cancelled", reason: d.pick(["Ingredient out of stock", "Customer asked to cancel", "Outside delivery area"]) } : { at, status: "completed" });
    }
  }
  plan.sort((a, b) => a.at - b.at);
  const live: OrderStatus[] = ["out_for_delivery", "out_for_delivery", "ready", "preparing", "preparing", "accepted", "placed", "placed"];
  live.forEach((status, i) => plan.push({ at: now - (45 - i * 5) * MIN, status }));

  const oRows: (typeof orders.$inferInsert & { id: string; orderNumber: string; placedAt: Date })[] = [];
  const iRows: (typeof orderItems.$inferInsert)[] = [];
  const eRows: (typeof orderEvents.$inferInsert)[] = [];
  const pRows: (typeof payments.$inferInsert & { id: string })[] = [];
  const rRows: (typeof refunds.$inferInsert & { orderId: string })[] = [];
  const cRows: (typeof couponRedemptions.$inferInsert)[] = [];
  const mRows: (typeof messageLog.$inferInsert)[] = [];
  const tRows: (typeof teamPosts.$inferInsert)[] = [];
  plan.forEach((p, n) => {
    const id = randomUUID();
    const who = d.pick(people);
    const source = p.status === "out_for_delivery" ? "web" : d.pick(["web", "web", "web", "pos", "pos", "qr"] as const);
    const fulfilment = p.status === "out_for_delivery" || (source === "web" && d.chance(0.65)) ? ("delivery" as const) : ("pickup" as const);
    const lines = Array.from({ length: d.int(1, 3) }, () => ({ dish: d.pick(dishes), quantity: d.chance(0.25) ? 2 : 1 }));
    const subtotal = lines.reduce((s, l) => s + l.dish.price * l.quantity, 0);
    const discount = source === "web" && d.chance(0.12) ? Math.round(subtotal / 1000) * 100 : 0;
    const delivery = fulfilment === "delivery" ? 3000 : 0;
    const total = subtotal - discount + delivery;
    const failed = p.status === "rejected" || p.status === "cancelled";
    const at = new Date(p.at);
    const end = p.status === "completed" || failed ? new Date(p.at + (failed ? 6 : d.int(18, 48)) * MIN) : null;
    const area = d.pick(AREAS);
    const orderNumber = `DEMO-${1001 + n}`;
    const row = {
      id, outletId, orderNumber, publicToken: `demo_${randomUUID()}`, customerId: who.id, customerName: who.name, customerPhone: who.phone, customerEmail: who.email, source, fulfilment, status: p.status,
      paymentState: failed ? ("refunded" as const) : ("paid" as const), address: fulfilment === "delivery" ? { line1: `${d.int(1, 90)}, Sample Building, ${area[0]}`, pincode: area[1] } : null,
      tableLabel: source === "qr" ? `Table ${d.int(1, 8)}` : null, subtotalPaise: subtotal, discountPaise: discount, couponCode: discount ? "DEMO10" : null, deliveryFeePaise: delivery, totalPaise: total, taxSnapshot: NO_TAX,
      issuerSnapshot: { name: "Seiketsu Demo", addressLines: src.addressLines, phone: src.phone, instagram: src.instagram }, statusReason: p.reason ?? null, invoiceNumber: `${DEMO_SERIES}/S/${String(n + 1).padStart(5, "0")}`,
      stockDeductedAt: at, placedAt: at, completedAt: p.status === "completed" ? end : null, createdAt: at,
    };
    oRows.push(row);
    for (const l of lines) iRows.push({ orderId: id, menuItemId: l.dish.menuItemId, variantId: l.dish.variantId, itemName: l.dish.name, variantLabel: l.dish.label, diet: l.dish.diet, unitPricePaise: l.dish.price, quantity: l.quantity, lineTotalPaise: l.dish.price * l.quantity });
    eRows.push({ orderId: id, toStatus: "placed", actorType: source === "pos" ? "staff" : "system", createdAt: at });
    if (p.status !== "placed") eRows.push({ orderId: id, fromStatus: "placed", toStatus: p.status, actorType: "staff", actorId: ownerId, note: p.reason ?? null, createdAt: end ?? new Date(Math.min(now, p.at + 5 * MIN)) });
    const paymentId = randomUUID();
    const provider = source === "pos" ? d.pick(["cash", "counter_upi", "counter_card"]) : "razorpay";
    const fee = provider === "razorpay" ? Math.round(total * 0.02) : null;
    pRows.push({ id: paymentId, orderId: id, provider, razorpayOrderId: provider === "razorpay" ? `demo_o_${id}` : null, razorpayPaymentId: provider === "razorpay" ? `demo_p_${id}` : null, amountPaise: total, status: failed ? "refunded" : "captured", method: provider === "cash" ? "cash" : "upi", refundedPaise: failed ? total : 0, feePaise: fee, feeTaxPaise: fee === null ? null : Math.round(fee * 0.18), createdAt: at });
    if (failed) rRows.push({ orderId: id, paymentId, razorpayRefundId: `demo_r_${id}`, amountPaise: total, status: "processed", reason: p.reason, createdBy: ownerId, createdAt: end! });
    if (discount) cRows.push({ couponId: coupon.id, orderId: id, customerPhone: who.phone, discountPaise: discount, createdAt: at });
    if (source !== "pos" && p.at > now - 7 * 24 * HOUR) {
      const vars = { name: who.name.split(" ")[0], order: orderNumber };
      mRows.push({ outletId, orderId: id, customerId: who.id, channel: "whatsapp", kind: "order_placed", category: "utility", recipient: who.phone, provider: "demo", status: d.chance(0.7) ? "read" : "delivered", costMilliPaise: 13600, vars, createdAt: at });
      mRows.push({ outletId, orderId: id, customerId: who.id, channel: "email", kind: "order_placed", category: "utility", recipient: who.email!, provider: "demo", status: "delivered", vars, createdAt: at });
    }
    if (n >= plan.length - 16) {
      const text = (s: OrderStatus) => teamOrderText(s, { ...row, total: rupees(total), reason: p.reason, items: lines.map((l) => ({ name: l.dish.name, quantity: l.quantity, diet: l.dish.diet })) });
      tRows.push({ outletId, event: "new_order", body: text("placed"), source: "system", orderId: id, dedupeKey: `order:${id}:placed`, createdAt: at });
      const ev = teamEventFor(p.status);
      if (p.status !== "placed" && ev) tRows.push({ outletId, event: ev, body: text(p.status), source: "system", orderId: id, dedupeKey: `order:${id}:${p.status}`, createdAt: end ?? new Date(p.at + 5 * MIN) });
    }
  });
  await chunked(oRows, (p) => tx.insert(orders).values(p));
  await chunked(iRows, (p) => tx.insert(orderItems).values(p));
  await chunked(eRows, (p) => tx.insert(orderEvents).values(p));
  await chunked(pRows, (p) => tx.insert(payments).values(p));
  await chunked(rRows.map((r) => ({ paymentId: r.paymentId, razorpayRefundId: r.razorpayRefundId, amountPaise: r.amountPaise, status: r.status, reason: r.reason, createdBy: r.createdBy, createdAt: r.createdAt })), (p) => tx.insert(refunds).values(p));
  await chunked(cRows, (p) => tx.insert(couponRedemptions).values(p));
  await chunked(mRows, (p) => tx.insert(messageLog).values(p));
  // Real credit notes for the last few refunds, so Invoices shows both kinds
  for (const r of rRows.slice(-4)) {
    const [full] = await tx.select().from(orders).where(eq(orders.id, r.orderId));
    await creditOrderRefund(tx, full, { ref: r.razorpayRefundId!, amountPaise: r.amountPaise, at: r.createdAt as Date });
  }

  // Team: one person per role
  const crew: [string, TeamRole][] = [["Demo Manager", "manager"], ["Demo Counter", "counter"], ["Demo Kitchen", "kitchen"], ["Demo Rider", "rider"], ["Demo Client Services", "client_services"]];
  await tx.insert(teamMembers).values(crew.map(([name, role], i) => ({ outletId, name, role, email: `${role.replace("_", "")}@example.com`, phone: demoPhone(90001 + i), events: roleEvents(role), lastInboundAt: new Date(now - HOUR) })));
  tRows.push({ outletId, event: "chat", body: "Traffic near Lokhandwala, next drop will be 10 minutes late", source: "whatsapp", authorName: "Demo Rider", createdAt: new Date(now - 12 * MIN) });
  tRows.push({ outletId, event: "chat", body: "Noted, I will tell the customer", source: "admin", authorName: "Demo Client Services", createdAt: new Date(now - 10 * MIN) });
  await tx.insert(teamPosts).values(tRows);

  // Stock
  const [farm, dairy] = await tx.insert(suppliers).values([{ outletId, name: "Sample Greens Supplier", phone: demoPhone(80001) }, { outletId, name: "Sample Dairy", phone: demoPhone(80002) }]).returning();
  const stock: [string, "g" | "ml" | "pc", number, number, number, string][] = [
    ["Kale", "g", 400, 1000, 40, farm.id], ["Lettuce", "g", 4200, 1500, 30, farm.id], ["Cucumber", "g", 6000, 2000, 6, farm.id], ["Avocado", "pc", 5, 8, 9000, farm.id],
    ["Quinoa", "g", 7500, 2000, 50, farm.id], ["Paneer", "g", 3200, 1500, 42, dairy.id], ["Greek yoghurt", "g", 5200, 2000, 28, dairy.id], ["Almond milk", "ml", 9000, 3000, 25, dairy.id],
  ];
  const ing = await tx.insert(ingredients).values(stock.map(([name, unit, qty, reorder, cost, supplierId]) => ({ outletId, name, unit, stockMilli: qty * 1000, reorderMilli: reorder * 1000, costMilliPaise: cost * 1000, supplierId }))).returning();
  await tx.insert(stockMovements).values(ing.flatMap((g, i) => {
    const [, , qty, , cost, supplierId] = stock[i];
    return [
      { outletId, ingredientId: g.id, kind: "purchase" as const, deltaMilli: qty * 2000, stockAfterMilli: qty * 2000, costMilliPaise: cost * 1000, totalPaise: qty * 2 * cost, supplierId, reference: `BILL-${100 + i}`, staffId: ownerId, createdAt: daysAgo(6) },
      { outletId, ingredientId: g.id, kind: "wastage" as const, deltaMilli: -qty * 1000, stockAfterMilli: qty * 1000, costMilliPaise: cost * 1000, note: "Sample usage and trimming", staffId: ownerId, createdAt: daysAgo(1) },
    ];
  }));

  // Subscriptions
  const plans = await tx.insert(subscriptionPlans).values([
    { outletId, slug: "demo-weekday", name: "Sample Weekday Lunch", tagline: "Monday to Friday", mealsTotal: 20, durationDays: 28, deliveryDays: ["mon", "tue", "wed", "thu", "fri"], includes: ["One bowl a day"], pricePaise: 599900, isActive: true, sort: 1 },
    { outletId, slug: "demo-juice", name: "Sample Juice Week", tagline: "Seven days", mealsTotal: 7, durationDays: 7, deliveryDays: ["mon", "tue", "wed", "thu", "fri", "sat", "sun"], includes: ["One juice a day"], pricePaise: 129900, isActive: true, sort: 2 },
  ]).returning();
  const day = (n: number) => new Date(now + 330 * MIN - n * 24 * HOUR).toISOString().slice(0, 10);
  const subs = await tx.insert(subscriptions).values(([["active", 10], ["active", 4], ["paused", 8], ["completed", 30], ["pending", -2]] as const).map(([status, ago], i) => {
    const pl = plans[i % 2];
    return { outletId, planId: pl.id, publicToken: `demo_${randomUUID()}`, planName: pl.name, name: people[i].name, phone: people[i].phone, email: people[i].email, address: `${10 + i}, Sample Building, Versova`, pincode: "400061", startDate: day(ago), endDate: status === "pending" ? null : day(ago - pl.durationDays), pausedOn: status === "paused" ? day(1) : null, status, mealsTotal: pl.mealsTotal, mealsUsed: status === "completed" ? pl.mealsTotal : status === "pending" ? 0 : 2, durationDays: pl.durationDays, deliveryDays: pl.deliveryDays, pricePaise: pl.pricePaise, paidAt: status === "pending" ? null : daysAgo(Math.max(ago, 0)), paymentNote: status === "pending" ? null : "Sample payment" };
  })).returning();
  await tx.insert(subscriptionDeliveries).values(subs.filter((s) => s.status === "active" || s.status === "paused").flatMap((s) => [2, 1].map((n) => ({ subscriptionId: s.id, date: day(n), status: "delivered", staffId: ownerId }))));

  // Customer care
  const chats: [number, "bot" | "open" | "resolved", boolean, [("in" | "out"), string][]][] = [
    [0, "open", true, [["in", "Hi"], ["out", "Welcome to Seiketsu. How can we help?"], ["in", "Can I change my delivery address?"]]],
    [3, "open", true, [["in", "Do you do bulk orders for an office of 40?"]]],
    [5, "bot", false, [["in", "Menu"], ["out", "Here is today's menu."]]],
    [7, "resolved", false, [["in", "Thank you, the bowl was great"], ["out", "So glad you liked it. See you soon."]]],
  ];
  for (const [i, status, needsHuman, msgs] of chats) {
    const last = new Date(now - (i + 1) * 9 * MIN);
    const [c] = await tx.insert(waConversations).values({ outletId, phone: people[i].phone, name: people[i].name, status, needsHuman, unread: needsHuman ? 1 : 0, lastMessageAt: last, lastInboundAt: last, lastPreview: msgs[msgs.length - 1][1] }).returning();
    await tx.insert(waMessages).values(msgs.map(([direction, body], k) => ({ conversationId: c.id, direction, body, status: direction === "in" ? ("received" as const) : ("read" as const), sentBy: direction === "in" ? ("customer" as const) : ("bot" as const), createdAt: new Date(last.getTime() - (msgs.length - 1 - k) * MIN) })));
  }
  const help: [string, string, string, string, number][] = [["Missing juice in my order", "order", "open", "high", 1], ["Pause my plan for a week", "subscription", "waiting", "normal", 2], ["Loved the new wrap", "feedback", "resolved", "normal", 6]];
  for (const [subject, category, status, priority, i] of help) await insertTicket(tx, outletId, people[i], { subject, category, status, priority });
  const [lunch] = await tx.insert(enquiries).values([
    { outletId, name: people[8].name, phone: people[8].phone, email: people[8].email!, location: "Andheri East", interest: "corporate", message: "Lunch for 25 people every Friday", createdAt: daysAgo(1) },
    { outletId, name: people[9].name, phone: people[9].phone, email: people[9].email!, location: "Bandra", interest: "subscriptions", message: "Do you have a high-protein plan?", contactedAt: daysAgo(1), createdAt: daysAgo(3) },
  ]).returning();
  await tx.insert(enquiryNotes).values({ enquiryId: lunch.id, body: "Called. Wants a tasting before deciding. Send the bulk menu.", authorId: ownerId, authorName: "Priya (sample)" });
  await tx.insert(areaRequests).values([["400050", "Bandra West"], ["400050", "Bandra West"], ["400050", "Pali Hill"], ["400076", "Powai"]].map(([pincode, area], i) => ({ outletId, pincode, area, name: people[10 + i].name, phone: people[10 + i].phone, createdAt: daysAgo(i + 1) })));
  return outletId;
}

async function insertTicket(tx: Tx | Db, outletId: string, who: typeof customers.$inferSelect, t: { subject: string; category: string; status: string; priority: string }) {
  const [row] = await tx.insert(tickets).values({ ...t, outletId, number: `DEMO-T-${randomUUID().slice(0, 6)}`, publicToken: `demo_${randomUUID()}`, source: "contact", name: who.name, phone: who.phone, email: who.email, customerId: who.id }).returning();
  await tx.insert(ticketMessages).values({ ticketId: row.id, author: "customer", body: t.subject });
}

// ── Live simulation ────────────────────────────────────────────────

/** A paid sample order, as it looks once the customer's payment lands. Asking twice for the same run returns the same order. */
async function placeOrder(outletId: string, run: string, key: string, opts: { fulfilment: "pickup" | "delivery"; source: "web" | "qr"; person: number }) {
  const db = await getDb();
  const token = `demo_${run}_${key}`;
  const [exists] = await db.select().from(orders).where(eq(orders.publicToken, token));
  if (exists) return exists;
  const [who] = await db.select().from(customers).where(eq(customers.phone, demoPhone(opts.person)));
  const all = await dishesOf(db, outletId);
  if (!who || !all.length) throw new DemoError("The sample data is incomplete. Reset the demo and try again.");
  const lines = [all[opts.person % all.length], all[(opts.person * 7) % all.length]];
  const subtotal = lines.reduce((s, l) => s + l.price, 0);
  const delivery = opts.fulfilment === "delivery" ? 3000 : 0;
  const order = await db.transaction(async (tx) => {
    const now = new Date();
    const [o] = await tx.insert(orders).values({
      outletId, orderNumber: `DEMO-${run.slice(0, 4).toUpperCase()}-${opts.person}`, publicToken: token, customerId: who.id, customerName: who.name, customerPhone: who.phone, customerEmail: who.email, source: opts.source, fulfilment: opts.fulfilment, status: "placed", paymentState: "paid",
      address: opts.fulfilment === "delivery" ? { line1: "12, Sample Building, Yari Road", pincode: "400061" } : null, tableLabel: opts.source === "qr" ? "Table 4" : null, subtotalPaise: subtotal, deliveryFeePaise: delivery, totalPaise: subtotal + delivery, taxSnapshot: NO_TAX,
      invoiceNumber: `${DEMO_SERIES}/L/${run.slice(0, 8)}-${opts.person}`, stockDeductedAt: now, placedAt: now,
    }).returning();
    await tx.insert(orderItems).values(lines.map((l) => ({ orderId: o.id, menuItemId: l.menuItemId, variantId: l.variantId, itemName: l.name, variantLabel: l.label, diet: l.diet, unitPricePaise: l.price, quantity: 1, lineTotalPaise: l.price })));
    await tx.insert(orderEvents).values({ orderId: o.id, toStatus: "placed", actorType: "system" });
    await tx.insert(payments).values({ orderId: o.id, provider: "razorpay", razorpayOrderId: `demo_o_${o.id}`, razorpayPaymentId: `demo_p_${o.id}`, amountPaise: o.totalPaise, status: "captured", method: "upi" });
    return o;
  });
  await publish(topics.outlet(outletId), "orders_changed");
  await teamOrderUpdate(order.id, "placed");
  return order;
}

/** Plays one step of the simulation, using the same code real orders go through. `run` ties the steps of one run together. */
export async function playDemoStep(step: DemoStep, run: string, staff: { id: string; outletId: string }) {
  const outletId = staff.outletId;
  if (!(await isDemoOutlet(outletId))) throw new DemoError("Open the demo first.");
  const db = await getDb();
  const find = async (key: string) => {
    const [o] = await db.select().from(orders).where(and(eq(orders.publicToken, `demo_${run}_${key}`), eq(orders.outletId, outletId)));
    if (!o) throw new DemoError("Start the simulation from the beginning.");
    return o;
  };
  const move = async (key: string, to: OrderStatus, reason?: string) => {
    const o = await find(key);
    if (o.status !== to) await transitionOrder({ orderId: o.id, to, staffId: staff.id, outletId, reason });
  };
  const person = async (n: number) => (await db.select().from(customers).where(eq(customers.phone, demoPhone(n))))[0];

  switch (step) {
    case "web_new": return void (await placeOrder(outletId, run, "web", { fulfilment: "delivery", source: "web", person: 1 }));
    case "web_accept": return move("web", "accepted");
    case "web_prepare": return move("web", "preparing");
    case "web_ready": return move("web", "ready");
    case "web_out": return move("web", "out_for_delivery");
    case "web_done": return move("web", "completed");
    case "pickup_new": return void (await placeOrder(outletId, run, "pickup", { fulfilment: "pickup", source: "qr", person: 2 }));
    case "pickup_ready": {
      for (const to of ["accepted", "preparing", "ready"] as const) await move("pickup", to);
      return;
    }
    case "pickup_done": return move("pickup", "completed");
    case "reject_new": return void (await placeOrder(outletId, run, "reject", { fulfilment: "delivery", source: "web", person: 3 }));
    case "reject": return move("reject", "rejected", "Avocado has run out");
    case "refund": {
      const o = await find("reject");
      if (o.paymentState !== "refunded") await refundOrder({ orderId: o.id, staffId: staff.id, outletId, reason: "Avocado has run out" });
      return;
    }
    case "counter_sale": {
      const [dish] = (await dishesOf(db, outletId)).slice(-1);
      await createPosOrder({ lines: [{ menuItemId: dish.menuItemId, variantId: dish.variantId, addOnIds: [], quantity: 2 }], payment: "cash", customerName: "Walk-in" }, staff);
      return;
    }
    case "late":
      return void (await postToTeam({ outletId, event: "chat", body: "Stuck at the signal near Yari Road, 10 minutes late", source: "whatsapp", authorName: "Demo Rider", dedupeKey: `demo:${run}:late` }));
    case "low_stock":
      return void (await postToTeam({ outletId, event: "alert", body: "Running low: Kale (400 g), Avocado (5 pc).", source: "system", dedupeKey: `demo:${run}:stock` }));
    case "customer_chat": {
      const who = await person(4);
      const body = "Can I talk to someone about my order?";
      const now = new Date();
      const [c] = await db.insert(waConversations).values({ outletId, phone: who.phone, name: who.name, status: "open", needsHuman: true, unread: 1, lastMessageAt: now, lastInboundAt: now, lastPreview: body })
        .onConflictDoUpdate({ target: [waConversations.outletId, waConversations.phone], set: { status: "open", needsHuman: true, unread: sql`${waConversations.unread} + 1`, lastMessageAt: now, lastInboundAt: now, lastPreview: body } }).returning();
      await db.insert(waMessages).values({ conversationId: c.id, direction: "in", body, status: "received", sentBy: "customer" });
      await publish(topics.outlet(outletId), "whatsapp");
      return;
    }
    case "ticket": return insertTicket(db, outletId, await person(5), { subject: "Wrong dressing in my bowl", category: "food", status: "open", priority: "high" });
    case "enquiry": {
      const who = await person(6);
      await db.insert(enquiries).values({ outletId, name: who.name, phone: who.phone, email: who.email!, location: "Goregaon", interest: "catering", message: "Breakfast for a 60-person event next month" });
      return;
    }
  }
}

/** The outlet to return to when leaving the demo. */
export async function realOutletFor(staffId: string) {
  const db = await getDb();
  const [r] = await db.select({ id: outlets.id }).from(staffRoles).innerJoin(outlets, eq(outlets.id, staffRoles.outletId)).where(and(eq(staffRoles.staffUserId, staffId), ne(outlets.isDemo, true))).orderBy(outlets.createdAt).limit(1);
  return r?.id ?? null;
}
