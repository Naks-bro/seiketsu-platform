"use client";

import { useActionState, useState } from "react";
import { useRouter } from "next/navigation";
import { roleEvents, TEAM_EVENTS, TEAM_ROLES, type TeamEvent, type TeamRole } from "@seiketsu/core/team";
import { useLive } from "@/lib/live";
import { addTeamMembersAction, postTeamMessageAction, saveTeamMemberAction, type TeamFormState } from "../../team-actions";

const box = "w-full rounded-lg border border-line bg-white px-3 py-2 text-sm";
const primary = "rounded-full bg-berry px-5 py-2 text-sm font-semibold text-cream hover:bg-berry-deep disabled:opacity-60";

function Result({ state }: { state: TeamFormState }) {
  if (state?.error) return <span role="alert" className="text-sm text-nonveg">{state.error}</span>;
  return state?.ok ? <span role="status" className="text-sm text-olive-ink">{state.ok}</span> : null;
}

/** Refreshes the page whenever an order changes or someone posts. */
export function TeamLive({ outletId }: { outletId: string }) {
  const router = useRouter();
  useLive(`outlet-${outletId}`, () => router.refresh());
  return null;
}

export function PostForm() {
  const [state, action, pending] = useActionState(postTeamMessageAction, undefined);
  return (
    <form action={action} className="space-y-2">
      <label htmlFor="team-body" className="text-sm font-medium">Write to the team</label>
      <textarea id="team-body" name="body" rows={2} maxLength={2000} required className={box} />
      <div className="flex items-center gap-3">
        <button type="submit" disabled={pending} className={primary}>{pending ? "Posting…" : "Post"}</button>
        <Result state={state} />
      </div>
    </form>
  );
}

export function AddMembersForm() {
  const [state, action, pending] = useActionState(addTeamMembersAction, undefined);
  const [role, setRole] = useState<TeamRole | "">("");
  return (
    <form action={action} className="space-y-2">
      <label htmlFor="team-contacts" className="text-sm font-medium">Add people</label>
      <textarea id="team-contacts" name="contacts" rows={2} required aria-describedby="team-contacts-help" className={box} />
      <p id="team-contacts-help" className="text-xs text-muted">Emails or mobile numbers, separated by commas.</p>
      <label htmlFor="team-role" className="block text-sm font-medium">Their role</label>
      <select id="team-role" name="role" required value={role} onChange={(e) => setRole(e.target.value as TeamRole)} className={box}>
        <option value="" disabled>Choose a role</option>
        {TEAM_ROLES.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}
      </select>
      {role && <p className="text-xs text-muted">Gets: {TEAM_EVENTS.filter((e) => roleEvents(role).includes(e.key)).map((e) => e.label).join(", ")}. You can change this per person.</p>}
      <div className="flex items-center gap-3">
        <button type="submit" disabled={pending} className={primary}>{pending ? "Adding…" : "Add"}</button>
        <Result state={state} />
      </div>
    </form>
  );
}

type Member = { id: string; name: string; email: string | null; phone: string | null; role: TeamRole; roleLabel: string; events: TeamEvent[]; whatsapp: string | null };

export function MemberCard({ m }: { m: Member }) {
  const [state, action, pending] = useActionState(saveTeamMemberAction, undefined);
  const [role, setRole] = useState(m.role);
  const [events, setEvents] = useState(m.events);
  return (
    <details className="border-t border-line py-3">
      <summary className="cursor-pointer text-sm">
        <span className="font-semibold">{m.name}</span> <span className="text-muted">({m.roleLabel})</span>
        <span className="block break-all text-muted">{[m.email, m.phone].filter(Boolean).join(", ")}</span>
        {m.whatsapp && <span className="block text-xs text-muted">{m.whatsapp}</span>}
      </summary>
      <form action={action} className="mt-3 space-y-3">
        <input type="hidden" name="id" value={m.id} />
        <label className="block space-y-1 text-sm">Name<input name="name" defaultValue={m.name} required maxLength={60} className={box} /></label>
        <label className="block space-y-1 text-sm">Email<input name="email" type="email" defaultValue={m.email ?? ""} className={box} /></label>
        <label className="block space-y-1 text-sm">WhatsApp number<input name="phone" inputMode="tel" defaultValue={m.phone ?? ""} className={box} /></label>
        <label className="block space-y-1 text-sm">Role
          <select name="role" value={role} onChange={(e) => { const r = e.target.value as TeamRole; setRole(r); if (r !== "custom") setEvents(roleEvents(r)); }} className={box}>
            {TEAM_ROLES.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}
          </select>
        </label>
        <fieldset className="space-y-1.5 text-sm">
          <legend className="mb-1 font-medium">Gets updates about</legend>
          {TEAM_EVENTS.map((e) => (
            <label key={e.key} className="flex items-center gap-2">
              <input type="checkbox" name={`event_${e.key}`} checked={events.includes(e.key)} onChange={(x) => setEvents(x.target.checked ? [...events, e.key] : events.filter((k) => k !== e.key))} className="size-4 accent-[var(--color-berry)]" />
              {e.label}
            </label>
          ))}
        </fieldset>
        <div className="flex flex-wrap items-center gap-3">
          <button type="submit" disabled={pending} className={primary}>{pending ? "Saving…" : "Save"}</button>
          <button type="submit" name="intent" value="remove" disabled={pending} className="text-sm text-nonveg underline">Remove</button>
          <Result state={state} />
        </div>
      </form>
    </details>
  );
}
