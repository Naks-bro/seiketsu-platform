import "server-only";
import { and, desc, eq, gt, ilike, or, sql } from "drizzle-orm";
import { getDb, messageLog, orders, outlets, staffUsers, waConversations, waMessages } from "@seiketsu/db";
import { messageCost, type MessageCategory } from "@seiketsu/core/messaging";
import { fillTemplate, placeholderCount } from "@seiketsu/core/wa-template";
import { phoneFromWhatsApp } from "@seiketsu/core/whatsapp-login";
import { incomingMessages, intentOf, SERVICE_WINDOW_MS, type Incoming } from "@seiketsu/core/whatsapp-replies";
import { STAFF_HOLD_MS } from "@seiketsu/core/wa-bot";
import { reserveWhatsAppServiceReply } from "./rate-limit";
import { env } from "./env";
import { getMessagingSettings } from "./messaging/send";
import { sendTemplate, sendText, templatesCached } from "./wa-meta";
import { publish, topics } from "./realtime";
import { isDemoOutlet } from "./demo-mode";

/**
 * WhatsApp customer care: every chat is kept as a conversation with its messages, so staff can read and answer
 * customers from Admin → WhatsApp. Inbound messages are free to answer for 24 hours after the customer's last one.
 */
export type Conversation = typeof waConversations.$inferSelect;
export type WaMessage = typeof waMessages.$inferSelect;

let waOutlet: string | null = null;

/**
 * The outlet that owns the WhatsApp number (the main outlet, OUTLET_SLUG). Chats belong to it whichever outlet a
 * staff member is working in, since customers message one number.
 */
export async function waOutletId(): Promise<string> {
  if (waOutlet) return waOutlet;
  const db = await getDb();
  const [o] = await db.select({ id: outlets.id }).from(outlets).where(eq(outlets.slug, env.outletSlug));
  if (!o) throw new Error(`Outlet "${env.outletSlug}" not found.`);
  waOutlet = o.id;
  return waOutlet;
}

/** The chats a staff member sees: the demo has its own, everyone else shares the real number's. */
export const deskOutletId = async (staffOutletId: string) => ((await isDemoOutlet(staffOutletId)) ? staffOutletId : waOutletId());

const preview = (s: string) => (s.length > 120 ? `${s.slice(0, 117)}…` : s);

/** When the free reply window closes for this conversation, or null if it is closed. */
export function windowOpenUntil(c: Pick<Conversation, "lastInboundAt">, now = Date.now()): Date | null {
  if (!c.lastInboundAt) return null;
  const until = c.lastInboundAt.getTime() + SERVICE_WINDOW_MS;
  return until > now ? new Date(until) : null;
}

async function conversationFor(outletId: string, phone: string, name?: string | null) {
  const db = await getDb();
  const [row] = await db
    .insert(waConversations)
    .values({ outletId, phone, name: name ?? null })
    .onConflictDoUpdate({ target: [waConversations.outletId, waConversations.phone], set: name ? { name } : { phone } })
    .returning();
  return row;
}

/** Stores the customer messages in a webhook delivery. Returns each new message with its conversation. */
export async function recordInbound(payload: unknown): Promise<{ message: Incoming; phone: string; conversation: Conversation }[]> {
  const messages = incomingMessages(payload as Parameters<typeof incomingMessages>[0]);
  if (!messages.length) return [];
  const outletId = await waOutletId();
  const db = await getDb();
  const out: { message: Incoming; phone: string; conversation: Conversation }[] = [];
  for (const m of messages) {
    const phone = phoneFromWhatsApp(m.from);
    if (!phone) continue;
    const c = await conversationFor(outletId, phone, m.name);
    // A sign-in message carries a one-time code: keep that it happened, not the code.
    const body = intentOf(m.text).kind === "login" ? "🔐 Sign-in verification" : m.text || `[${m.type}]`;
    const inserted = await db
      .insert(waMessages)
      .values({ conversationId: c.id, direction: "in", kind: m.choice ? "button" : m.type, body, payload: m.choice ? { choice: m.choice } : null, waMessageId: m.id || null, status: "received", sentBy: "customer" })
      .onConflictDoNothing()
      .returning({ id: waMessages.id });
    if (!inserted.length) continue; // Meta resent a message we already have
    const now = new Date();
    const [updated] = await db
      .update(waConversations)
      .set({
        unread: sql`${waConversations.unread} + 1`,
        lastMessageAt: now,
        lastInboundAt: now,
        lastPreview: preview(body),
        // A message to a closed chat reopens it for the bot; a chat already with staff stays with staff.
        status: sql`case when ${waConversations.status} = 'resolved' then 'bot' else ${waConversations.status} end`,
      })
      .where(eq(waConversations.id, c.id))
      .returning();
    out.push({ message: m, phone, conversation: updated });
  }
  if (out.length) await publish(topics.outlet(outletId), "whatsapp");
  return out;
}

