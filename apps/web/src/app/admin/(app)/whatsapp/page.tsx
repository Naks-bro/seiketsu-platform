import type { Metadata } from "next";
import Link from "next/link";
import { STATUS_LABEL } from "@seiketsu/core/order-status";
import { placeholderCount } from "@seiketsu/core/wa-template";
import { can, requirePage } from "@/lib/server/auth";
import { env } from "@/lib/server/env";
import { formatINR } from "@/lib/format";
import { getThread, inboxCounts, listConversations, windowOpenUntil, type InboxFilter, deskOutletId } from "@/lib/server/wa-desk";
import { getBotContent } from "@/lib/server/whatsapp-inbox";
import { templatesCached } from "@/lib/server/wa-meta";
import { PageHeader } from "@/components/admin/ui";
import { initials, prettyPhone, WaTabs } from "./wa-tabs";
import { Thread, type ThreadTemplate } from "./thread";

export const metadata: Metadata = { title: "WhatsApp" };

const FILTERS: { key: InboxFilter; label: string }[] = [
  { key: "needs", label: "Needs reply" },
  { key: "all", label: "All" },
  { key: "bot", label: "With assistant" },
  { key: "resolved", label: "Resolved" },
];

const ist = (d: Date, withDay: boolean) =>
  new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", ...(withDay ? { day: "numeric", month: "short" } : {}), hour: "numeric", minute: "2-digit" }).format(d);

function ago(d: Date, now: number) {
  const mins = Math.round((now - d.getTime()) / 60_000);
  if (mins < 1) return "now";
  if (mins < 60) return `${mins}m`;
  if (mins < 24 * 60) return `${Math.floor(mins / 60)}h`;
  return ist(d, true).split(",")[0];
}

