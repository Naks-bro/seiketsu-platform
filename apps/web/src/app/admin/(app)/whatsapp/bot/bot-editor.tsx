"use client";

import { useState, useTransition } from "react";
import { optionsMessage, WA_LIMITS, welcomeMessage, type WaBotContent } from "@seiketsu/core/wa-bot";
import { saveBotAction } from "@/app/admin/whatsapp-actions";
import { btnGhost, btnPrimary, field, panel } from "@/components/admin/ui";

type Pair = { title: string; body: string };

function Count({ n, max }: { n: number; max: number }) {
  return (
    <span className={`text-[11px] ${n > max ? "font-semibold text-nonveg" : "text-muted"}`}>
      {n}/{max}
    </span>
  );
}

/** Edits a list of title + answer pairs (FAQs, quick replies). */
function Pairs({
  label,
  hint,
  items,
  max,
  titleMax,
  titlePlaceholder,
  bodyPlaceholder,
  onChange,
}: {
  label: string;
  hint: string;
  items: Pair[];
  max: number;
  titleMax: number;
  titlePlaceholder: string;
  bodyPlaceholder: string;
  onChange: (v: Pair[]) => void;
}) {
  const set = (i: number, p: Partial<Pair>) => onChange(items.map((x, j) => (j === i ? { ...x, ...p } : x)));
  return (
    <section className={panel}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-display text-xl text-berry">{label}</h2>
        <span className="text-xs text-muted">
          {items.length} of {max}
        </span>
      </div>
      <p className="mt-1 text-sm text-muted">{hint}</p>
      <ol className="mt-4 space-y-3">
        {items.map((it, i) => (
          <li key={i} className="rounded-xl border border-line bg-cream p-3">
            <div className="flex items-center gap-2">
              <input
                aria-label={`${label} ${i + 1} title`}
                value={it.title}
                onChange={(e) => set(i, { title: e.target.value })}
                placeholder={titlePlaceholder}
                aria-invalid={it.title.length > titleMax || (!it.title.trim() && !!it.body.trim())}
                className={`${field} font-semibold`}
              />
              <Count n={it.title.length} max={titleMax} />
              <button
                type="button"
                onClick={() => onChange(items.filter((_, j) => j !== i))}
                className="rounded-full px-2 py-1 text-sm text-muted hover:bg-paper hover:text-nonveg"
                aria-label={`Remove ${it.title || "item"}`}
              >
                ✕
              </button>
            </div>
            <textarea
              aria-label={`${label} ${i + 1} answer`}
              value={it.body}
              onChange={(e) => set(i, { body: e.target.value })}
              placeholder={bodyPlaceholder}
              rows={3}
              aria-invalid={it.body.length > WA_LIMITS.body || (!it.body.trim() && !!it.title.trim())}
              className={`${field} mt-2`}
            />
          </li>
        ))}
      </ol>
      {items.length < max && (
        <button type="button" onClick={() => onChange([...items, { title: "", body: "" }])} className={`${btnGhost} mt-3`}>
          + Add
        </button>
      )}
    </section>
  );
}

/** WhatsApp's *bold* and _italic_ for the preview. */
function lines(t: string) {
  return t.split("\n").map((l, i) => (
    <span key={i} className="block min-h-[1em]">
      {l.split(/(\*[^*]+\*|_[^_]+_)/g).map((p, j) => (/^\*.+\*$/.test(p) ? <strong key={j}>{p.slice(1, -1)}</strong> : /^_.+_$/.test(p) ? <em key={j}>{p.slice(1, -1)}</em> : p))}
    </span>
  ));
}

