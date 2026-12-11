import "server-only";
import { and, desc, eq, gte, sql } from "drizzle-orm";
import { getDb, messageLog, orders, storeSettings, webhookEvents } from "@seiketsu/db";
import { STATUS_LABEL } from "@seiketsu/core/order-status";
import { phoneFromWhatsApp } from "@seiketsu/core/whatsapp-login";
import { incomingMessages, intentOf, orderNotFoundText, SERVICE_WINDOW_MS, signedInText, trackText, type ReplyContext } from "@seiketsu/core/whatsapp-replies";
import {
  CHOICE,
  GREETING_RE,
  interactiveText,
  linkMessage,
  optionsMessage,
  ordersListMessage,
  WANTS_PERSON_RE,
  welcomeMessage,
  withBotDefaults,
  type Interactive,
  type WaBotContent,
} from "@seiketsu/core/wa-bot";
import { getStore } from "./catalog";
import { env } from "./env";
import { rateLimit, reserveWhatsAppServiceReply } from "./rate-limit";
import { recordOutbound, requestHuman, staffHolding, waOutletId, type Conversation } from "./wa-desk";
import { sendInteractive, sendText } from "./wa-meta";

type Payload = Parameters<typeof incomingMessages>[0];

/** Has this customer (10-digit mobile) messaged us recently enough that a reply is still free? */
export async function serviceWindowOpen(phone: string): Promise<boolean> {
  const db = await getDb();
  const rows = await db
    .select({ payload: webhookEvents.payload })
    .from(webhookEvents)
    .where(
      and(
        eq(webhookEvents.event, "whatsapp:messages:message"),
        gte(webhookEvents.receivedAt, new Date(Date.now() - SERVICE_WINDOW_MS)),
        sql`${webhookEvents.payload}::text like ${`%${phone}%`}`,
      ),
    )
    .limit(20);
  return rows.some((r) => incomingMessages(r.payload as Payload).some((m) => phoneFromWhatsApp(m.from) === phone));
}

export type FreeSend = {
  to: string;
  body: string;
  kind: string;
  outletId?: string | null;
  orderId?: string | null;
  customerId?: string | null;
  /** who the WhatsApp desk shows as the sender; order updates are "system" */
  sentBy?: "bot" | "system";
  /** a button or list message instead of plain text; `body` is then its readable text */
  interactive?: Interactive;
};

/** Sends a free reply (text or buttons) and logs it at zero cost, also in the customer's chat. Callers check the 24-hour window. */
export async function sendFreeText(a: FreeSend) {
  if (!(await reserveWhatsAppServiceReply())) {
    return { id: "", channel: "whatsapp" as const, status: "skipped" as const, error: "Monthly WhatsApp service reply allowance reached" };
  }
  const db = await getDb();
  const [row] = await db
    .insert(messageLog)
    .values({
      outletId: a.outletId ?? null,
      orderId: a.orderId ?? null,
      customerId: a.customerId ?? null,
      channel: "whatsapp",
      kind: a.kind,
      category: "service",
      recipient: a.to,
      provider: "meta",
      status: "queued",
      costMilliPaise: 0,
    })
    .returning({ id: messageLog.id });
  const desk = { phone: a.to, body: a.body, sentBy: a.sentBy ?? "bot", kind: a.interactive ? "interactive" : "text", payload: a.interactive ? { interactive: a.interactive } : null } as const;
  try {
    const providerMessageId = a.interactive ? await sendInteractive(a.to, a.interactive) : await sendText(a.to, a.body);
    await db.update(messageLog).set({ status: "sent", providerMessageId }).where(eq(messageLog.id, row.id));
    await keep({ ...desk, waMessageId: providerMessageId, status: "sent" });
    return { id: row.id, channel: "whatsapp" as const, status: "sent" as const };
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    await db.update(messageLog).set({ status: "failed", error }).where(eq(messageLog.id, row.id));
    await keep({ ...desk, status: "failed", error });
    console.error(`[message] whatsapp free ${a.kind} failed:`, error);
    return { id: row.id, channel: "whatsapp" as const, status: "failed" as const, error };
  }
}

/** Adds a sent message to the customer's chat in Admin → WhatsApp. Never fails the send itself. */
const keep = (o: Parameters<typeof recordOutbound>[0]) => recordOutbound(o).catch((err) => console.error("[whatsapp] desk store failed:", err));

/** The assistant's greeting, FAQs and quick replies, as edited in Admin → WhatsApp → Bot & replies. */
export async function getBotContent(outletId: string): Promise<WaBotContent> {
  const db = await getDb();
  const [row] = await db.select({ b: storeSettings.whatsappBot }).from(storeSettings).where(eq(storeSettings.outletId, outletId));
  return withBotDefaults(row?.b);
}

const when = (d: Date) =>
  new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }).format(d);

/**
 * The WhatsApp assistant. Every customer message is already in Admin → WhatsApp; this answers what it can
 * with buttons (menu, tracking, FAQs) and hands everything else to staff. While staff handle a chat it only
 * answers exact requests: a tapped button, a sign-in, an order number. All replies are free (sent within 24h).
 */
