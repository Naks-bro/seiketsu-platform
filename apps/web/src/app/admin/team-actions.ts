"use server";

import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb, teamMembers } from "@seiketsu/db";
import { parseContacts, roleEvents, TEAM_EVENTS, TEAM_ROLE_KEYS } from "@seiketsu/core/team";
import { audit } from "@/lib/server/audit";
import { can, requireStaff } from "@/lib/server/auth";
import { rateLimit } from "@/lib/server/rate-limit";
import { postToTeam } from "@/lib/server/team";

export type TeamFormState = { error?: string; ok?: string } | undefined;

export async function postTeamMessageAction(_prev: TeamFormState, form: FormData): Promise<TeamFormState> {
  const staff = await requireStaff();
  if (!can.manageOrders(staff)) return { error: "You do not have permission to post here." };
  const body = String(form.get("body") ?? "").trim();
  if (!body) return { error: "Write a message first." };
  if (body.length > 2000) return { error: "That message is too long (2,000 characters at most)." };
  if (!(await rateLimit(`team-post:${staff.id}`, 20, 60))) return { error: "Too many messages at once. Wait a minute." };
  await postToTeam({ outletId: staff.outletId, event: "chat", body, source: "admin", authorName: staff.name });
  revalidatePath("/admin/team");
  return { ok: "Posted." };
}

export async function addTeamMembersAction(_prev: TeamFormState, form: FormData): Promise<TeamFormState> {
  const staff = await requireStaff();
  if (!can.manageSettings(staff)) return { error: "Only an owner or manager can add people." };
  const role = z.enum(TEAM_ROLE_KEYS).safeParse(form.get("role"));
  if (!role.success) return { error: "Choose their role." };
  const { contacts, invalid } = parseContacts(String(form.get("contacts") ?? ""));
  if (invalid.length) return { error: `Could not read: ${invalid.slice(0, 3).join(", ")}. Use emails or 10-digit mobile numbers.` };
  if (!contacts.length) return { error: "Enter at least one email or mobile number." };
  if (contacts.length > 20) return { error: "Add 20 people at most at a time." };
  const db = await getDb();
  const added = await db
    .insert(teamMembers)
    .values(contacts.map((c) => ({ ...c, outletId: staff.outletId, role: role.data, events: roleEvents(role.data) })))
    .onConflictDoNothing()
    .returning({ id: teamMembers.id });
  await audit(db, { actorId: staff.id, outletId: staff.outletId, action: "team.add", entity: "team_member", entityId: added[0]?.id ?? staff.outletId, data: { added: added.length } });
  revalidatePath("/admin/team");
  return { ok: added.length ? `Added ${added.length}.` : "Everyone there is already in the group." };
}

const memberSchema = z.object({
  id: z.uuid(),
  name: z.string().trim().min(1, "Enter a name").max(60),
  contact: z.string(),
  role: z.enum(TEAM_ROLE_KEYS, "Choose their role"),
});

export async function saveTeamMemberAction(_prev: TeamFormState, form: FormData): Promise<TeamFormState> {
  const staff = await requireStaff();
  if (!can.manageSettings(staff)) return { error: "Only an owner or manager can change people." };
  const email = String(form.get("email") ?? "").trim();
  const phone = String(form.get("phone") ?? "").trim();
  const parsed = memberSchema.safeParse({ id: form.get("id"), name: form.get("name"), contact: `${email},${phone}`, role: form.get("role") });
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const db = await getDb();
  const mine = and(eq(teamMembers.id, parsed.data.id), eq(teamMembers.outletId, staff.outletId));
  const [before] = await db.select().from(teamMembers).where(mine);
  if (!before) return { error: "That person is no longer in the group." };

  if (form.get("intent") === "remove") {
    await db.delete(teamMembers).where(mine);
    await audit(db, { actorId: staff.id, outletId: staff.outletId, action: "team.remove", entity: "team_member", entityId: before.id });
    revalidatePath("/admin/team");
    return { ok: "Removed." };
  }

  const e = email ? parseContacts(email).contacts[0]?.email : null;
  const p = phone && phone === before.phone ? phone : phone ? parseContacts(phone).contacts[0]?.phone : null;
  if (email && !e) return { error: "That email is not valid." };
  if (phone && !p) return { error: "Enter a 10-digit mobile number." };
  if (!e && !p) return { error: "Keep an email or a mobile number." };
  const events = TEAM_EVENTS.map((x) => x.key).filter((k) => form.get(`event_${k}`) === "on");
  try {
    // A new number has not messaged us yet, so its WhatsApp window starts closed.
    await db.update(teamMembers).set({ name: parsed.data.name, email: e ?? null, phone: p ?? null, role: parsed.data.role, events, ...(p === before.phone ? {} : { lastInboundAt: null }) }).where(mine);
  } catch (err) {
    console.error("[team] save failed", err);
    return { error: "Could not save. Is that email or number already used by someone else here?" };
  }
  await audit(db, { actorId: staff.id, outletId: staff.outletId, action: "team.update", entity: "team_member", entityId: before.id, data: { role: parsed.data.role, events } });
  revalidatePath("/admin/team");
  return { ok: "Saved." };
}
