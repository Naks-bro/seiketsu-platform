"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { coupons, getDb } from "@seiketsu/db";
import QRCode from "qrcode";
import { COUPON_CODE_RE, couponConditions, couponLive, describeCoupon, normalizeCode } from "@seiketsu/core/coupons";
import { can, requireStaff } from "@/lib/server/auth";
import { audit } from "@/lib/server/audit";
import { couponShareLink } from "@/lib/coupon-link";
import { env } from "@/lib/server/env";
import { couponEverUsed, couponUsers } from "@/lib/server/rewards";

export type CouponState = { error?: string; fields?: Record<string, string> } | undefined;

const optNum = (msg: string) => z.union([z.literal(""), z.coerce.number({ message: msg }).min(0, msg)]).optional();
const input = z.object({
  code: z.string().transform(normalizeCode).pipe(z.string().regex(COUPON_CODE_RE, "3–20 letters or numbers, e.g. WELCOME10")),
  description: z.string().trim().max(140).optional(),
  publicText: z.string().trim().max(120, "At most 120 characters").optional(),
  kind: z.enum(["percent", "flat"]),
  value: z.coerce.number({ message: "Enter the discount" }).positive("Enter the discount"),
  minSubtotal: optNum("Enter an amount"),
  maxDiscount: optNum("Enter an amount"),
  startsAt: z.string().optional(),
  endsAt: z.string().optional(),
  usageLimit: optNum("Enter a number"),
  perCustomerLimit: optNum("Enter a number"),
});

const rupees = (v: number | "" | undefined) => (v === "" || v === undefined ? null : Math.round(v * 100));
const count = (v: number | "" | undefined) => (v === "" || v === undefined ? null : Math.floor(v));
/** <input type="datetime-local"> gives local India time without a zone. */
const istInstant = (v: string | undefined) => (v ? new Date(`${v}:00+05:30`) : null);

export async function saveCouponAction(_prev: CouponState, form: FormData): Promise<CouponState> {
  const staff = await requireStaff();
  if (!can.manageMenu(staff)) return { error: "You do not have permission to do that." };
  const parsed = input.safeParse(Object.fromEntries([...form.entries()].map(([k, v]) => [k, String(v)])));
  if (!parsed.success) {
    const fields: Record<string, string> = {};
    for (const i of parsed.error.issues) fields[String(i.path[0])] ??= i.message;
    return { error: "Please check the highlighted fields.", fields };
  }
  const d = parsed.data;
  if (d.kind === "percent" && d.value > 100) return { error: "Please check the highlighted fields.", fields: { value: "A percentage can be at most 100" } };
  const startsAt = istInstant(d.startsAt);
  const endsAt = istInstant(d.endsAt);
  if (startsAt && endsAt && endsAt <= startsAt) return { error: "Please check the highlighted fields.", fields: { endsAt: "Must be after the start" } };
  const values = {
    code: d.code,
    description: d.description || null,
    kind: d.kind,
    value: d.kind === "percent" ? Math.round(d.value) : Math.round(d.value * 100),
    minSubtotalPaise: rupees(d.minSubtotal) ?? 0,
    maxDiscountPaise: d.kind === "percent" ? rupees(d.maxDiscount) : null,
    startsAt,
    endsAt,
    usageLimit: count(d.usageLimit),
    perCustomerLimit: count(d.perCustomerLimit),
    firstOrderOnly: form.get("firstOrderOnly") === "on",
    isActive: form.get("isActive") === "on",
    isPublic: form.get("isPublic") === "on",
    publicText: d.publicText || null,
  };
  const db = await getDb();
  const id = z.string().uuid().safeParse(form.get("id")).data;
  const [clash] = await db.select({ id: coupons.id }).from(coupons).where(and(eq(coupons.outletId, staff.outletId), eq(coupons.code, d.code)));
  if (clash && clash.id !== id) return { error: "Please check the highlighted fields.", fields: { code: "Another coupon already uses this code" } };
  const [row] = id
    ? await db.update(coupons).set(values).where(and(eq(coupons.id, id), eq(coupons.outletId, staff.outletId))).returning()
    : await db.insert(coupons).values({ ...values, outletId: staff.outletId }).returning();
  await audit(db, { actorId: staff.id, outletId: staff.outletId, action: id ? "coupon.update" : "coupon.create", entity: "coupon", entityId: row.id, data: { code: row.code, active: row.isActive } });
  revalidatePath("/admin/coupons");
  redirect("/admin/coupons");
}