export async function handleInbound(payload: unknown, chats: { phone: string; conversation: Conversation }[] = []) {
  if (env.messaging.mode === "disabled") return;
  const messages = incomingMessages(payload as Payload);
  if (messages.length === 0) return;
  const store = await getStore(await waOutletId());
  const bot = await getBotContent(store.outletId);
  const digits = store.whatsapp?.replace(/\D/g, "") ?? "";
  const ctx: ReplyContext = { siteUrl: env.siteUrl, mapUrl: store.mapUrl, helpNumber: digits.length === 10 ? `91${digits}` : digits || null, phone: store.phone };
  const db = await getDb();

  for (const m of messages) {
    const phone = phoneFromWhatsApp(m.from);
    if (!phone) continue;
    const conversation = chats.find((c) => c.phone === phone)?.conversation;
    const withStaff = conversation ? await staffHolding(conversation) : false;
    const say = (body: string, kind: string, extra: Partial<FreeSend> = {}) => sendFreeText({ to: phone, body, kind, outletId: store.outletId, ...extra });
    const show = (interactive: Interactive, kind: string) => say(interactiveText(interactive), kind, { interactive });
    const handOff = async () => {
      if (conversation) await requestHuman(conversation.id);
      await say(bot.handoff, "auto_handoff");
    };
    const track = async (orderNumber: string) => {
      const [o] = await db.select().from(orders).where(and(eq(orders.orderNumber, orderNumber), eq(orders.customerPhone, phone))).limit(1);
      const body = o
        ? trackText({ orderNumber: o.orderNumber, statusLabel: STATUS_LABEL[o.status], link: `${env.siteUrl}/order/${o.publicToken}` })
        : orderNotFoundText(orderNumber, { ...ctx, helpNumber: null });
      await say(body, "auto_track", { orderId: o?.id, customerId: o?.customerId });
    };
    const trackLatest = async () => {
      const recent = await db
        .select({ orderNumber: orders.orderNumber, status: orders.status, createdAt: orders.createdAt })
        .from(orders)
        .where(and(eq(orders.customerPhone, phone), gte(orders.createdAt, new Date(Date.now() - 30 * 86_400_000))))
        .orderBy(desc(orders.createdAt))
        .limit(10);
      if (recent.length === 1) return track(recent[0].orderNumber);
      if (recent.length > 1)
        return show(ordersListMessage(recent.map((o) => ({ orderNumber: o.orderNumber, statusLabel: STATUS_LABEL[o.status], when: when(o.createdAt) }))), "auto_track");
      return say("I couldn't find a recent order for this number 🤔\n\nSend your order number, like *SK-1006*, and I'll check it.", "auto_track");
    };

    const intent = intentOf(m.text);
    const choice = m.choice;
    if (intent.kind === "login") {
      await say(signedInText(), "auto_login");
    } else if (choice === CHOICE.menu) {
      await show(linkMessage("🥗 *Our menu*\nToday's dishes and prices. Order for pickup or delivery in a few taps.", "Open menu", `${env.siteUrl}/menu`), "auto_menu");
    } else if (choice === CHOICE.track) {
      await trackLatest();
    } else if (choice?.startsWith("order:")) {
      await track(choice.slice(6));
    } else if (choice === CHOICE.find && store.mapUrl) {
      await show(linkMessage(`📍 *${store.name}*\nTap below for directions.`, "Open in Maps", store.mapUrl), "auto_find");
    } else if (choice === CHOICE.more) {
      await show(optionsMessage(bot, { hasMap: !!store.mapUrl }), "auto_help");
    } else if (choice === CHOICE.human) {
      await handOff();
    } else if (choice?.startsWith("faq:") && bot.faqs[Number(choice.slice(4))]) {
      await say(bot.faqs[Number(choice.slice(4))].body, "auto_faq");
    } else if (intent.kind === "track") {
      await track(intent.orderNumber);
      if (WANTS_PERSON_RE.test(m.text) && !withStaff) await handOff();
    } else if (withStaff) {
      // A person is on it: the message is in their inbox; the assistant stays out of the way.
    } else if (WANTS_PERSON_RE.test(m.text)) {
      await handOff();
    } else if (GREETING_RE.test(m.text)) {
      // "Hi" always gets the buttons back (a few times in a row at most).
      if (await rateLimit(`wa-hi:${phone}`, 3, 10 * 60)) await show(welcomeMessage(bot), "auto_welcome");
    } else if (intent.kind === "help") {
      if (await rateLimit(`wa-help:${phone}`, 5, 10 * 60)) await show(optionsMessage(bot, { hasMap: !!store.mapUrl }), "auto_help");
    } else if (await rateLimit(`wa-welcome:${phone}`, 1, 6 * 60 * 60)) {
      await show(welcomeMessage(bot), "auto_welcome");
    } else {
      // Something the assistant can't answer (or a tapped template button): it goes to staff, with one note an hour.
      if (conversation) await requestHuman(conversation.id);
      if (await rateLimit(`wa-auto:${phone}`, 1, 60 * 60)) await say(bot.handoff, "auto_handoff");
    }
  }
}
