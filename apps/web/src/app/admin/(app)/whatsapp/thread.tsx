"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { fillTemplate } from "@seiketsu/core/wa-template";
import type { WaQuickReply } from "@seiketsu/core/wa-bot";
import { markReadAction, replyAction, sendTemplateAction, setStatusAction } from "@/app/admin/whatsapp-actions";

export type ThreadTemplate = { name: string; language: string; category: string; header: string | null; body: string; blanks: number };
type Msg = {
  id: string;
  direction: "in" | "out";
  kind: string;
  body: string;
  status: string;
  error: string | null;
  sentBy: "customer" | "bot" | "staff" | "system";
  staffName: string | null;
  time: string;
  day: string;
  options: string[];
};
type Conv = {
  id: string;
  name: string | null;
  phone: string;
  prettyPhone: string;
  initials: string;
  status: "bot" | "open" | "resolved";
  needsHuman: boolean;
  unread: number;
  windowLeft: string | null;
};
type OrderRow = { id: string; orderNumber: string; status: string; total: string; when: string };

/** WhatsApp's own *bold* and _italic_, plus clickable links, without injecting HTML. */
function Rich({ text }: { text: string }) {
  const parts = text.split(/(\*[^*\n]+\*|_[^_\n]+_|https?:\/\/\S+)/g);
  return (
    <>
      {parts.map((p, i) =>
        /^\*[^*]+\*$/.test(p) ? (
          <strong key={i}>{p.slice(1, -1)}</strong>
        ) : /^_[^_]+_$/.test(p) ? (
          <em key={i}>{p.slice(1, -1)}</em>
        ) : /^https?:\/\//.test(p) ? (
          <a key={i} href={p} target="_blank" rel="noreferrer" className="break-all text-[#027eb5] underline">
            {p}
          </a>
        ) : (
          <Fragment key={i}>{p}</Fragment>
        ),
      )}
    </>
  );
}

function Ticks({ status, error }: { status: string; error: string | null }) {
  if (status === "failed")
    return (
      <span title={error ?? "Not delivered"} className="font-bold text-nonveg">
        ! Not sent
      </span>
    );
  if (status === "read")
    return (
      <span aria-label="Read" className="text-[#53bdeb]">
        ✓✓
      </span>
    );
  if (status === "delivered") return <span aria-label="Delivered">✓✓</span>;
  if (status === "sent") return <span aria-label="Sent">✓</span>;
  return <span aria-label="Sending">🕓</span>;
}

const WHO: Record<Msg["sentBy"], string> = { customer: "", bot: "Assistant", staff: "", system: "Order update" };