/** A phone-sized preview of how the welcome and options look in WhatsApp. */
function Preview({ c, hasMap }: { c: WaBotContent; hasMap: boolean }) {
  const w = welcomeMessage(c);
  const o = optionsMessage(c, { hasMap });
  const buttons = w.type === "button" ? w.action.buttons.map((b) => b.reply.title) : [];
  const rows = o.type === "list" ? o.action.sections[0].rows : [];
  return (
    <div className="mx-auto w-full max-w-[340px] overflow-hidden rounded-[2rem] border-8 border-ink bg-[#efeae2] shadow-xl">
      <div className="flex items-center gap-2 bg-[#008069] px-3 py-2.5 text-white">
        <span className="grid size-8 place-items-center rounded-full bg-white/20 text-xs font-bold">S</span>
        <span className="text-sm font-semibold">Seiketsu</span>
      </div>
      <div className="space-y-2 p-3 text-[13px]">
        <div className="ml-auto w-fit rounded-lg rounded-tr-sm bg-[#d9fdd3] px-3 py-1.5 shadow-sm">Hi</div>
        <div className="max-w-[90%] overflow-hidden rounded-lg rounded-tl-sm bg-white shadow-sm">
          <p className="px-3 py-2">{lines(c.greeting)}</p>
          {buttons.map((b) => (
            <p key={b} className="border-t border-line py-2 text-center text-[13px] font-medium text-[#027eb5]">
              {b}
            </p>
          ))}
        </div>
        <div className="ml-auto w-fit rounded-lg rounded-tr-sm bg-[#d9fdd3] px-3 py-1.5 shadow-sm">More options</div>
        <div className="max-w-[90%] overflow-hidden rounded-lg rounded-tl-sm bg-white shadow-sm">
          <p className="px-3 py-2">{lines(o.body.text)}</p>
          <p className="border-t border-line py-2 text-center font-medium text-[#027eb5]">☰ Options</p>
        </div>
        <ul className="max-w-[90%] overflow-hidden rounded-lg bg-white text-[12px] shadow-sm" aria-label="Options list preview">
          {rows.map((r) => (
            <li key={r.id} className="border-b border-line px-3 py-1.5 last:border-0">
              <span className="font-medium">{r.title}</span>
              {"description" in r && r.description && <span className="block text-[11px] text-muted">{r.description}</span>}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

export function BotEditor({ initial, hasMap }: { initial: WaBotContent; hasMap: boolean }) {
  const [c, setC] = useState<WaBotContent>(initial);
  const [saved, setSaved] = useState<WaBotContent>(initial);
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const dirty = JSON.stringify(c) !== JSON.stringify(saved);

  const save = () =>
    start(async () => {
      const clean = { ...c, faqs: c.faqs.filter((f) => f.title.trim() || f.body.trim()), quickReplies: c.quickReplies.filter((f) => f.title.trim() || f.body.trim()) };
      const r = await saveBotAction(clean);
      if (r.ok) {
        setC(clean);
        setSaved(clean);
      }
      setMsg(r.ok ? { ok: true, text: r.message ?? "Saved." } : { ok: false, text: r.error });
    });

  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
      <div className="space-y-5">
        <section className={panel}>
          <h2 className="font-display text-xl text-berry">Welcome message</h2>
          <p className="mt-1 text-sm text-muted">
            The first reply a customer gets, with three buttons: <strong>Menu &amp; order</strong>, <strong>Track order</strong> and <strong>More options</strong>. Use *bold* and
            _italic_.
          </p>
          <textarea
            aria-label="Welcome message"
            value={c.greeting}
            onChange={(e) => setC({ ...c, greeting: e.target.value })}
            rows={5}
            aria-invalid={c.greeting.length > WA_LIMITS.greeting}
            className={`${field} mt-3`}
          />
          <div className="mt-1 text-right">
            <Count n={c.greeting.length} max={WA_LIMITS.greeting} />
          </div>
        </section>

        <section className={panel}>
          <h2 className="font-display text-xl text-berry">When a customer asks for a person</h2>
          <p className="mt-1 text-sm text-muted">
            Sent when they tap <strong>Talk to our team</strong>, type something like &ldquo;talk to someone&rdquo;, or ask something the assistant can&apos;t answer. The chat then
            appears in your Inbox under <strong>Needs reply</strong> and the assistant stays quiet.
          </p>
          <textarea
            aria-label="Hand-over message"
            value={c.handoff}
            onChange={(e) => setC({ ...c, handoff: e.target.value })}
            rows={3}
            aria-invalid={c.handoff.length > WA_LIMITS.handoff}
            className={`${field} mt-3`}
          />
          <div className="mt-1 text-right">
            <Count n={c.handoff.length} max={WA_LIMITS.handoff} />
          </div>
        </section>

        <Pairs
          label="FAQs"
          hint={`Tappable answers in the "More options" list, e.g. timings, delivery areas, how to pay. Titles show in the list (${WA_LIMITS.title} characters max).`}
          items={c.faqs}
          max={WA_LIMITS.faqs}
          titleMax={WA_LIMITS.title}
          titlePlaceholder="e.g. Opening hours"
          bodyPlaceholder="The answer the customer receives"
          onChange={(faqs) => setC({ ...c, faqs })}
        />

        <Pairs
          label="Quick replies for staff"
          hint="Saved answers your team can drop into a chat from the Inbox (type / in the reply box). They can edit before sending."
          items={c.quickReplies}
          max={WA_LIMITS.quickReplies}
          titleMax={40}
          titlePlaceholder="e.g. Order delayed"
          bodyPlaceholder="Sorry for the wait! Your order is being packed and will be ready in about 10 minutes."
          onChange={(quickReplies) => setC({ ...c, quickReplies })}
        />

        <div className="sticky bottom-3 z-10 flex flex-wrap items-center gap-3 rounded-2xl border border-line bg-white/95 p-3 shadow-lg backdrop-blur">
          <button type="button" onClick={save} disabled={pending || !dirty} className={btnPrimary}>
            {pending ? "Saving…" : "Save changes"}
          </button>
          {dirty && (
            <button type="button" onClick={() => setC(saved)} className={btnGhost}>
              Undo changes
            </button>
          )}
          {msg ? (
            <p role={msg.ok ? "status" : "alert"} className={`text-sm ${msg.ok ? "text-veg" : "text-nonveg"}`}>
              {msg.text}
            </p>
          ) : (
            !dirty && <p className="text-sm text-muted">All changes saved.</p>
          )}
        </div>
      </div>

      <aside className="xl:sticky xl:top-4 xl:self-start">
        <p className="mb-3 text-center text-xs font-semibold uppercase tracking-wide text-muted">Live preview</p>
        <Preview c={c} hasMap={hasMap} />
      </aside>
    </div>
  );
}