export type Outbound = {
  phone: string;
  body: string;
  kind?: string;
  sentBy: "bot" | "staff" | "system";
  staffId?: string | null;
  waMessageId?: string | null;
  status: "queued" | "sent" | "failed";
  error?: string | null;
  payload?: Record<string, unknown> | null;
  /** only for the demo's own chats */
  outletId?: string;
};

/** Adds a message we sent (bot, staff or system) to the customer's conversation. */
export async function recordOutbound(o: Outbound) {
  const outletId = o.outletId ?? (await waOutletId());
  const db = await getDb();
  const c = await conversationFor(outletId, o.phone);
  await db
    .insert(waMessages)
    .values({ conversationId: c.id, direction: "out", kind: o.kind ?? "text", body: o.body, payload: o.payload ?? null, waMessageId: o.waMessageId ?? null, status: o.status, error: o.error ?? null, sentBy: o.sentBy, staffId: o.staffId ?? null })
    .onConflictDoNothing();
  await db.update(waConversations).set({ lastMessageAt: new Date(), lastPreview: preview(o.body) }).where(eq(waConversations.id, c.id));
  await publish(topics.outlet(outletId), "whatsapp");
}

const RANK = { queued: 0, sent: 1, delivered: 2, read: 3, failed: 4 } as const;

/** Delivery ticks from Meta's status webhooks. Never moves a message backwards (read → delivered). */
export async function applyWaStatus(waMessageId: string, status: string, error?: string | null) {
  if (!(status in RANK)) return;
  const db = await getDb();
  const [m] = await db.select({ id: waMessages.id, status: waMessages.status }).from(waMessages).where(eq(waMessages.waMessageId, waMessageId));
  if (!m || m.status === "received") return;
  if (status !== "failed" && RANK[status as keyof typeof RANK] <= RANK[m.status as keyof typeof RANK]) return;
  await db.update(waMessages).set({ status: status as WaMessage["status"], ...(status === "failed" ? { error: error ?? "failed" } : {}) }).where(eq(waMessages.id, m.id));
}

export class DeskError extends Error {}

/** A staff reply inside the free window. Puts the chat with staff so the bot stays quiet. */
export async function staffReply(conversationId: string, outletId: string, staffId: string, text: string) {
  const body = text.trim();
  if (!body) throw new DeskError("Write a message first.");
  if (body.length > 4000) throw new DeskError("That message is too long (4,000 characters at most).");
  const db = await getDb();
  const [c] = await db.select().from(waConversations).where(and(eq(waConversations.id, conversationId), eq(waConversations.outletId, outletId)));
  if (!c) throw new DeskError("Conversation not found.");
  if (!windowOpenUntil(c)) throw new DeskError("The free 24-hour reply window has closed. Send a template instead.");
  if (await isDemoOutlet(outletId)) {
    await recordOutbound({ phone: c.phone, body, sentBy: "staff", staffId, status: "sent", outletId });
    await db.update(waConversations).set({ status: "open", needsHuman: false, unread: 0 }).where(eq(waConversations.id, c.id));
    return;
  }
  if (!(await reserveWhatsAppServiceReply())) throw new DeskError("Monthly WhatsApp service reply allowance reached.");
  let waMessageId: string | null = null;
  let error: string | null = null;
  try {
    waMessageId = await sendText(c.phone, body);
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
  }
  await recordOutbound({ phone: c.phone, body, sentBy: "staff", staffId, waMessageId, status: error ? "failed" : "sent", error });
  if (error) throw new DeskError(`WhatsApp did not accept the message: ${error.slice(0, 160)}`);
  await db.update(waConversations).set({ status: "open", needsHuman: false, unread: 0 }).where(eq(waConversations.id, c.id));
}

