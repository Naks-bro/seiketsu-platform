import { describe, expect, it } from "vitest";
import { couponConditions, couponLive } from "./coupons";

const base = { minSubtotalPaise: 0, maxDiscountPaise: null, startsAt: null, endsAt: null, usageLimit: null, perCustomerLimit: null, firstOrderOnly: false };
const now = new Date("2026-12-10T06:30:00Z"); // 12 noon IST

describe("coupon conditions for customers", () => {
  it("says nothing for a plain coupon", () => {
    expect(couponConditions(base, now)).toEqual([]);
  });

  it("lists first order, minimum, cap, dates in India time and limits", () => {
    const c = {
      ...base,
      firstOrderOnly: true,
      minSubtotalPaise: 30000,
      maxDiscountPaise: 10000,
      startsAt: new Date("2026-12-24T12:30:00Z"),
      endsAt: new Date("2026-12-31T18:29:00Z"),
      perCustomerLimit: 1,
      usageLimit: 50,
    };
    expect(couponConditions(c, now)).toEqual([
      "First order only",
      "Orders of ₹300+",
      "Up to ₹100 off",
      "From 24 Dec, 6:00 pm",
      "Till 31 Dec, 11:59 pm",
      "Once per customer",
      "First 50 orders only",
    ]);
    // Once it has started, the start date is no longer news.
    expect(couponConditions(c, new Date("2026-12-25T00:00:00Z"))).not.toContain("From 24 Dec, 6:00 pm");
    expect(couponConditions({ ...base, perCustomerLimit: 3 }, now)).toEqual(["3 times per customer"]);
  });

  it("is live only when on and inside its dates", () => {
    expect(couponLive({ isActive: true, startsAt: null, endsAt: null }, now)).toBe(true);
    expect(couponLive({ isActive: false, startsAt: null, endsAt: null }, now)).toBe(false);
    expect(couponLive({ isActive: true, startsAt: new Date("2026-12-11T00:00:00Z"), endsAt: null }, now)).toBe(false);
    expect(couponLive({ isActive: true, startsAt: null, endsAt: new Date("2026-12-09T00:00:00Z") }, now)).toBe(false);
  });
});
