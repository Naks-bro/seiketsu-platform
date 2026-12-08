/**
 * Coupon share links: /menu?coupon=CODE. Opening one remembers the code in this browser, and checkout applies it
 * on its own. The server still checks the code at checkout; this only saves typing.
 */
import { COUPON_CODE_RE, normalizeCode } from "@seiketsu/core/coupons";

/** A public coupon as the checkout "View offers" list shows it. */
export type PublicOffer = { code: string; title: string; text: string | null; conditions: string[] };

export const COUPON_PARAM = "coupon";
const KEY = "seiketsu.coupon";

/** The code, if it is shaped like one the admin can create. */
export const cleanCouponCode = (raw: string | null | undefined) => {
  const c = normalizeCode(raw ?? "");
  return COUPON_CODE_RE.test(c) ? c : null;
};

export const couponShareLink = (siteUrl: string, code: string) => `${siteUrl.replace(/\/$/, "")}/menu?${COUPON_PARAM}=${encodeURIComponent(code)}`;

// Browser storage can be missing or blocked (private mode); a lost code only means typing it again.
export function rememberLinkCoupon(code: string) {
  try {
    localStorage.setItem(KEY, code);
  } catch {}
}
export function linkCoupon(): string | null {
  try {
    return cleanCouponCode(localStorage.getItem(KEY));
  } catch {
    return null;
  }
}
export function forgetLinkCoupon() {
  try {
    localStorage.removeItem(KEY);
  } catch {}
}