async function manager() {
  const staff = await requireStaff();
  if (!can.manageMenu(staff)) throw new Error("You do not have permission to do that.");
  return staff;
}

export type DeleteResult = { ok: true; message: string; deleted: boolean } | { ok: false; error: string };

/**
 * Deletes a coupon nobody has used. A coupon on any order is switched off and hidden instead, so those orders,
 * their bills and the usage numbers keep pointing at it.
 */
export async function deleteCouponAction(couponId: string): Promise<DeleteResult> {
  try {
    const staff = await manager();
    const id = z.string().uuid().parse(couponId);
    const db = await getDb();
    const [c] = await db.select().from(coupons).where(and(eq(coupons.id, id), eq(coupons.outletId, staff.outletId)));
    if (!c) return { ok: false, error: "That coupon no longer exists." };
    const used = await couponEverUsed(id);
    if (used) await db.update(coupons).set({ isActive: false, isPublic: false }).where(eq(coupons.id, id));
    else await db.delete(coupons).where(eq(coupons.id, id));
    await audit(db, { actorId: staff.id, outletId: staff.outletId, action: used ? "coupon.retire" : "coupon.delete", entity: "coupon", entityId: id, data: { code: c.code } });
    revalidatePath("/admin/coupons");
    return used
      ? { ok: true, deleted: false, message: `${c.code} was used on orders, so it's switched off and hidden instead of deleted. Those orders keep their record.` }
      : { ok: true, deleted: true, message: `${c.code} deleted.` };
  } catch (e) {
    return { ok: false, error: e instanceof Error && e.message.startsWith("You do not") ? e.message : "Couldn't delete the coupon. Please try again." };
  }
}

export type CouponDetails = {
  code: string;
  offer: string;
  note: string | null;
  publicText: string | null;
  isPublic: boolean;
  live: boolean;
  conditions: string[];
  link: string;
  svg: string;
  /** on any order, paid or not: then it can only be retired, not deleted */
  everUsed: boolean;
  users: { orderId: string; orderNumber: string | null; name: string; phone: string; discountPaise: number; at: string; refunded: boolean }[];
};

/** Everything the coupon pop-up shows: QR, link, rules and who used it. */
export async function couponDetailsAction(couponId: string): Promise<CouponDetails | null> {
  const staff = await manager();
  const id = z.string().uuid().parse(couponId);
  const db = await getDb();
  const [c] = await db.select().from(coupons).where(and(eq(coupons.id, id), eq(coupons.outletId, staff.outletId)));
  if (!c) return null;
  const rule = { ...c, kind: c.kind as "percent" | "flat" };
  const link = couponShareLink(env.siteUrl, c.code);
  const [svg, users, everUsed] = await Promise.all([
    QRCode.toString(link, { type: "svg", margin: 1, errorCorrectionLevel: "M", color: { dark: "#2a181e", light: "#ffffff" } }),
    couponUsers(id, staff.outletId),
    couponEverUsed(id),
  ]);
  return {
    code: c.code,
    offer: describeCoupon(rule),
    note: c.description,
    publicText: c.publicText,
    isPublic: c.isPublic,
    live: couponLive(rule),
    conditions: couponConditions(rule),
    link,
    svg,
    everUsed,
    users: users.map((u) => ({ ...u, at: u.at.toISOString(), refunded: u.paymentState === "refunded" || u.paymentState === "partially_refunded" })),
  };
}
