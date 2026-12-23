import "server-only";
import { asc, eq, inArray } from "drizzle-orm";
import { getDb, messageLog, orderItems, orders, outlets, teamMembers, teamPosts } from "@seiketsu/db";
import { teamEventFor, teamInboundKind, teamOrderText, type TeamEvent, type TeamOrderChange } from "@seiketsu/core/team";
import { phoneFromWhatsApp } from "@seiketsu/core/whatsapp-login";
import { incomingMessages, SERVICE_WINDOW_MS } from "@seiketsu/core/whatsapp-replies";
import { isDemoContact } from "@seiketsu/core/demo";
import { runAfter } from "./after";
import { isDemoOutlet } from "./demo-mode";
import { env } from "./env";
import { emailHtml } from "./messaging/email-html";
import { channelReady } from "./messaging/providers";
import { istMonthStart, sendMessage } from "./messaging/send";
import { rupees } from "./notify-customer";
import { rateLimit, reserveWhatsAppServiceReply } from "./rate-limit";
import { publish, topics } from "./realtime";
import { sendText } from "./wa-meta";

export type TeamMember = typeof teamMembers.$inferSelect;
export type TeamPost = typeof teamPosts.$inferSelect;

/**
 * Free WhatsApp replies are shared with customers (1,000 a month per number, counted per person reached), so the
 * team gets its own smaller share. When it is used up, updates carry on by email and in Admin → Team room.
 */
export const TEAM_WHATSAPP_MONTHLY = Number(process.env.WHATSAPP_TEAM_MONTHLY) || 400;
const TEAM_ALLOWANCE_KEY = "wa:team-month";

export const whatsappOpen = (m: Pick<TeamMember, "lastInboundAt">, now = Date.now()) =>
  !!m.lastInboundAt && m.lastInboundAt.getTime() + SERVICE_WINDOW_MS > now;

type NewPost = {
  outletId: string;
  event: TeamEvent;
  body: string;
  source: "system" | "admin" | "whatsapp";
  authorName?: string | null;
  orderId?: string | null;
  dedupeKey?: string | null;
};

/** Adds a post to the feed and passes it on to members. Returns null if it was already posted. */
export async function postToTeam(p: NewPost, skipPhone?: string | null): Promise<TeamPost | null> {
  const db = await getDb();
  const [post] = await db.insert(teamPosts).values(p).onConflictDoNothing({ target: teamPosts.dedupeKey }).returning();
  if (!post) return null;
  runAfter(async () => {
    await publish(topics.outlet(p.outletId), "team");
    await fanOut(post, skipPhone ?? null);
  });
  return post;
}

export const teamPostText = (p: Pick<TeamPost, "authorName" | "body">) => (p.authorName ? `${p.authorName}: ${p.body}` : p.body);

async function fanOut(post: TeamPost, skipPhone: string | null) {
  if (env.messaging.mode === "disabled") return;
  const db = await getDb();
  const all = await db.select().from(teamMembers).where(eq(teamMembers.outletId, post.outletId)).orderBy(asc(teamMembers.createdAt));
  const members = all.filter((m) => m.events.includes(post.event));
  // Real people can be added to the demo to try it, so their copies say what they are. Sample people get nothing.
  const demo = await isDemoOutlet(post.outletId);
  const text = `${demo ? "[DEMO] " : ""}${teamPostText(post)}`;

  const emails = members.flatMap((m) => (m.email && !isDemoContact(m.email) ? [m.email] : []));
  const jobs: Promise<unknown>[] = [];
  if (emails.length && channelReady("email")) {
    const link = post.orderId ? { label: "Open order", href: `${env.siteUrl}/admin/orders/${post.orderId}` } : { label: "Open team room", href: `${env.siteUrl}/admin/team` };
    const subject = text.split("\n")[0].slice(0, 120);
    // One email addressed to everyone, so "Reply all" works like a group.
    jobs.push(sendMessage({ kind: "team_update", channel: "email", to: emails.join(", "), vars: { message: text }, outletId: post.outletId, orderId: post.orderId, ignoreBudget: true, email: { subject, html: emailHtml(text, link) } }));
  }
  for (const m of members) if (m.phone && !isDemoContact(m.phone) && m.phone !== skipPhone && whatsappOpen(m)) jobs.push(sendTeamWhatsApp(m.phone, text, post));
  await Promise.all(jobs);
}

