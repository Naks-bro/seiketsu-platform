import { and, desc, eq, gte, inArray, isNotNull } from "drizzle-orm";
import { getDb, orders, webhookEvents } from "@seiketsu/db";
import { findLoginCode, incomingTexts, phoneFromWhatsApp } from "@seiketsu/core/whatsapp-login";
import { formatDateTime } from "@/lib/format";
import { daysAgo } from "@/lib/server/messaging/send";

export async function WhatsAppOrderInbox({ outletId }: { outletId: string }) {
  const db = await getDb();
  const events = await db.select({ payload: webhookEvents.payload, receivedAt: webhookEvents.receivedAt })
    .from(webhookEvents)
    .where(and(eq(webhookEvents.event, "whatsapp:messages:message"), isNotNull(webhookEvents.processedAt),
      gte(webhookEvents.receivedAt, daysAgo(7))))
    .orderBy(desc(webhookEvents.receivedAt))
    .limit(250);

  const messages = events.flatMap(({ payload, receivedAt }) =>
    incomingTexts(payload as Parameters<typeof incomingTexts>[0]).flatMap(({ from, body }) => {
      const phone = phoneFromWhatsApp(from);
      const reference = body.match(/\bSK-\d+\b/i)?.[0].toUpperCase();
      return phone && reference && !findLoginCode(body) ? [{ phone, reference, body, receivedAt }] : [];
    }),
  );
  const references = [...new Set(messages.map(({ reference }) => reference))];
  const matchingOrders = references.length ? await db
    .select({ reference: orders.orderNumber, phone: orders.customerPhone, id: orders.id })
    .from(orders)
    .where(and(eq(orders.outletId, outletId), inArray(orders.orderNumber, references))) : [];
  const orderByReference = new Map(matchingOrders.map((order) => [order.reference, order]));
  const inbox = messages.flatMap((message) => {
    const order = orderByReference.get(message.reference);
    return order && phoneFromWhatsApp(order.phone) === message.phone ? [{ ...message, orderId: order.id }] : [];
  }).slice(0, 40);

  return (
    <section className="rounded-2xl border border-line bg-white p-5">
      <h2 className="font-display text-xl text-berry">WhatsApp order inbox</h2>
      <p className="mt-1 text-sm text-muted">Recent messages from the last seven days that match an order and its customer’s phone.</p>
      {inbox.length === 0 ? <p className="mt-4 text-sm">No matching messages yet.</p> : (
        <ul className="mt-4 divide-y divide-line">
          {inbox.map(({ reference, orderId, body, receivedAt }, index) => (
            <li key={`${orderId}-${receivedAt.getTime()}-${index}`} className="py-3 text-sm">
              <a href={`/admin/orders/${orderId}`} className="font-semibold text-berry underline">{reference}</a>
              <time className="ml-3 text-muted" dateTime={receivedAt.toISOString()}>{formatDateTime(receivedAt)}</time>
              <p className="mt-1 whitespace-pre-wrap break-words">{body}</p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
