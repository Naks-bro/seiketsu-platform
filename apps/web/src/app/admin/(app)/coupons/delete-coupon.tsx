"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { deleteCouponAction } from "../../coupon-actions";

/** Delete with a second tap to confirm. A coupon already used on orders is switched off and hidden instead. */
export function DeleteCoupon({ id, code, used, after = "list", className = "" }: { id: string; code: string; used: boolean; after?: "list" | "refresh"; className?: string }) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [pending, start] = useTransition();
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  const run = () =>
    start(async () => {
      const r = await deleteCouponAction(id);
      setResult(r.ok ? { ok: true, text: r.message } : { ok: false, text: r.error });
      setConfirming(false);
      if (r.ok) {
        if (after === "list") router.push("/admin/coupons");
        else router.refresh();
      }
    });

  return (
    <div className={`space-y-2 ${className}`}>
      {confirming ? (
        <div role="alertdialog" aria-label={`Delete ${code}?`} className="space-y-2 rounded-xl border border-nonveg/30 bg-nonveg/5 p-3 text-sm">
          <p>
            {used ? (
              <>
                <strong>{code}</strong> has been used on orders, so it can&apos;t be erased. It will be <strong>switched off and hidden</strong>; those orders keep their record.
              </>
            ) : (
              <>
                Delete <strong>{code}</strong> for good? Anyone holding the link or QR will be told the code isn&apos;t valid.
              </>
            )}
          </p>
          <div className="flex gap-2">
            <button type="button" onClick={run} disabled={pending} className="rounded-full bg-nonveg px-4 py-2 text-sm font-semibold text-white hover:bg-nonveg/90 disabled:opacity-60">
              {pending ? "Working…" : used ? "Switch off & hide" : "Yes, delete"}
            </button>
            <button type="button" onClick={() => setConfirming(false)} disabled={pending} className="rounded-full border border-line px-4 py-2 text-sm font-medium hover:bg-paper">
              Keep it
            </button>
          </div>
        </div>
      ) : (
        <button type="button" onClick={() => setConfirming(true)} className="rounded-full border border-nonveg/40 px-4 py-2 text-sm font-semibold text-nonveg hover:bg-nonveg/5">
          {used ? "Retire coupon" : "Delete coupon"}
        </button>
      )}
      {result && (
        <p role={result.ok ? "status" : "alert"} className={`text-sm ${result.ok ? "text-veg" : "text-nonveg"}`}>
          {result.text}
        </p>
      )}
    </div>
  );
}
