"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb } from "@seiketsu/db";
import { can, requireStaff } from "@/lib/server/auth";
import { audit } from "@/lib/server/audit";
import { addEnquiryNote, markEnquiryContacted, removeEnquiryNote } from "@/lib/server/enquiries";

export async function markEnquiryContactedAction(form: FormData) {
  const staff = await requireStaff();
  if (!can.manageSettings(staff)) throw new Error("You do not have permission to do that.");
  const id = z.string().uuid().parse(form.get("id"));
  if (await markEnquiryContacted(id, staff.outletId)) {
    await audit(await getDb(), { actorId: staff.id, outletId: staff.outletId, action: "enquiry.contacted", entity: "enquiry", entityId: id });
  }
  revalidatePath("/admin/enquiries");
}

export type NoteState = { error?: string; body?: string } | undefined;

export async function addEnquiryNoteAction(_prev: NoteState, form: FormData): Promise<NoteState> {
  const staff = await requireStaff();
  if (!can.manageSettings(staff)) return { error: "You do not have permission to do that." };
  const typed = String(form.get("body") ?? "");
  const parsed = z.object({ id: z.string().uuid(), body: z.string().trim().min(1, "Write a note first").max(1000, "Keep it under 1,000 characters") }).safeParse(Object.fromEntries(form));
  if (!parsed.success) return { error: parsed.error.issues[0].message, body: typed };
  if (!(await addEnquiryNote(parsed.data.id, staff.outletId, parsed.data.body, staff))) return { error: "That enquiry was not found.", body: typed };
  await audit(await getDb(), { actorId: staff.id, outletId: staff.outletId, action: "enquiry.note", entity: "enquiry", entityId: parsed.data.id });
  revalidatePath("/admin/enquiries");
}

export async function removeEnquiryNoteAction(form: FormData) {
  const staff = await requireStaff();
  if (!can.manageSettings(staff)) throw new Error("You do not have permission to do that.");
  const note = await removeEnquiryNote(z.string().uuid().parse(form.get("noteId")), staff.outletId);
  if (note) await audit(await getDb(), { actorId: staff.id, outletId: staff.outletId, action: "enquiry.note_removed", entity: "enquiry", entityId: note.enquiryId });
  revalidatePath("/admin/enquiries");
}
