"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { DEMO_STEPS } from "@seiketsu/core/demo";
import { btnGhost, btnPrimary, FormMessage, panel } from "@/components/admin/ui";
import { clearDemoAction, openDemoAction, playDemoStepAction, startDemoAction, type DemoState } from "../../demo-actions";

function ActionButton({ action, label, busy, plain }: { action: () => Promise<DemoState>; label: string; busy: string; plain?: boolean }) {
  const [state, run, pending] = useActionState(action, undefined);
  return (
    <form action={run} className="space-y-1">
      <button type="submit" disabled={pending} className={plain ? btnGhost : btnPrimary}>{pending ? busy : label}</button>
      <FormMessage state={state} />
    </form>
  );
}

export const StartDemo = ({ label, plain }: { label: string; plain?: boolean }) => <ActionButton action={startDemoAction} label={label} busy="Filling…" plain={plain} />;
export const OpenDemo = () => <ActionButton action={openDemoAction} label="Open demo" busy="Opening…" />;
export const ClearDemo = () => <ActionButton action={clearDemoAction} label="Clear demo data" busy="Clearing…" plain />;

const PAUSE_MS = 2500;

/** Plays the steps one by one, automatically or one press at a time. */
export function Simulation() {
  const [done, setDone] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useRef("");
  const stop = useRef(false);
  useEffect(() => () => { stop.current = true; }, []);
  const finished = done === DEMO_STEPS.length;

  async function step(at: number) {
    if (at === 0) run.current = crypto.randomUUID();
    setBusy(true);
    setError(null);
    const r = await playDemoStepAction(DEMO_STEPS[at].key, run.current).catch(() => ({ ok: false as const, error: "No connection. Try again." }));
    setBusy(false);
    if (r.ok) setDone(at + 1);
    else setError(r.error);
    return r.ok;
  }

  async function play() {
    stop.current = false;
    setPlaying(true);
    for (let at = finished ? 0 : done; at < DEMO_STEPS.length && !stop.current; at++) {
      if (at === 0) setDone(0);
      if (!(await step(at))) break;
      if (at < DEMO_STEPS.length - 1) await new Promise((r) => setTimeout(r, PAUSE_MS));
    }
    setPlaying(false);
  }

  return (
    <section className={panel}>
      <h2 className="font-display text-xl">Simulation</h2>
      <p className="mt-1 text-sm text-muted">A busy hour at the café, start to finish. It takes about a minute.</p>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        {playing ? (
          <button type="button" className={btnPrimary} onClick={() => { stop.current = true; }}>Pause</button>
        ) : (
          <>
            <button type="button" className={btnPrimary} disabled={busy} onClick={play}>{finished ? "Run again" : done ? "Continue" : "Run simulation"}</button>
            {!finished && <button type="button" className={btnGhost} disabled={busy} onClick={() => step(done)}>Next step only</button>}
          </>
        )}
        <span role="status" className="text-sm text-muted">{finished ? "Finished" : `${done} of ${DEMO_STEPS.length} done`}</span>
      </div>
      {error && <p role="alert" className="mt-2 text-sm text-nonveg">{error}</p>}
      <ol className="mt-4 grid gap-x-8 gap-y-1.5 text-sm sm:grid-cols-2">
        {DEMO_STEPS.map((s, i) => (
          <li key={s.key} className={i < done ? "text-veg" : i === done && (busy || playing) ? "font-semibold" : "text-muted"}>
            {i + 1}. {s.label}{i < done && <span className="sr-only"> (done)</span>}
          </li>
        ))}
      </ol>
    </section>
  );
}
