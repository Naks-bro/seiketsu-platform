import "server-only";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { enquiries, enquiryNotes, getDb } from "@seiketsu/db";

/** Plans enquiries, newest first, each with its staff notes in the order they were written. */
export async function listEnquiries(outletId: string, limit = 500) {
  const db = await getDb();
  const rows = await db.select().from(enquiries).where(eq(enquiries.outletId, outletId)).orderBy(desc(enquiries.createdAt)).limit(limit);
  const notes = rows.length
    ? await db.select().from(enquiryNotes).where(inArray(enquiryNotes.enquiryId, rows.map((r) => r.id))).orderBy(asc(enquiryNotes.createdAt))
    : [];
  return rows.map((r) => ({ ...r, notes: notes.filter((n) => n.enquiryId === r.id) }));
}

/** False when the enquiry is not this outlet's. */
export async function addEnquiryNote(enquiryId: string, outletId: string, body: string, author: { id: string; name: string }) {
  const db = await getDb();
  const [mine] = await db.select({ id: enquiries.id }).from(enquiries).where(and(eq(enquiries.id, enquiryId), eq(enquiries.outletId, outletId)));
  if (!mine) return false;
  await db.insert(enquiryNotes).values({ enquiryId, body, authorId: author.id, authorName: author.name });
  return true;
}

/** Removes a note and returns it, or null when it is not this outlet's. */
export async function removeEnquiryNote(noteId: string, outletId: string) {
  const db = await getDb();
  const mine = db.select({ id: enquiries.id }).from(enquiries).where(eq(enquiries.outletId, outletId));
  const [row] = await db.delete(enquiryNotes).where(and(eq(enquiryNotes.id, noteId), inArray(enquiryNotes.enquiryId, mine))).returning();
  return row ?? null;
}

/** How many enquiries came in for each interest, and how many still need a reply. */
export async function enquiryCounts(outletId: string) {
  const db = await getDb();
  return db
    .select({
      interest: enquiries.interest,
      total: sql<number>`count(*)::int`,
      waiting: sql<number>`(count(*) filter (where ${enquiries.contactedAt} is null))::int`,
    })
    .from(enquiries)
    .where(eq(enquiries.outletId, outletId))
    .groupBy(enquiries.interest)
    .orderBy(sql`count(*) desc`);
}

export async function markEnquiryContacted(id: string, outletId: string) {
  const db = await getDb();
  const [row] = await db
    .update(enquiries)
    .set({ contactedAt: new Date() })
    .where(and(eq(enquiries.id, id), eq(enquiries.outletId, outletId), isNull(enquiries.contactedAt)))
    .returning({ id: enquiries.id });
  return !!row;
}
