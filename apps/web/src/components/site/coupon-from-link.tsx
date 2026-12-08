"use client";

import { useEffect } from "react";
import { cleanCouponCode, COUPON_PARAM, rememberLinkCoupon } from "@/lib/coupon-link";
import { showToast } from "./toast";

/** Picks up ?coupon=CODE from a shared link or QR code, keeps it for checkout, and tidies the address bar. */
export function CouponFromLink() {
  useEffect(() => {
    const url = new URL(window.location.href);
    if (!url.searchParams.has(COUPON_PARAM)) return;
    const code = cleanCouponCode(url.searchParams.get(COUPON_PARAM));
    url.searchParams.delete(COUPON_PARAM);
    window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
    if (!code) return;
    rememberLinkCoupon(code);
    showToast({ title: `Coupon ${code} saved`, detail: "It's applied for you at checkout." });
  }, []);
  return null;
}
