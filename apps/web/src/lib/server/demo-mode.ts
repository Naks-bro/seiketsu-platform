import "server-only";
import { eq } from "drizzle-orm";
import { getDb, outlets, type Db } from "@seiketsu/db";

type Reader = Pick<Db, "select">;
/** An outlet never changes between real and demo, so one lookup per server instance is enough. */
const known = new Map<string, boolean>();

export async function isDemoOutlet(outletId: string | null | undefined, tx?: Reader): Promise<boolean> {
  if (!outletId) return false;
  const hit = known.get(outletId);
  if (hit !== undefined) return hit;
  const db = tx ?? (await getDb());
  const [o] = await db.select({ d: outlets.isDemo }).from(outlets).where(eq(outlets.id, outletId));
  if (o) known.set(outletId, o.d);
  return o?.d ?? false;
}