function left(until: Date, now: number) {
  const m = Math.max(0, Math.round((until.getTime() - now) / 60_000));
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`;
}

/** Server render time. The inbox refreshes on every new message, so relative times stay current. */
const renderedAt = () => Date.now();

export default async function WhatsAppInboxPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const staff = await requirePage(can.whatsapp);
  // Chats belong to the outlet that owns the WhatsApp number, whichever outlet this person is working in.
  const outletId = await deskOutletId(staff.outletId);
  const sp = await searchParams;
  const counts = await inboxCounts(outletId);
  const filter: InboxFilter = FILTERS.some((f) => f.key === sp.f) ? (sp.f as InboxFilter) : counts.needs > 0 ? "needs" : "all";
  const q = sp.q?.slice(0, 60) ?? "";
  const [list, thread, bot] = await Promise.all([
    listConversations(outletId, filter, q),
    sp.c && /^[0-9a-f-]{36}$/.test(sp.c) ? getThread(sp.c, outletId) : null,
    getBotContent(outletId),
  ]);

  let templates: ThreadTemplate[] = [];
  let templateError: string | null = null;
  if (thread && env.messaging.meta) {
    try {
      templates = (await templatesCached())
        .filter((t) => t.status === "APPROVED" && t.category !== "AUTHENTICATION")
        .map((t) => {
          const body = t.components.find((c) => c.type === "BODY")?.text ?? "";
          return { name: t.name, language: t.language, category: t.category, header: t.components.find((c) => c.type === "HEADER")?.text ?? null, body, blanks: placeholderCount(body) };
        });
    } catch (e) {
      templateError = (e as Error).message;
    }
  }

  const now = renderedAt();
  const href = (o: { f?: string; c?: string }) => {
    const p = new URLSearchParams();
    p.set("f", o.f ?? filter);
    if (q) p.set("q", q);
    if (o.c) p.set("c", o.c);
    return `/admin/whatsapp?${p}`;
  };
  const day = (d: Date) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short" }).format(d);
  const windowUntil = thread ? windowOpenUntil(thread.conversation, now) : null;

  return (
    <div>
      {/* On a phone an open chat gets the whole screen; the back arrow returns to the list. */}
      <div className={thread ? "hidden lg:block" : undefined}>
        <PageHeader
          title="WhatsApp"
          lede="Every customer chat on your WhatsApp number. The assistant answers menu, tracking and FAQs with buttons; anything else lands under Needs reply."
        />
        <WaTabs current="inbox" canManage={can.messaging(staff)} needs={counts.needs} />
      </div>

      <div className="grid gap-4 lg:h-[calc(100dvh-15rem)] lg:min-h-[560px] lg:grid-cols-[340px_minmax(0,1fr)]">
        <aside className={`${thread ? "hidden lg:flex" : "flex"} min-h-0 flex-col overflow-hidden rounded-2xl border border-line bg-white`}>
          <div className="space-y-3 border-b border-line p-3">
            <form action="/admin/whatsapp" role="search">
              <input type="hidden" name="f" value={filter} />
              <label className="sr-only" htmlFor="wa-q">
                Search chats
              </label>
              <input
                id="wa-q"
                name="q"
                defaultValue={q}
                placeholder="Search name or number"
                className="w-full rounded-full border border-line bg-cream px-4 py-2 text-sm outline-none focus-visible:border-berry"
              />
            </form>
            <div className="flex gap-1 overflow-x-auto" aria-label="Filter chats">
              {FILTERS.map((f) => (
                <Link
                  key={f.key}
                  href={href({ f: f.key })}
                  aria-current={filter === f.key ? "true" : undefined}
                  className={`shrink-0 rounded-full px-3 py-1 text-xs font-semibold ${filter === f.key ? "bg-ink text-cream" : "bg-paper text-muted hover:text-ink"}`}
                >
                  {f.label}
                  {f.key === "needs" && counts.needs > 0 ? ` · ${counts.needs}` : ""}
                </Link>
              ))}
            </div>
          </div>
          <ul className="min-h-0 flex-1 divide-y divide-line overflow-y-auto">
            {list.length === 0 && (
              <li className="p-6 text-center text-sm text-muted">
                {filter === "needs" ? "All caught up 🎉 Nobody is waiting for a reply." : q ? "No chats match that search." : "No chats yet. They appear here as soon as a customer messages you."}
              </li>
            )}
            {list.map((c) => {
              const active = thread?.conversation.id === c.id;
              return (
                <li key={c.id}>
                  <Link href={href({ c: c.id })} aria-current={active ? "true" : undefined} className={`flex gap-3 px-3 py-3 ${active ? "bg-paper" : "hover:bg-cream"}`}>
                    <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-full bg-veg/15 text-sm font-bold text-veg">
                      {initials(c.name, c.phone)}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-baseline justify-between gap-2">
                        <span className={`truncate text-sm ${c.unread ? "font-bold" : "font-semibold"}`}>{c.name || prettyPhone(c.phone)}</span>
                        <span className={`shrink-0 text-[11px] ${c.unread ? "font-bold text-veg" : "text-muted"}`}>{ago(c.lastMessageAt, now)}</span>
                      </span>
                      <span className="mt-0.5 flex items-center gap-2">
                        <span className="min-w-0 flex-1 truncate text-xs text-muted">{c.lastPreview ?? ""}</span>
                        {c.needsHuman && <span className="shrink-0 rounded-full bg-orange/15 px-1.5 text-[10px] font-bold uppercase text-orange">Waiting</span>}
                        {c.status === "resolved" && <span className="shrink-0 text-[10px] font-semibold uppercase text-muted">Resolved</span>}
                        {c.unread > 0 && <span className="grid min-w-5 shrink-0 place-items-center rounded-full bg-veg px-1 text-[11px] font-bold text-white">{c.unread}</span>}
                      </span>
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </aside>

        <section className={`${thread ? "flex" : "hidden lg:flex"} h-[calc(100dvh-6.5rem)] min-h-[480px] flex-col overflow-hidden rounded-2xl border border-line bg-white lg:h-auto`}>
          {thread ? (
            <Thread
              key={thread.conversation.id}
              backHref={href({})}
              conversation={{
                id: thread.conversation.id,
                name: thread.conversation.name,
                phone: thread.conversation.phone,
                prettyPhone: prettyPhone(thread.conversation.phone),
                initials: initials(thread.conversation.name, thread.conversation.phone),
                status: thread.conversation.status,
                needsHuman: thread.conversation.needsHuman,
                unread: thread.conversation.unread,
                windowLeft: windowUntil ? left(windowUntil, now) : null,
              }}
              messages={thread.messages.map((m) => ({
                id: m.id,
                direction: m.direction,
                kind: m.kind,
                body: m.body,
                status: m.status,
                error: m.error,
                sentBy: m.sentBy,
                staffName: m.staffName,
                time: ist(m.createdAt, false),
                day: day(m.createdAt),
                options: optionsOf(m.payload),
              }))}
              orders={thread.orders.map((o) => ({ id: o.id, orderNumber: o.orderNumber, status: STATUS_LABEL[o.status], total: formatINR(o.totalPaise), when: ist(o.createdAt, true) }))}
              quickReplies={bot.quickReplies}
              templates={templates}
              templateError={templateError}
              connected={!!env.messaging.meta || env.messaging.mode === "log"}
            />
          ) : (
            <div className="m-auto max-w-sm p-8 text-center">
              <p className="text-4xl" aria-hidden>
                💬
              </p>
              <h2 className="mt-3 font-display text-2xl text-berry">Pick a chat</h2>
              <p className="mt-2 text-sm text-muted">Replies are free for 24 hours after a customer&apos;s last message. After that, send an approved template.</p>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

/** Button and list labels of an interactive message we sent, to show under its bubble. */
function optionsOf(payload: Record<string, unknown> | null): string[] {
  const i = (payload?.interactive ?? null) as {
    action?: { buttons?: { reply: { title: string } }[]; sections?: { rows: { title: string }[] }[]; parameters?: { display_text: string } };
  } | null;
  if (!i?.action) return [];
  if (i.action.buttons) return i.action.buttons.map((b) => b.reply.title);
  if (i.action.sections) return i.action.sections.flatMap((s) => s.rows.map((r) => r.title));
  if (i.action.parameters) return [`🔗 ${i.action.parameters.display_text}`];
  return [];
}
