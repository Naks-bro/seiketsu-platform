"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { fillTemplate, placeholderCount, templateProblems, type TemplateDraft } from "@seiketsu/core/wa-template";
import { createTemplateAction, deleteTemplateAction } from "@/app/admin/whatsapp-actions";
import { btnGhost, btnPrimary, field, panel } from "@/components/admin/ui";

const STATUS: Record<string, { label: string; cls: string }> = {
  APPROVED: { label: "Approved", cls: "bg-veg/15 text-veg" },
  PENDING: { label: "In review", cls: "bg-butter text-ink" },
  IN_APPEAL: { label: "In appeal", cls: "bg-butter text-ink" },
  REJECTED: { label: "Rejected", cls: "bg-nonveg/10 text-nonveg" },
  PAUSED: { label: "Paused", cls: "bg-orange/15 text-orange" },
  DISABLED: { label: "Disabled", cls: "bg-paper text-muted" },
};

/** A WhatsApp-style bubble for a template. */
function Bubble({ header, body, footer, buttons }: { header: string | null; body: string; footer: string | null; buttons: string[] }) {
  return (
    <div className="max-w-sm overflow-hidden rounded-lg rounded-tl-sm bg-white text-[13px] shadow-sm">
      <div className="space-y-1 px-3 py-2">
        {header && <p className="font-bold">{header}</p>}
        <p className="whitespace-pre-wrap break-words">{body || <span className="text-muted">Your message…</span>}</p>
        {footer && <p className="text-[11px] text-muted">{footer}</p>}
      </div>
      {buttons.map((b, i) => (
        <p key={i} className="border-t border-line py-1.5 text-center font-medium text-[#027eb5]">
          {b}
        </p>
      ))}
    </div>
  );
}

export type CardTemplate = {
  name: string;
  status: string;
  category: string;
  language: string;
  rejectedReason: string | null;
  header: string | null;
  body: string;
  footer: string | null;
  buttons: string[];
  protected: boolean;
};

