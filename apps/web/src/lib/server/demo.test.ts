/** Demo mode: fills every area, plays the full simulation through the real order code, and leaves nothing behind. */
import { beforeAll, describe, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";
import { DEMO_STEPS } from "@seiketsu/core/demo";

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "pglite:memory";
process.env.PAYMENTS_MODE = "simulator";
process.env.MESSAGING_MODE = "live";
process.env.WHATSAPP_ACCESS_TOKEN = "fixture";
process.env.WHATSAPP_PHONE_NUMBER_ID = "1";
process.env.WHATSAPP_PAID_TEMPLATES = "on";

const sent: string[] = [];
let db: import("@seiketsu/db").Db;
let dbm: typeof import("@seiketsu/db");
let demo: typeof import("./demo");
let mainId = "";
let ownerId = "";
let before: Record<string, string>;

const rowsOf = (r: unknown) => (Array.isArray(r) ? r : (r as { rows: unknown[] }).rows) as Record<string, string>[];
/** A fingerprint of every table, so any row added, changed or lost anywhere shows up. */
async function snapshot() {
  const tables = rowsOf(await db.execute(sql`select tablename from pg_tables where schemaname = 'public' order by 1`)).map((t) => t.tablename);
  const out: Record<string, string> = {};
  for (const t of tables) out[t] = rowsOf(await db.execute(sql.raw(`select count(*) || ':' || coalesce(md5(string_agg(x::text, '|' order by x::text)), '') as v from "${t}" x`)))[0].v;
  return out;
}

beforeAll(async () => {
  vi.stubGlobal("fetch", async (_u: unknown, init?: { body?: string }) => {
    sent.push(String(init?.body));
    return new Response(JSON.stringify({ messages: [{ id: `wamid.${sent.length}` }] }));
  });
  dbm = await import("@seiketsu/db");
  const { runMigrations } = await import("../../../../../packages/db/src/migrate.ts");
  const { seed } = await import("../../../../../packages/db/src/seed.ts");
  const conn = await dbm.getConn();
  await runMigrations(conn);
  mainId = (await seed(conn.db)).outletId;
  db = conn.db;
  ownerId = (await db.insert(dbm.staffUsers).values({ email: "o@test.local", name: "Owner", passwordHash: "x" }).returning())[0].id;
  await db.insert(dbm.staffRoles).values({ staffUserId: ownerId, outletId: mainId, role: "owner" });
  demo = await import("./demo");
  // A real order placed at the counter must survive untouched.
  const { createPosOrder } = await import("./orders");
  const [v] = await db.select().from(dbm.menuItemVariants).limit(1);
  await db.update(dbm.menuItems).set({ needsReview: false });
  await createPosOrder({ lines: [{ menuItemId: v.menuItemId, variantId: v.id, addOnIds: [], quantity: 1 }], payment: "cash", customerName: "Real person", phone: "9820012345" }, { id: ownerId, outletId: mainId });
  await vi.waitFor(() => expect(sent.length).toBe(1), { timeout: 5000 }); // the real customer's own message
  await new Promise((r) => setTimeout(r, 200));
  expect(sent[0]).toContain("919820012345");
  sent.length = 0;
  before = await snapshot();
});

describe("demo", () => {
  let id = "";

  it("fills every admin area in its own hidden outlet", async () => {
    id = await demo.startDemo(mainId, ownerId);
    const { salesReport } = await import("./reports");
    const day = 86_400_000;
    const r = await salesReport(id, { from: new Date(Date.now() - 31 * day), to: new Date(Date.now() + day) } as never);
    expect(r.totals.orders).toBeGreaterThan(100);
    expect(r.byDay.length).toBeGreaterThan(25);
    for (const t of [dbm.teamMembers, dbm.teamPosts, dbm.ingredients, dbm.stockMovements, dbm.subscriptions, dbm.invoices, dbm.waConversations, dbm.tickets, dbm.enquiries, dbm.areaRequests, dbm.coupons, dbm.messageLog]) {
      const n = (await db.select().from(t)).filter((x) => x.outletId === id).length;
      expect(n).toBeGreaterThan(0);
    }
    const { activeOutlets } = await import("./outlets");
    expect((await activeOutlets()).map((o) => o.id)).toEqual([mainId]);
  });

  it("plays the whole simulation, tells only the real person added, and repeats a step safely", async () => {
    await db.insert(dbm.teamMembers).values({ outletId: id, name: "Tester", phone: "9820099999", role: "rider", events: ["ready", "out_for_delivery", "delivered", "chat"], lastInboundAt: new Date() });
    const run = crypto.randomUUID();
    const staff = { id: ownerId, outletId: id };
    for (const s of DEMO_STEPS) await demo.playDemoStep(s.key, run, staff);
    await demo.playDemoStep("web_new", run, staff);
    await demo.playDemoStep("web_done", run, staff);
    await demo.playDemoStep("refund", run, staff);
    const mine = (await db.select().from(dbm.orders)).filter((o) => o.publicToken.startsWith(`demo_${run}`));
    expect(mine.map((o) => `${o.publicToken.split("_")[2]}:${o.status}:${o.paymentState}`).sort()).toEqual(["pickup:completed:paid", "reject:rejected:refunded", "web:completed:paid"]);
    await vi.waitFor(() => expect(sent.length).toBeGreaterThanOrEqual(5), { timeout: 5000 });
    await new Promise((r) => setTimeout(r, 300));
    expect(sent.filter((b) => !b.includes("919820099999") || !b.includes("[DEMO]"))).toEqual([]);
    expect(sent.some((b) => b.includes("New order"))).toBe(false);
  });

  it("clears completely: every other row in every table is exactly as before", async () => {
    await demo.startDemo(mainId, ownerId); // starting again replaces the first one
    await demo.deleteDemo();
    const after = await snapshot();
    // Audit history is kept on purpose, and the WhatsApp counter holds the real messages just sent.
    for (const t of ["audit_log", "rate_limits", "whatsapp_usage"]) { delete after[t]; delete before[t]; }
    expect(after).toEqual(before);
  });

  it("does not use up real order or bill numbers", async () => {
    const { createPosOrder } = await import("./orders");
    const [v] = await db.select().from(dbm.menuItemVariants).limit(1);
    const o = await createPosOrder({ lines: [{ menuItemId: v.menuItemId, variantId: v.id, addOnIds: [], quantity: 1 }], payment: "cash" }, { id: ownerId, outletId: mainId });
    const all = (await db.select().from(dbm.orders)).filter((x) => x.outletId === mainId).sort((a, b) => a.orderNumber.localeCompare(b.orderNumber));
    const n = (s: string | null) => Number(s!.match(/(\d+)$/)![1]);
    expect(all).toHaveLength(2);
    expect(o).toBeTruthy();
    expect(n(all[1].orderNumber) - n(all[0].orderNumber)).toBe(1);
    expect(n(all[1].invoiceNumber) - n(all[0].invoiceNumber)).toBe(1);
  });
});
