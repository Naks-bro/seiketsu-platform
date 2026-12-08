"use client";

import Link from "next/link";
import { useRef, useState, useTransition } from "react";
import { formatINR } from "@/lib/format";
import { couponDetailsAction, type CouponDetails } from "../../coupon-actions";
import { DeleteCoupon } from "./delete-coupon";

const when = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

/** "Details" on a coupon row: a pop-up with its QR, link, descriptions, conditions and the customers who used it. */
export function CouponDetailsButton({ id, code }: { id: string; code: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [data, setData] = useState<CouponDetails | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [pending, start] = useTransition();

  const open = () => {
    dialog.current?.showModal();
    setError(null);
    start(async () => {
      try {
        const d = await couponDetailsAction(id);
        if (d) setData(d);
        else setError("This coupon no longer exists.");
      } catch {
        setError("Couldn't load this coupon. Please try again.");
      }
    });
  };
  const close = () => dialog.current?.close();

  return (
    <>
      <button type="button" onClick={open} className="whitespace-nowrap rounded-full border border-line px-3 py-1 text-xs font-semibold text-berry hover:bg-paper" aria-label={`Details for ${code}: QR code, conditions and who used it`}>
        Details · QR
      </button>
      <dialog
        ref={dialog}
        aria-labelledby={`cd-${id}`}
        onClick={(e) => e.target === dialog.current && close()}
        className="m-auto w-[min(44rem,calc(100vw-1.5rem))] rounded-2xl bg-white p-0 text-left text-ink shadow-2xl backdrop:bg-ink/50 open:animate-sheet-up"
      >
        <div className="max-h-[85dvh] overflow-y-auto p-5 sm:p-6">
          <div className="mb-4 flex items-start justify-between gap-3">
            <div>
              <h2 id={`cd-${id}`} className="font-mono text-2xl font-bold tracking-wider text-berry">{code}</h2>
              {data && <p className="text-sm">{data.offer}</p>}
            </div>
            <button type="button" onClick={close} className="rounded-full border border-line px-3 py-1.5 text-sm hover:bg-paper">
              Close
            </button>
          </div>

          {error && <p role="alert" className="rounded-lg bg-nonveg/10 p-3 text-sm text-nonveg">{error}</p>}
          {!data && !error && <p className="py-10 text-center text-sm text-muted">{pending ? "Loading…" : ""}</p>}

          {data && (
            <div className="space-y-5">
              <div className="flex flex-wrap gap-1.5 text-xs font-semibold">
                <span className={`rounded-full px-2.5 py-1 ${data.live ? "bg-veg/15 text-veg" : "bg-paper text-muted"}`}>{data.live ? "Live" : "Not live"}</span>
                <span className={`rounded-full px-2.5 py-1 ${data.isPublic ? "bg-berry/10 text-berry" : "bg-paper text-muted"}`}>{data.isPublic ? "Public offer" : "Private: share the code or link"}</span>
              </div>

              <div className="grid gap-5 sm:grid-cols-[160px_minmax(0,1fr)]">
                <div className="mx-auto w-[160px] rounded-xl border border-line p-2">
                  <div className="aspect-square [&>svg]:h-full [&>svg]:w-full" dangerouslySetInnerHTML={{ __html: data.svg }} />
                </div>
                <div className="min-w-0 space-y-3 text-sm">
                  {data.publicText && (
                    <p>
                      <span className="block text-xs font-semibold text-muted">Customers read</span>
                      {data.publicText}
                    </p>
                  )}
                  {data.note && (
                    <p>
                      <span className="block text-xs font-semibold text-muted">Team note</span>
                      {data.note}
                    </p>
                  )}
                  <div>
                    <span className="block text-xs font-semibold text-muted">Conditions</span>
                    {data.conditions.length ? (
                      <ul className="mt-1 flex flex-wrap gap-1.5">
                        {data.conditions.map((c) => (
                          <li key={c} className="rounded-full border border-line bg-cream px-2.5 py-0.5 text-xs">{c}</li>
                        ))}
                      </ul>
                    ) : (
                      <p>Anyone, any time, no minimum.</p>
                    )}
                  </div>
                  <div className="flex gap-2">
                    <input readOnly value={data.link} aria-label="Share link" onFocus={(e) => e.currentTarget.select()} className="min-w-0 flex-1 rounded-lg border border-line bg-paper px-2.5 py-1.5 font-mono text-xs" />
                    <button
                      type="button"
                      onClick={() =>
                        navigator.clipboard.writeText(data.link).then(
                          () => {
                            setCopied(true);
                            setTimeout(() => setCopied(false), 1600);
                          },
                          () => {},
                        )
                      }
                      className="rounded-full border border-line px-3 text-xs font-semibold hover:bg-paper"
                      aria-live="polite"
                    >
                      {copied ? "Copied ✓" : "Copy"}
                    </button>
                  </div>
                </div>
              </div>

              <section aria-labelledby={`cu-${id}`}>
                <h3 id={`cu-${id}`} className="mb-2 text-sm font-semibold">
                  Used on {data.users.length} {data.users.length === 1 ? "order" : "orders"}
                  {data.users.length > 0 && <span className="font-normal text-muted"> · {formatINR(data.users.reduce((a, u) => a + u.discountPaise, 0))} given</span>}
                </h3>
                {data.users.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-line p-4 text-center text-sm text-muted">No paid orders have used this coupon yet.</p>
                ) : (
                  <div className="overflow-x-auto rounded-xl border border-line">
                    <table className="w-full min-w-[480px] text-left text-sm">
                      <thead className="bg-paper text-xs text-muted">
                        <tr>
                          <th scope="col" className="px-3 py-2">Customer</th>
                          <th scope="col" className="px-3 py-2">Order</th>
                          <th scope="col" className="px-3 py-2">Saved</th>
                          <th scope="col" className="px-3 py-2">When</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-line">
                        {data.users.map((u) => (
                          <tr key={u.orderId}>
                            <td className="px-3 py-2">
                              {u.name}
                              <span className="block text-xs text-muted tabular">{u.phone}</span>
                            </td>
                            <td className="px-3 py-2">
                              <Link href={`/admin/orders/${u.orderId}`} className="font-medium text-berry hover:underline">{u.orderNumber ?? "Order"}</Link>
                              {u.refunded && <span className="block text-xs text-muted">Refunded</span>}
                            </td>
                            <td className="px-3 py-2 tabular">{formatINR(u.discountPaise)}</td>
                            <td className="whitespace-nowrap px-3 py-2 text-muted">{when.format(new Date(u.at))}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>

              <div className="flex flex-wrap items-start justify-between gap-3 border-t border-line pt-4">
                <div className="flex flex-wrap gap-2">
                  <Link href={`/admin/coupons/${id}`} className="rounded-full bg-berry px-4 py-2 text-sm font-semibold text-cream hover:bg-berry-deep">Edit</Link>
                  <Link href={`/admin/coupons/${id}#share`} className="rounded-full border border-line px-4 py-2 text-sm font-medium hover:bg-paper">Share & QR card</Link>
                </div>
                <DeleteCoupon id={id} code={code} used={data.everUsed} after="refresh" />
              </div>
            </div>
          )}
        </div>
      </dialog>
    </>
  );
}