async function sendTeamWhatsApp(phone: string, body: string, post: Pick<TeamPost, "outletId" | "orderId">) {
  if (!channelReady("whatsapp")) return;
  if (!(await rateLimit(TEAM_ALLOWANCE_KEY, TEAM_WHATSAPP_MONTHLY, 31 * 86_400, istMonthStart()))) return;
  if (!(await reserveWhatsAppServiceReply())) return;
  const db = await getDb();
  const [row] = await db
    .insert(messageLog)
    .values({ outletId: post.outletId, orderId: post.orderId, channel: "whatsapp", kind: "team_update", category: "service", recipient: phone, provider: "meta", status: "queued", costMilliPaise: 0 })
    .returning({ id: messageLog.id });
  try {
    const providerMessageId = await sendText(phone, body);
    await db.update(messageLog).set({ status: "sent", providerMessageId }).where(eq(messageLog.id, row.id));
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    await db.update(messageLog).set({ status: "failed", error }).where(eq(messageLog.id, row.id));
    console.error("[team] whatsapp failed:", error);
  }
}

/** Tells the team about an order change. Safe to call twice: each change of an order is posted once. */
export async function teamOrderUpdate(orderId: string, change: TeamOrderChange, extra: { amountPaise?: number } = {}) {
  const event = teamEventFor(change);
  if (!event) return;
  const db = await getDb();
  const [o] = await db.select().from(orders).where(eq(orders.id, orderId));
  if (!o) return;
  const items = await db.select({ name: orderItems.itemName, quantity: orderItems.quantity, diet: orderItems.diet }).from(orderItems).where(eq(orderItems.orderId, orderId));
  const body = teamOrderText(change, { ...o, total: rupees(extra.amountPaise ?? o.totalPaise), reason: o.statusReason, items });
  await postToTeam({ outletId: o.outletId, event, body, source: "system", orderId, dedupeKey: `order:${orderId}:${change}` });
}

type WaPayload = { entry?: { changes?: { value?: { messages?: { id?: string }[] } }[] }[] };

/**
 * Takes team members' messages out of a WhatsApp delivery: they go to the team, not to the customer inbox or the
 * assistant. Returns the delivery with only the customers' messages left.
 */
export async function takeTeamMessages<T>(payload: T): Promise<T> {
  const incoming = incomingMessages(payload as Parameters<typeof incomingMessages>[0]);
  const phones = [...new Set(incoming.flatMap((m) => phoneFromWhatsApp(m.from) ?? []))];
  if (!phones.length) return payload;
  const db = await getDb();
  const rows = await db.select({ m: teamMembers, demo: outlets.isDemo }).from(teamMembers).innerJoin(outlets, eq(outlets.id, teamMembers.outletId)).where(inArray(teamMembers.phone, phones));
  // Someone in both the real team and the demo is talking to the real team.
  const members = rows.filter((r) => !r.demo || !rows.some((x) => !x.demo && x.m.phone === r.m.phone)).map((r) => r.m);
  if (!members.length) return payload;

  const taken = new Set<string>();
  for (const m of incoming) {
    const phone = phoneFromWhatsApp(m.from);
    const mine = members.filter((x) => x.phone === phone);
    if (!phone || !mine.length || !m.id) continue;
    const wasOpen = mine.some((x) => whatsappOpen(x));
    const now = new Date();
    await db.update(teamMembers).set({ lastInboundAt: now }).where(eq(teamMembers.phone, phone));
    for (const x of mine) x.lastInboundAt = now;
    const kind = teamInboundKind(m);
    if (kind === "customer") continue;
    taken.add(m.id);
    if (kind === "connect") {
      if (!wasOpen) await sendTeamWhatsApp(phone, "You're connected to the Seiketsu team. Live updates will reach you here for the next 24 hours. Send Hi each day to keep them coming. Anything else you write goes to the whole team.", { outletId: mine[0].outletId, orderId: null });
      continue;
    }
    const body = (m.text || `[sent a ${m.type} on WhatsApp; only text is passed on]`).slice(0, 2000);
    for (const x of mine) await postToTeam({ outletId: x.outletId, event: "chat", body, source: "whatsapp", authorName: x.name, dedupeKey: `wa:${x.outletId}:${m.id}` }, phone);
  }
  if (!taken.size) return payload;
  const rest = structuredClone(payload) as WaPayload;
  for (const e of rest.entry ?? []) for (const c of e.changes ?? []) if (c.value?.messages) c.value.messages = c.value.messages.filter((m) => !m.id || !taken.has(m.id));
  return rest as T;
}
