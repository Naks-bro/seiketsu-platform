"use client";

import { useActionState } from "react";
import { field } from "@/components/admin/ui";
import { addEnquiryNoteAction, removeEnquiryNoteAction } from "../../enquiry-actions";

export function EnquiryNotes({ enquiryId, name, notes }: { enquiryId: string; name: string; notes: { id: string; body: string; by: string; at: string }[] }) {
  const [state, action, pending] = useActionState(addEnquiryNoteAction, undefined);
  return (
    <div className="w-64 space-y-2">
      {notes.length > 0 && (
        <ul className="space-y-2">
          {notes.map((n) => (
            <li key={n.id} className="rounded-lg bg-butter/50 px-2.5 py-1.5">
              <p className="whitespace-pre-line break-words">{n.body}</p>
              <div className="mt-0.5 flex items-baseline justify-between gap-2 text-xs text-muted">
                <span>{n.by}, {n.at}</span>
                <form action={removeEnquiryNoteAction}>
                  <input type="hidden" name="noteId" value={n.id} />
                  <button type="submit" className="underline hover:text-nonveg">Remove<span className="sr-only"> note: {n.body.slice(0, 40)}</span></button>
                </form>
              </div>
            </li>
          ))}
        </ul>
      )}
      <form action={action} className="flex items-end gap-2">
        <input type="hidden" name="id" value={enquiryId} />
        <textarea key={state?.body} name="body" rows={1} maxLength={1000} required readOnly={pending} defaultValue={state?.body} placeholder="Add a note" aria-label={`Note about ${name}`} className={`${field} field-sizing-content max-h-40`} />
        <button type="submit" disabled={pending} className="min-h-9 shrink-0 rounded-full border border-line px-3 text-xs font-medium hover:bg-paper disabled:opacity-60">{pending ? "Saving…" : "Save"}</button>
      </form>
      {state?.error && <p role="alert" className="text-xs text-nonveg">{state.error}</p>}
    </div>
  );
}
