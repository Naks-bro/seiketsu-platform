import "server-only";
import { getDb, rateLimits } from "@seiketsu/db";
import { and, desc, eq, gt, lt, sql } from "drizzle-orm";

/**
 * Fixed-window rate limit stored in Postgres, so it holds across serverless
 * instances. Returns true when the call is allowed.
 */
export async function rateLimit(key: string, limit: number, windowSeconds: number, start?: Date): Promise<boolean> {
  const db = await getDb();
  const windowMs = windowSeconds * 1000;
  const windowStart = start ?? new Date(Math.floor(Date.now() / windowMs) * windowMs);
  const [row] = await db
    .insert(rateLimits)
    .values({ key, windowStart, count: 1 })
    .onConflictDoUpdate({
      target: [rateLimits.key, rateLimits.windowStart],
      set: { count: sql`${rateLimits.count} + 1` },
    })
    .returning({ count: rateLimits.count });
  return row.count <= limit;
}

export async function purgeOldRateLimits() {
  const db = await getDb();
  await db.delete(rateLimits).where(lt(rateLimits.windowStart, new Date(Date.now() - 40 * 24 * 3600 * 1000)));
}
/** Reserve one service reply from the app's monthly allowance before calling Meta. */
export function reserveWhatsAppServiceReply(now = new Date()) {
  const ist = new Date(now.getTime() + 330 * 60_000);
  const monthStart = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), 1) - 330 * 60_000);
  return rateLimit("wa:service-month", 950, 31 * 86_400, monthStart);
}

/** Atomically reserve a rolling cooldown, including across serverless instances. */
export async function reserveCooldown(key: string, seconds: number): Promise<number> {
  const db = await getDb();
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${key}))`);
    const now = Date.now();
    const [latest] = await tx.select({ at: rateLimits.windowStart }).from(rateLimits)
      .where(and(eq(rateLimits.key, key), gt(rateLimits.windowStart, new Date(now - seconds * 1000))))
      .orderBy(desc(rateLimits.windowStart)).limit(1);
    if (latest) return Math.ceil((latest.at.getTime() + seconds * 1000 - now) / 1000);
    await tx.insert(rateLimits).values({ key, windowStart: new Date(now), count: 1 });
    return 0;
  });
}