export function TemplateCard({ t }: { t: CardTemplate }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const s = STATUS[t.status] ?? { label: t.status, cls: "bg-paper text-muted" };
  return (
    <article className={panel}>
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-mono text-sm font-semibold">{t.name}</h3>
        <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${s.cls}`}>{s.label}</span>
        <span className="rounded-full bg-paper px-2 py-0.5 text-[11px] font-medium text-muted">{t.category.toLowerCase()}</span>
        <span className="text-[11px] text-muted">{t.language}</span>
      </div>
      {t.rejectedReason && <p className="mt-2 text-xs text-nonveg">Meta&apos;s reason: {t.rejectedReason.replaceAll("_", " ").toLowerCase()}</p>}
      <div className="mt-3 rounded-xl bg-[#efeae2] p-3">
        <Bubble header={t.header} body={t.body} footer={t.footer} buttons={t.buttons} />
      </div>
      {t.protected ? (
        <p className="mt-2 text-[11px] text-muted">Used by the website for sign-in codes or order updates.</p>
      ) : (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {confirm ? (
            <>
              <span className="text-xs">Delete for good? Meta won&apos;t let you reuse this name for 30 days.</span>
              <button
                type="button"
                disabled={pending}
                onClick={() =>
                  start(async () => {
                    const r = await deleteTemplateAction(t.name);
                    if (r.ok) router.refresh();
                    else setError(r.error);
                  })
                }
                className="rounded-full bg-nonveg px-3 py-1 text-xs font-semibold text-white disabled:opacity-60"
              >
                {pending ? "Deleting…" : "Delete"}
              </button>
              <button type="button" onClick={() => setConfirm(false)} className="text-xs text-muted underline">
                Cancel
              </button>
            </>
          ) : (
            <button type="button" onClick={() => setConfirm(true)} className="text-xs text-muted underline hover:text-nonveg">
              Delete
            </button>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="mt-2 text-xs text-nonveg">
          {error}
        </p>
      )}
    </article>
  );
}

const EMPTY: TemplateDraft = { name: "", category: "UTILITY", language: "en", header: "", body: "", footer: "", examples: [], quickReplies: [], url: null, phone: null };

export function TemplateBuilder({ disabled }: { disabled: boolean }) {
  const router = useRouter();
  const [d, setD] = useState<TemplateDraft>(EMPTY);
  const [touched, setTouched] = useState(false);
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [serverProblems, setServerProblems] = useState<Record<string, string>>({});
  const blanks = placeholderCount(d.body);
  const problems = touched ? { ...templateProblems(d), ...serverProblems } : serverProblems;
  const set = (p: Partial<TemplateDraft>) => {
    setD((v) => ({ ...v, ...p }));
    setServerProblems({});
  };
  const err = (k: string) =>
    problems[k] ? (
      <p className="mt-1 text-xs text-nonveg" id={`tp-${k}`}>
        {problems[k]}
      </p>
    ) : null;

  const submit = () => {
    setTouched(true);
    setMsg(null);
    if (Object.keys(templateProblems(d)).length) {
      setMsg({ ok: false, text: "Fix the highlighted fields." });
      return;
    }
    start(async () => {
      const r = await createTemplateAction(d);
      if (r.ok) {
        setMsg({ ok: true, text: r.message ?? "Submitted." });
        setD(EMPTY);
        setTouched(false);
        router.refresh();
      } else {
        setMsg({ ok: false, text: r.error });
        setServerProblems(r.problems ?? {});
      }
    });
  };

  const buttons = [...d.quickReplies.map((q) => q || "Reply"), ...(d.url ? [`🔗 ${d.url.text || "Link"}`] : []), ...(d.phone ? [`📞 ${d.phone.text || "Call"}`] : [])];

  return (
    <div className={`${panel} space-y-4`}>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="text-sm font-semibold" htmlFor="tp-name-in">
            Name
          </label>
          <input
            id="tp-name-in"
            value={d.name}
            onChange={(e) => set({ name: e.target.value.toLowerCase().replace(/[\s-]+/g, "_") })}
            placeholder="weekend_offer"
            aria-invalid={!!problems.name}
            aria-describedby={problems.name ? "tp-name" : undefined}
            className={`${field} mt-1 font-mono`}
          />
          {err("name")}
        </div>
        <div>
          <span className="text-sm font-semibold">Type</span>
          <div className="mt-1 grid grid-cols-2 gap-1 rounded-lg border border-line p-1 text-sm" role="radiogroup" aria-label="Template type">
            {(["UTILITY", "MARKETING"] as const).map((c) => (
              <button
                key={c}
                type="button"
                role="radio"
                aria-checked={d.category === c}
                onClick={() => set({ category: c })}
                className={`rounded-md px-2 py-1.5 font-medium ${d.category === c ? "bg-berry text-cream" : "hover:bg-paper"}`}
              >
                {c === "UTILITY" ? "Service / update" : "Offer / promo"}
              </button>
            ))}
          </div>
          <p className="mt-1 text-[11px] text-muted">
            {d.category === "UTILITY"
              ? "About an order or something the customer asked for. Cheaper (about ₹0.14, estimated)."
              : "Offers, new dishes, win-backs. About ₹0.86 each (estimated); customers can opt out."}
          </p>
        </div>
      </div>

      <div>
        <label className="text-sm font-semibold" htmlFor="tp-header-in">
          Title <span className="font-normal text-muted">(optional)</span>
        </label>
        <input
          id="tp-header-in"
          value={d.header}
          onChange={(e) => set({ header: e.target.value })}
          maxLength={60}
          placeholder="e.g. Your order is ready 🥗"
          aria-invalid={!!problems.header}
          className={`${field} mt-1`}
        />
        {err("header")}
      </div>

      <div>
        <div className="flex items-baseline justify-between">
          <label className="text-sm font-semibold" htmlFor="tp-body-in">
            Message
          </label>
          <button type="button" onClick={() => set({ body: `${d.body}{{${blanks + 1}}}` })} className="text-xs font-semibold text-berry hover:underline">
            + Add a blank {`{{${blanks + 1}}}`}
          </button>
        </div>
        <textarea
          id="tp-body-in"
          value={d.body}
          onChange={(e) => set({ body: e.target.value })}
          rows={5}
          maxLength={1024}
          placeholder="Hi {{1}}, thanks for ordering with Seiketsu! …"
          aria-invalid={!!problems.body}
          className={`${field} mt-1`}
        />
        <p className="mt-1 text-[11px] text-muted">Blanks like {"{{1}}"} are filled in each time you send it, e.g. the customer&apos;s name. *bold* and _italic_ work.</p>
        {err("body")}
      </div>

      {blanks > 0 && (
        <div className="rounded-xl bg-cream p-3">
          <p className="text-sm font-semibold">Sample values for Meta&apos;s reviewers</p>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            {Array.from({ length: blanks }, (_, i) => (
              <input
                key={i}
                aria-label={`Sample for blank ${i + 1}`}
                value={d.examples[i] ?? ""}
                onChange={(e) => {
                  const examples = [...d.examples];
                  examples[i] = e.target.value;
                  set({ examples });
                }}
                placeholder={`{{${i + 1}}} e.g. ${i === 0 ? "Asha" : "SK-1006"}`}
                aria-invalid={!!problems.examples && !d.examples[i]?.trim()}
                className={field}
              />
            ))}
          </div>
          {err("examples")}
        </div>
      )}

      <div>
        <label className="text-sm font-semibold" htmlFor="tp-footer-in">
          Footer <span className="font-normal text-muted">(optional, small grey text)</span>
        </label>
        <input
          id="tp-footer-in"
          value={d.footer}
          onChange={(e) => set({ footer: e.target.value })}
          maxLength={60}
          placeholder="Seiketsu · Versova"
          aria-invalid={!!problems.footer}
          className={`${field} mt-1`}
        />
        {err("footer")}
      </div>

      <fieldset className="space-y-2">
        <legend className="text-sm font-semibold">Buttons</legend>
        {d.quickReplies.map((q, i) => (
          <div key={i} className="flex gap-2">
            <input
              aria-label={`Reply button ${i + 1}`}
              value={q}
              maxLength={25}
              onChange={(e) => set({ quickReplies: d.quickReplies.map((x, j) => (j === i ? e.target.value : x)) })}
              placeholder="e.g. Yes, book it"
              aria-invalid={!!problems.quickReplies && !q.trim()}
              className={field}
            />
            <button type="button" onClick={() => set({ quickReplies: d.quickReplies.filter((_, j) => j !== i) })} className="px-2 text-muted hover:text-nonveg" aria-label="Remove button">
              ✕
            </button>
          </div>
        ))}
        {err("quickReplies")}
        {d.url && (
          <div className="grid gap-2 sm:grid-cols-[1fr_1.4fr_auto]">
            <input
              aria-label="Link button label"
              value={d.url.text}
              maxLength={25}
              onChange={(e) => set({ url: { url: d.url?.url ?? "", text: e.target.value } })}
              placeholder="Order now"
              aria-invalid={!!problems.url}
              className={field}
            />
            <input
              aria-label="Link"
              value={d.url.url}
              onChange={(e) => set({ url: { text: d.url?.text ?? "", url: e.target.value } })}
              placeholder="https://www.seiketsu.co.in/menu"
              aria-invalid={!!problems.url}
              className={field}
            />
            <button type="button" onClick={() => set({ url: null })} className="px-2 text-muted hover:text-nonveg" aria-label="Remove link button">
              ✕
            </button>
          </div>
        )}
        {err("url")}
        {d.phone && (
          <div className="grid gap-2 sm:grid-cols-[1fr_1.4fr_auto]">
            <input
              aria-label="Call button label"
              value={d.phone.text}
              maxLength={25}
              onChange={(e) => set({ phone: { phone: d.phone?.phone ?? "", text: e.target.value } })}
              placeholder="Call us"
              aria-invalid={!!problems.phone}
              className={field}
            />
            <input
              aria-label="Phone number"
              value={d.phone.phone}
              onChange={(e) => set({ phone: { text: d.phone?.text ?? "", phone: e.target.value } })}
              placeholder="+91 98765 43210"
              aria-invalid={!!problems.phone}
              className={field}
            />
            <button type="button" onClick={() => set({ phone: null })} className="px-2 text-muted hover:text-nonveg" aria-label="Remove call button">
              ✕
            </button>
          </div>
        )}
        {err("phone")}
        <div className="flex flex-wrap gap-2">
          {d.quickReplies.length < 3 && (
            <button type="button" onClick={() => set({ quickReplies: [...d.quickReplies, ""] })} className={btnGhost}>
              + Reply button
            </button>
          )}
          {!d.url && (
            <button type="button" onClick={() => set({ url: { text: "", url: "https://www.seiketsu.co.in/menu" } })} className={btnGhost}>
              + Link button
            </button>
          )}
          {!d.phone && (
            <button type="button" onClick={() => set({ phone: { text: "Call us", phone: "" } })} className={btnGhost}>
              + Call button
            </button>
          )}
        </div>
      </fieldset>

      <div className="rounded-xl bg-[#efeae2] p-3">
        <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">Preview</p>
        <Bubble header={d.header.trim() || null} body={fillTemplate(d.body, d.examples)} footer={d.footer.trim() || null} buttons={buttons} />
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={submit} disabled={pending || disabled} className={btnPrimary}>
          {pending ? "Submitting…" : "Submit to Meta for review"}
        </button>
        {msg && (
          <p role={msg.ok ? "status" : "alert"} className={`text-sm ${msg.ok ? "text-veg" : "text-nonveg"}`}>
            {msg.text}
          </p>
        )}
      </div>
    </div>
  );
}