/**
 * Is a person handling this chat right now? True for STAFF_HOLD_MS after their last reply. After that the chat
 * goes back to the assistant, so a customer who writes again later is never left without an answer.
 */
export async function staffHolding(c: Conversation, now = Date.now()): Promise<boolean> {
  if (c.status !== "open") return false;
  const db = await getDb();
  const [last] = await db
    .select({ at: waMessages.createdAt })
    .from(waMessages)
    .where(and(eq(waMessages.conversationId, c.id), eq(waMessages.sentBy, "staff")))
    .orderBy(desc(waMessages.createdAt))
    .limit(1);
  if (last && now - last.at.getTime() < STAFF_HOLD_MS) return true;
  await setConversationStatus(c.id, c.outletId, "bot");
  return false;
}

export async function setConversationStatus(conversationId: string, outletId: string, status: Conversation["status"]) {
  const db = await getDb();
  await db
    .update(waConversations)
    .set({ status, ...(status !== "open" ? { needsHuman: false } : {}), ...(status === "resolved" ? { unread: 0 } : {}) })
    .where(and(eq(waConversations.id, conversationId), eq(waConversations.outletId, outletId)));
  await publish(topics.outlet(outletId), "whatsapp");
}

export async function markRead(conversationId: string, outletId: string) {
  const db = await getDb();
  await db.update(waConversations).set({ unread: 0 }).where(and(eq(waConversations.id, conversationId), eq(waConversations.outletId, outletId)));
}

/** Hands a chat to staff ("Talk to us"): the bot goes quiet and the desk shows it under Needs reply. */
export async function requestHuman(conversationId: string) {
  const db = await getDb();
  const [c] = await db.update(waConversations).set({ status: "open", needsHuman: true }).where(eq(waConversations.id, conversationId)).returning();
  if (c) await publish(topics.outlet(c.outletId), "whatsapp");
}

// ── Staff inbox ────────────────────────────────────────────────────

export type InboxFilter = "needs" | "all" | "bot" | "resolved";

/** Conversations for the inbox, newest first. "needs" = asked for a person or unread while with staff. */
export async function listConversations(outletId: string, filter: InboxFilter, q = "") {
  const db = await getDb();
  const term = q.trim().replace(/[%_]/g, "");
  const where = and(
    eq(waConversations.outletId, outletId),
    filter === "needs"
      ? or(eq(waConversations.needsHuman, true), and(eq(waConversations.status, "open"), gt(waConversations.unread, 0)))
      : filter === "bot"
        ? eq(waConversations.status, "bot")
        : filter === "resolved"
          ? eq(waConversations.status, "resolved")
          : undefined,
    term ? or(ilike(waConversations.name, `%${term}%`), ilike(waConversations.phone, `%${term.replace(/\D/g, "") || term}%`)) : undefined,
  );
  return db.select().from(waConversations).where(where).orderBy(desc(waConversations.lastMessageAt)).limit(100);
}

export async function inboxCounts(outletId: string) {
  const db = await getDb();
  const [r] = await db
    .select({
      needs: sql<number>`count(*) filter (where ${waConversations.needsHuman} or (${waConversations.status} = 'open' and ${waConversations.unread} > 0))::int`,
      unread: sql<number>`coalesce(sum(${waConversations.unread}), 0)::int`,
    })
    .from(waConversations)
    .where(eq(waConversations.outletId, outletId));
  return r ?? { needs: 0, unread: 0 };
}

