"use client";

import { useEffect, useRef, useState } from "react";
import { formatINR } from "@/lib/format";

/**
 * Checkout coupon, drawn as a ticket. Typing a code shows a dashed "cut here" ticket; a valid code stamps a
 * filled ticket with a little confetti; a wrong one shakes; removing it tears the ticket away. All motion
 * stops for people who ask for reduced motion (see globals.css).
 */
export function CouponBox({
  code,
  onCode,
  applied,
  checking,
  error,
  onApply,
  onRemove,
}: {
  /** what is typed in the box (kept by the parent, so a coupon from a shared link can fill it) */
  code: string;
  onCode: (code: string) => void;
  applied: { code: string; savePaise: number } | null;
  checking: boolean;
  error: string | null;
  onApply: (code: string) => void;
  onRemove: () => void;
}) {
  const setCode = onCode;
  const [tried, setTried] = useState("");
  const [leaving, setLeaving] = useState(false);
  const slot = useRef<HTMLDivElement>(null);
  const shake = () => shakeEl(slot.current);
  // A wrong code shakes the ticket.
  useEffect(() => {
    if (error) shakeEl(slot.current);
  }, [error]);

  if (applied) {
    return (
      <div className="coupon-drop relative">
        <div
          className={`coupon-ticket relative flex min-h-[5.25rem] overflow-hidden ${leaving ? "coupon-tear" : "coupon-stamp"}`}
          onAnimationEnd={(e) => {
            if (leaving && e.animationName === "coupon-tear") {
              setLeaving(false);
              setCode("");
              onRemove();
            }
          }}
        >
          <div className="flex w-[4.75rem] shrink-0 flex-col items-center justify-center gap-0.5 bg-berry text-cream">
            <TagIcon className="size-6" />
            <span className="text-[10px] font-bold uppercase tracking-[0.18em]">Saved</span>
          </div>
          <span aria-hidden className="coupon-perf" />
          <div className="flex min-w-0 flex-1 items-center gap-3 bg-butter px-4 py-3">
            <div className="min-w-0 flex-1">
              <p className="flex items-center gap-1.5 text-xs font-semibold text-veg">
                <CheckIcon className="size-3.5" /> Coupon applied
              </p>
              <p className="mt-0.5 truncate font-mono text-lg font-bold tracking-wider text-berry-deep">{applied.code}</p>
              <p className="text-sm">
                You save <CountUp paise={applied.savePaise} from={0} className="font-semibold text-veg" />
              </p>
            </div>
            <button
              type="button"
              disabled={leaving}
              onClick={() => setLeaving(true)}
              className="shrink-0 rounded-full border border-berry/30 bg-cream/70 px-3 py-1.5 text-xs font-semibold text-berry hover:bg-cream"
            >
              Remove
            </button>
          </div>
          <span aria-hidden className="coupon-shine" />
        </div>
        {!leaving && <Confetti />}
        <p className="sr-only" role="status">
          Coupon {applied.code} applied. You save {formatINR(applied.savePaise)}.
        </p>
      </div>
    );
  }

  const apply = () => {
    const c = code.trim();
    if (!c || checking) return;
    // The same wrong code again: the server already said no, so just shake.
    if (error && c === tried) shake();
    setTried(c);
    onApply(c);
  };

  return (
    <div>
      <label htmlFor="coupon" className="flex items-center gap-1.5 text-sm font-medium">
        <TagIcon className="size-4 text-berry" /> Have a coupon?
      </label>
      <div ref={slot} className={`relative mt-1.5 flex gap-2 rounded-2xl border-2 border-dashed p-2 transition-colors ${error ? "border-nonveg/50" : "border-berry/30"}`}>
        <span aria-hidden className="coupon-notch coupon-notch-l" />
        <span aria-hidden className="coupon-notch coupon-notch-r" />
        <input
          id="coupon"
          value={code}
          onChange={(e) => setCode(e.target.value.toUpperCase())}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              apply();
            }
          }}
          placeholder="Enter code"
          autoComplete="off"
          maxLength={20}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? "coupon-error" : undefined}
          className="min-w-0 flex-1 rounded-xl border border-line bg-white px-3 py-2 font-mono font-semibold uppercase tracking-wider outline-none placeholder:font-sans placeholder:font-normal placeholder:normal-case placeholder:tracking-normal placeholder:text-muted/70 focus:border-berry"
        />
        <button
          type="button"
          onClick={apply}
          disabled={!code.trim() || checking}
          className="flex shrink-0 items-center gap-2 rounded-xl bg-berry px-4 text-sm font-semibold text-cream transition-colors hover:bg-berry-deep disabled:cursor-not-allowed disabled:opacity-50"
        >
          {checking ? (
            <>
              <span aria-hidden className="size-4 animate-spin rounded-full border-2 border-cream/40 border-t-cream" />
              Checking
            </>
          ) : (
            "Apply"
          )}
        </button>
      </div>
      {error && (
        <p id="coupon-error" role="alert" className="mt-1.5 flex items-center gap-1.5 text-sm text-nonveg animate-fade-in">
          <span aria-hidden>✕</span> {error}
        </p>
      )}
    </div>
  );
}