export function Thread({
  conversation: c,
  messages,
  orders,
  quickReplies,
  templates,
  templateError,
  connected,
  backHref,
}: {
  conversation: Conv;
  messages: Msg[];
  orders: OrderRow[];
  quickReplies: WaQuickReply[];
  templates: ThreadTemplate[];
  templateError: string | null;
  connected: boolean;
  backHref: string;
}) {
  const router = useRouter();
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [showQuick, setShowQuick] = useState(false);
  const [showTemplates, setShowTemplates] = useState(!c.windowLeft);
  const [tplName, setTplName] = useState(templates[0]?.name ?? "");
  const [values, setValues] = useState<string[]>([]);
  const scroller = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const tpl = templates.find((t) => t.name === tplName) ?? null;

  useEffect(() => {
    if (c.unread > 0) void markReadAction(c.id);
  }, [c.id, c.unread]);

  // Stay pinned to the newest message as replies arrive.
  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight });
  }, [messages.length]);

  const quickMatches = useMemo(() => {
    const q = text.startsWith("/") ? text.slice(1).toLowerCase() : "";
    return quickReplies.filter((r) => !q || r.title.toLowerCase().includes(q) || r.body.toLowerCase().includes(q));
  }, [text, quickReplies]);

  const run = (fn: () => Promise<{ ok: boolean; error?: string; message?: string }>, after?: () => void) => {
    setError(null);
    setNotice(null);
    start(async () => {
      const r = await fn();
      if (!r.ok) setError(r.error ?? "That didn't work.");
      else {
        after?.();
        if (r.message) setNotice(r.message);
        router.refresh();
      }
    });
  };

  const send = () => {
    const body = text.trim();
    if (!body || pending) return;
    run(() => replyAction(c.id, body), () => setText(""));
  };

  const pickQuick = (r: WaQuickReply) => {
    setText(r.body);
    setShowQuick(false);
    box.current?.focus();
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="flex flex-wrap items-center gap-3 border-b border-line px-3 py-2.5 sm:px-4">
        <Link href={backHref} className="rounded-full px-2 py-1 text-lg text-muted hover:bg-paper lg:hidden" aria-label="Back to chats">
          ←
        </Link>
        <span aria-hidden className="grid size-10 place-items-center rounded-full bg-veg/15 text-sm font-bold text-veg">
          {c.initials}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold">{c.name || c.prettyPhone}</p>
          <p className="truncate text-xs text-muted">
            {c.name ? `${c.prettyPhone} · ` : ""}
            {c.status === "bot" ? "Assistant is answering" : c.status === "open" ? (c.needsHuman ? "Waiting for your reply" : "With your team") : "Resolved"}
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <a href={`tel:+91${c.phone}`} className="rounded-full border border-line px-3 py-1.5 text-xs font-medium hover:bg-paper">
            Call
          </a>
          {c.status !== "bot" && (
            <button
              type="button"
              disabled={pending}
              onClick={() => run(() => setStatusAction(c.id, "bot"))}
              className="rounded-full border border-line px-3 py-1.5 text-xs font-medium hover:bg-paper disabled:opacity-60"
              title="The assistant answers this customer again"
            >
              Hand back to assistant
            </button>
          )}
          {c.status !== "resolved" ? (
            <button
              type="button"
              disabled={pending}
              onClick={() => run(() => setStatusAction(c.id, "resolved"))}
              className="rounded-full bg-veg px-3 py-1.5 text-xs font-semibold text-white hover:bg-veg/90 disabled:opacity-60"
            >
              ✓ Resolve
            </button>
          ) : (
            <button
              type="button"
              disabled={pending}
              onClick={() => run(() => setStatusAction(c.id, "open"))}
              className="rounded-full border border-line px-3 py-1.5 text-xs font-medium hover:bg-paper disabled:opacity-60"
            >
              Reopen
            </button>
          )}
        </div>
        {orders.length > 0 && (
          <div className="flex w-full gap-1.5 overflow-x-auto pb-0.5">
            {orders.map((o) => (
              <Link
                key={o.id}
                href={`/admin/orders/${o.id}`}
                className="shrink-0 rounded-lg border border-line bg-cream px-2.5 py-1 text-[11px] hover:border-berry"
                title={`${o.when} · ${o.total}`}
              >
                <span className="font-semibold">{o.orderNumber}</span>{" "}
                <span className="text-muted">
                  · {o.status} · {o.total}
                </span>
              </Link>
            ))}
          </div>
        )}
      </header>

      <div ref={scroller} className="min-h-0 flex-1 space-y-1.5 overflow-y-auto bg-[#efeae2] px-3 py-4 sm:px-6" aria-live="polite">
        {messages.map((m, i) => {
          const newDay = i === 0 || messages[i - 1].day !== m.day;
          const mine = m.direction === "out";
          const body = m.options.length ? m.body.replace(/\n\n\[[^\]]*\]$/, "") : m.body;
          const who = m.sentBy === "staff" ? (m.staffName ?? "Staff") : WHO[m.sentBy];
          return (
            <Fragment key={m.id}>
              {newDay && (
                <p className="py-2 text-center">
                  <span className="rounded-lg bg-white/90 px-3 py-1 text-[11px] font-medium text-muted shadow-sm">{m.day}</span>
                </p>
              )}
              <div className={`flex ${mine ? "justify-end" : "justify-start"}`}>
                <div
                  className={`max-w-[85%] rounded-xl px-3 py-1.5 text-sm shadow-sm sm:max-w-[70%] ${
                    mine ? (m.sentBy === "staff" ? "rounded-tr-sm bg-[#d9fdd3]" : "rounded-tr-sm bg-[#f0f7ec]") : "rounded-tl-sm bg-white"
                  } ${m.status === "failed" ? "ring-1 ring-nonveg/50" : ""}`}
                >
                  {who && (
                    <p className={`mb-0.5 text-[11px] font-semibold ${m.sentBy === "staff" ? "text-veg" : "text-muted"}`}>
                      {who}
                      {m.kind === "template" ? " · template" : ""}
                    </p>
                  )}
                  {m.kind === "button" && <p className="mb-0.5 text-[11px] font-semibold text-muted">Tapped</p>}
                  <p className="whitespace-pre-wrap break-words">
                    <Rich text={body} />
                  </p>
                  {m.options.length > 0 && (
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {m.options.map((o) => (
                        <span key={o} className="rounded-md border border-[#027eb5]/30 bg-white px-2 py-0.5 text-[11px] font-medium text-[#027eb5]">
                          {o}
                        </span>
                      ))}
                    </div>
                  )}
                  <p className="mt-0.5 flex justify-end gap-1.5 text-[10px] text-muted">
                    <span>{m.time}</span>
                    {mine && <Ticks status={m.status} error={m.error} />}
                  </p>
                  {m.status === "failed" && m.error && <p className="mt-1 text-[11px] text-nonveg">{m.error.slice(0, 180)}</p>}
                </div>
              </div>
            </Fragment>
          );
        })}
      </div>

      <footer className="border-t border-line bg-white p-3">
        {!connected && <p className="mb-2 rounded-lg bg-butter px-3 py-2 text-xs">WhatsApp isn&apos;t connected on this server, so replies can&apos;t be sent.</p>}
        {error && (
          <p role="alert" className="mb-2 rounded-lg bg-nonveg/10 px-3 py-2 text-xs text-nonveg">
            {error}
          </p>
        )}
        {notice && (
          <p role="status" className="mb-2 rounded-lg bg-veg/10 px-3 py-2 text-xs text-veg">
            {notice}
          </p>
        )}

        <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
          {c.windowLeft ? (
            <span className="rounded-full bg-veg/10 px-2.5 py-1 font-medium text-veg" title="WhatsApp lets you reply free for 24 hours after the customer's last message">
              ● Free replies · {c.windowLeft} left
            </span>
          ) : (
            <span className="rounded-full bg-orange/15 px-2.5 py-1 font-medium text-orange">24-hour window closed · send a template</span>
          )}
          {c.windowLeft && quickReplies.length > 0 && (
            <button type="button" onClick={() => setShowQuick((v) => !v)} aria-expanded={showQuick} className="rounded-full border border-line px-2.5 py-1 font-medium hover:bg-paper">
              ⚡ Quick replies
            </button>
          )}
          <button type="button" onClick={() => setShowTemplates((v) => !v)} aria-expanded={showTemplates} className="rounded-full border border-line px-2.5 py-1 font-medium hover:bg-paper">
            📋 Template
          </button>
        </div>

        {c.windowLeft && (showQuick || text.startsWith("/")) && quickMatches.length > 0 && (
          <ul className="mb-2 max-h-44 overflow-y-auto rounded-xl border border-line bg-cream text-sm" aria-label="Quick replies">
            {quickMatches.map((r) => (
              <li key={r.title}>
                <button type="button" onClick={() => pickQuick(r)} className="block w-full px-3 py-2 text-left hover:bg-paper">
                  <span className="font-semibold">{r.title}</span>
                  <span className="block truncate text-xs text-muted">{r.body}</span>
                </button>
              </li>
            ))}
          </ul>
        )}

        {showTemplates && (
          <div className="mb-2 space-y-2 rounded-xl border border-line bg-cream p-3 text-sm">
            {templateError ? (
              <p className="text-xs text-nonveg">{templateError}</p>
            ) : templates.length === 0 ? (
              <p className="text-xs text-muted">
                No approved templates yet.{" "}
                <Link href="/admin/whatsapp/templates" className="font-semibold text-berry underline">
                  Create one
                </Link>{" "}
                (Meta usually approves within minutes).
              </p>
            ) : (
              <>
                <label className="block text-xs font-semibold" htmlFor="tpl">
                  Template
                </label>
                <select
                  id="tpl"
                  value={tplName}
                  onChange={(e) => {
                    setTplName(e.target.value);
                    setValues([]);
                  }}
                  className="w-full rounded-lg border border-line bg-white px-2 py-1.5"
                >
                  {templates.map((t) => (
                    <option key={t.name} value={t.name}>
                      {t.name} · {t.category.toLowerCase()}
                    </option>
                  ))}
                </select>
                {tpl && (
                  <>
                    {Array.from({ length: tpl.blanks }, (_, i) => (
                      <input
                        key={i}
                        aria-label={`Blank ${i + 1}`}
                        value={values[i] ?? ""}
                        onChange={(e) =>
                          setValues((v) => {
                            const next = [...v];
                            next[i] = e.target.value;
                            return next;
                          })
                        }
                        placeholder={`Blank {{${i + 1}}}${i === 0 && c.name ? `, e.g. ${c.name.split(" ")[0]}` : ""}`}
                        maxLength={300}
                        className="w-full rounded-lg border border-line bg-white px-2 py-1.5"
                      />
                    ))}
                    <p className="whitespace-pre-wrap rounded-lg bg-[#d9fdd3] px-3 py-2 text-xs">
                      {tpl.header && <strong className="block">{tpl.header}</strong>}
                      {fillTemplate(tpl.body, values)}
                    </p>
                    <p className="text-[11px] text-muted">
                      {tpl.category === "MARKETING"
                        ? "Meta charges for marketing templates (about ₹0.86 each, estimated)."
                        : "Meta charges for utility templates outside the free window (about ₹0.14 each, estimated)."}
                    </p>
                    <button
                      type="button"
                      disabled={pending || !connected}
                      onClick={() => run(() => sendTemplateAction(c.id, tpl.name, values), () => setValues([]))}
                      className="rounded-full bg-berry px-4 py-1.5 text-xs font-semibold text-cream disabled:opacity-60"
                    >
                      Send template
                    </button>
                  </>
                )}
              </>
            )}
          </div>
        )}

        {c.windowLeft && (
          <form
            className="flex items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              send();
            }}
          >
            <label htmlFor="wa-reply" className="sr-only">
              Reply
            </label>
            <textarea
              id="wa-reply"
              ref={box}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  send();
                }
              }}
              rows={Math.min(5, Math.max(1, text.split("\n").length))}
              maxLength={4000}
              placeholder={quickReplies.length ? "Type a reply, or / for quick replies" : "Type a reply"}
              className="min-h-11 flex-1 resize-none rounded-2xl border border-line bg-cream px-4 py-2.5 text-sm outline-none focus-visible:border-berry"
            />
            <button
              type="submit"
              disabled={pending || !text.trim() || !connected}
              className="grid size-11 shrink-0 place-items-center rounded-full bg-veg text-white hover:bg-veg/90 disabled:opacity-50"
              aria-label="Send"
            >
              {pending ? "…" : "➤"}
            </button>
          </form>
        )}
        {c.windowLeft && <p className="mt-1.5 text-[11px] text-muted">Enter to send · Shift+Enter for a new line · *bold* _italic_</p>}
      </footer>
    </div>
  );
}