/** One chat with its last 200 messages (oldest first) and the customer's recent orders. */
export async function getThread(conversationId: string, outletId: string) {
  const db = await getDb();
  const [c] = await db.select().from(waConversations).where(and(eq(waConversations.id, conversationId), eq(waConversations.outletId, outletId)));
  if (!c) return null;
  const [messages, recentOrders, staff] = await Promise.all([
    db.select().from(waMessages).where(eq(waMessages.conversationId, c.id)).orderBy(desc(waMessages.createdAt)).limit(200),
    db
      .select({ id: orders.id, orderNumber: orders.orderNumber, status: orders.status, totalPaise: orders.totalPaise, createdAt: orders.createdAt, customerName: orders.customerName })
      .from(orders)
      .where(and(eq(orders.outletId, outletId), eq(orders.customerPhone, c.phone)))
      .orderBy(desc(orders.createdAt))
      .limit(5),
    db.select({ id: staffUsers.id, name: staffUsers.name }).from(staffUsers),
  ]);
  const names = new Map(staff.map((s) => [s.id, s.name]));
  return {
    conversation: c,
    messages: messages.reverse().map((m) => ({ ...m, staffName: m.staffId ? (names.get(m.staffId) ?? "Staff") : null })),
    orders: recentOrders,
  };
}

/** Sends an approved template from the inbox: the way to reach a customer after the free 24-hour window. */
export async function staffTemplate(a: { conversationId: string; outletId: string; staffId: string; templateName: string; bodyValues: string[] }) {
  const db = await getDb();
  const [c] = await db.select().from(waConversations).where(and(eq(waConversations.id, a.conversationId), eq(waConversations.outletId, a.outletId)));
  if (!c) throw new DeskError("Conversation not found.");
  if (await isDemoOutlet(a.outletId)) throw new DeskError("Templates are not sent from the demo.");
  const t = (await templatesCached()).find((x) => x.name === a.templateName && x.status === "APPROVED");
  if (!t) throw new DeskError("That template isn't approved by Meta yet.");
  const bodyText = t.components.find((x) => x.type === "BODY")?.text ?? "";
  const n = placeholderCount(bodyText);
  const values = a.bodyValues.slice(0, n).map((v) => v.trim());
  if (values.length < n || values.some((v) => !v)) throw new DeskError("Fill in every blank in the template.");
  if (values.some((v) => v.length > 300 || /[\n\t]| {5,}/.test(v))) throw new DeskError("Blanks must be short, single-line text.");
  const category = (["marketing", "utility", "authentication"].includes(t.category.toLowerCase()) ? t.category.toLowerCase() : "utility") as MessageCategory;
  if (!env.messaging.paidTemplates) throw new DeskError("Paid WhatsApp templates are disabled.");
  const settings = await getMessagingSettings(a.outletId);
  const header = t.components.find((x) => x.type === "HEADER")?.text;
  const body = [header ? `*${header}*` : null, fillTemplate(bodyText, values)].filter(Boolean).join("\n");
  const [log] = await db
    .insert(messageLog)
    .values({ outletId: a.outletId, channel: "whatsapp", kind: `template:${t.name}`, category, recipient: c.phone, provider: "meta", status: "queued", costMilliPaise: messageCost("whatsapp", category, settings.rates) })
    .returning({ id: messageLog.id });
  let waMessageId: string | null = null;
  let error: string | null = null;
  try {
    waMessageId = await sendTemplate(c.phone, t, values);
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
  }
  await db.update(messageLog).set(error ? { status: "failed", error } : { status: "sent", providerMessageId: waMessageId }).where(eq(messageLog.id, log.id));
  await recordOutbound({ phone: c.phone, body, kind: "template", payload: { template: t.name }, sentBy: "staff", staffId: a.staffId, waMessageId, status: error ? "failed" : "sent", error });
  if (error) throw new DeskError(`WhatsApp did not accept the template: ${error.slice(0, 160)}`);
  await db.update(waConversations).set({ status: "open", needsHuman: false, unread: 0 }).where(eq(waConversations.id, c.id));
}