function shakeEl(el: HTMLElement | null) {
  if (!el || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  el.animate(
    [{ transform: "none" }, { transform: "translateX(-6px)" }, { transform: "translateX(6px)" }, { transform: "translateX(-4px)" }, { transform: "translateX(3px)" }, { transform: "none" }],
    { duration: 420, easing: "ease-in-out" },
  );
}

/** Counts a rupee amount from where it was (or `from`) to its new value. */
export function CountUp({ paise, from, className }: { paise: number; from?: number; className?: string }) {
  const [shown, setShown] = useState(from ?? paise);
  const current = useRef(from ?? paise);
  useEffect(() => {
    const start = current.current;
    if (start === paise) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const t0 = performance.now();
    let raf = 0;
    const step = (t: number) => {
      const k = still ? 1 : Math.min(1, (t - t0) / 700);
      const eased = 1 - (1 - k) ** 4;
      // Whole rupees while moving, the exact amount at the end.
      const v = k < 1 ? Math.round((start + (paise - start) * eased) / 100) * 100 : paise;
      current.current = v;
      setShown(v);
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [paise]);
  return (
    <span className={`tabular ${className ?? ""}`}>
      <span aria-hidden>{formatINR(shown)}</span>
      <span className="sr-only">{formatINR(paise)}</span>
    </span>
  );
}

// A fixed burst of 16 pieces around a circle, so every render draws the same confetti.
const PIECES = Array.from({ length: 16 }, (_, i) => {
  const a = (i / 16) * Math.PI * 2 + (i % 2 ? 0.2 : -0.1);
  const d = 70 + (i % 4) * 22;
  return {
    x: Math.round(Math.cos(a) * d),
    y: Math.round(Math.sin(a) * d * 0.6) - 10,
    r: (i * 67) % 360,
    c: ["var(--color-berry)", "var(--color-orange)", "var(--color-olive)", "var(--color-pink)", "var(--color-veg)"][i % 5],
    round: i % 3 === 0,
    delay: (i % 4) * 25,
  };
});

function Confetti() {
  return (
    <span aria-hidden className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center">
      {PIECES.map((p, i) => (
        <span
          key={i}
          className={`coupon-confetti absolute ${p.round ? "size-2 rounded-full" : "h-2.5 w-1.5 rounded-[1px]"}`}
          style={{ "--x": `${p.x}px`, "--y": `${p.y}px`, "--r": `${p.r}deg`, background: p.c, animationDelay: `${120 + p.delay}ms` } as React.CSSProperties}
        />
      ))}
    </span>
  );
}

function TagIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
      <path d="M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8Z" />
      <circle cx="7.5" cy="7.5" r="1.5" fill="currentColor" />
      <path d="m15 9-6 6" />
    </svg>
  );
}

function CheckIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
      <path d="m5 12 5 5L20 7" />
    </svg>
  );
}
