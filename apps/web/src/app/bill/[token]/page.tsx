import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { loadOrder } from "@/lib/server/order-view";
import { orderIssuer } from "@/lib/server/order-view";
import { getStore } from "@/lib/server/catalog";
import { env } from "@/lib/server/env";
import { businessLabel, LEGAL } from "@/lib/legal";
import { rupeesInWords } from "@/lib/amount-words";
import { formatBillDate, formatINR } from "@/lib/format";
import { DietMark } from "@/components/diet-mark";
import { PrintButton } from "./print-button";

export const metadata: Metadata = { title: "Bill", robots: { index: false } };

/**
 * Printable bill. It is a "Tax invoice" only when GST was switched on with a
 * GSTIN at the time of the order (snapshot); otherwise a plain bill of sale.
 */
export default async function BillPage({ params }: { params: Promise<{ token: string }> }) {
  await connection();
  const { token } = await params;
  const demo = process.env.NODE_ENV === "development" && (token === "sample" || token === "sample-gst");
  const demoGst = demo && token === "sample-gst";
  const date = new Date("2026-12-11T12:30:00+05:30");
  const view = demo ? {
    order: {
      invoiceNumber: demoGst ? "DEMO-GST-001" : "DEMO-001", publicToken: token, orderNumber: "SK-DEMO",
      customerName: "Sample Customer", customerPhone: "00000 00000",
      fulfilment: "pickup", address: null, placedAt: date, createdAt: date,
      paymentState: "paid", subtotalPaise: 63800, discountPaise: 5000,
      deliveryFeePaise: 0, taxPaise: demoGst ? 2940 : 0, totalPaise: demoGst ? 61740 : 58800,
      taxSnapshot: { enabled: demoGst, gstin: demoGst ? "27XXXXX0000X0ZX (sample)" : null, rateBps: demoGst ? 500 : 0, inclusive: false },
    },
    items: [
      { id: "1", itemName: "Grilled Chicken Bowl", diet: "non_veg" as const, variantLabel: null, addons: [], quantity: 1, unitPricePaise: 39900, lineTotalPaise: 39900 },
      { id: "2", itemName: "Fresh Lime Cooler", diet: "veg" as const, variantLabel: "Regular", addons: [], quantity: 2, unitPricePaise: 11950, lineTotalPaise: 23900 },
    ],
    payments: [{ status: "captured", method: "UPI", razorpayPaymentId: "DEMO-PAYMENT" }],
  } : await loadOrder({ token });
  if (!view || !view.order.invoiceNumber) notFound();
  const { order, items, payments } = view;
  const store = demo ? {
    name: "Seiketsu",
    addressLines: ["Bungalow 95, JP Rd, Aram Nagar Part 2", "Versova, Mumbai 400061"],
    phone: null,
    instagram: "sei_ketsu",
  } : "outletId" in order ? orderIssuer(order, await getStore(order.outletId)) : notFound();
  const tax = order.taxSnapshot;
  const isTaxInvoice = tax.enabled && !!tax.gstin;
  const paid = payments.find((p) => p.status === "captured" || p.status === "refunded");
  const halfRate = tax.rateBps / 200;
  const site = env.siteUrl.replace(/^https?:\/\//, "");
  const paidLabel = order.paymentState === "refunded" ? "Refunded" : order.paymentState === "partially_refunded" ? "Partly refunded" : paid ? "Paid" : null;

  return (
    <div className="mx-auto max-w-3xl px-4 py-8 text-sm sm:px-6 print:max-w-none print:p-0">
      <div className="no-print mb-6 flex items-center justify-between">
        {demo ? <span className="text-muted">Sample only · <Link className="text-berry underline" href={demoGst ? "/bill/sample" : "/bill/sample-gst"}>{demoGst ? "View without GST" : "View with GST"}</Link></span> : <Link href={`/order/${order.publicToken}`} className="text-berry hover:underline">Back to order</Link>}
        <PrintButton />
      </div>

      <article className="relative rounded-t-2xl border border-line border-b-0 bg-white shadow-[var(--shadow-card)] print:rounded-none print:border-0 print:shadow-none" style={{ printColorAdjust: "exact", WebkitPrintColorAdjust: "exact" }}>
        <header className="flex flex-wrap items-center justify-between gap-4 rounded-t-2xl bg-berry px-6 py-7 text-cream sm:px-8">
          <Image src="/brand/wordmark-cream.png" alt="Seiketsu" width={126} height={20} className="h-7 w-auto" priority />
          <div className="text-right">
            <p className="font-display text-2xl tracking-wide">{isTaxInvoice ? "Tax invoice" : "Bill of sale"}</p>
            <p className="tabular text-cream/90">{order.invoiceNumber}</p>
          </div>
        </header>

        <div aria-hidden="true" className="relative mx-3 border-t-2 border-dashed border-line">
          <span className="absolute -left-6 -top-3 size-6 rounded-full bg-paper print:bg-white" />
          <span className="absolute -right-6 -top-3 size-6 rounded-full bg-paper print:bg-white" />
        </div>

        <div className="grid gap-6 px-6 py-6 sm:grid-cols-2 sm:px-8">
          <section>
            <p className="text-xs font-semibold text-muted">From</p>
            <p className="mt-1 font-semibold text-ink">{businessLabel(store.name)}</p>
            {store.addressLines.map((l) => <p key={l} className="text-ink/80">{l}</p>)}
            {store.phone && <p className="text-ink/80">Phone {store.phone}</p>}
            {isTaxInvoice && <p className="mt-1 font-medium">GSTIN {tax.gstin}</p>}
            <p className="text-ink/80">{LEGAL.fssaiLabel} {LEGAL.fssai}</p>
          </section>
          <section className="sm:text-right">
            <p className="text-xs font-semibold text-muted">Billed to</p>
            <p className="mt-1 font-semibold text-ink">{order.customerName}</p>
            <p className="text-ink/80">+91 {order.customerPhone}</p>
            {order.fulfilment === "delivery" && order.address && <p className="text-ink/80">{order.address.line1}, {order.address.pincode}</p>}
          </section>
        </div>

        <dl className="mx-6 grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-line bg-line sm:mx-8 sm:grid-cols-4">
          {[
            ["Date", formatBillDate(order.placedAt ?? order.createdAt)],
            ["Order", order.orderNumber],
            ["Type", order.fulfilment === "delivery" ? "Delivery" : order.fulfilment === "pickup" ? "Pickup" : "Dine in"],
            ["Payment", paidLabel ?? "Pending"],
          ].map(([k, v]) => (
            <div key={k} className="bg-paper px-3 py-2.5">
              <dt className="text-xs text-muted">{k}</dt>
              <dd className="tabular font-medium text-ink">{v}</dd>
            </div>
          ))}
        </dl>

        <div className="px-6 pt-6 sm:px-8">
          <table className="w-full text-xs sm:text-sm">
            <thead>
              <tr className="border-b-2 border-ink text-left text-xs text-muted">
                <th className="w-8 py-2 font-medium">#</th>
                <th className="py-2 font-medium">Item</th>
                <th className="w-12 py-2 pl-3 text-right font-medium">Qty</th>
                <th className="w-24 py-2 pl-3 text-right font-medium">Rate</th>
                <th className="w-24 py-2 pl-3 text-right font-medium">Amount</th>
              </tr>
            </thead>
            <tbody className="tabular">
              {items.map((i, n) => (
                <tr key={i.id} className="border-b border-line align-top">
                  <td className="py-2.5 text-muted">{n + 1}</td>
                  <td className="py-2.5 pr-2">
                    <span className="mr-1.5 inline-flex align-[-1px]"><DietMark diet={i.diet} size={12} /></span><span className="font-medium text-ink">{i.itemName}</span>
                    {i.variantLabel && <span className="text-muted">, {i.variantLabel}</span>}
                    {i.addons.map((a) => (
                      <span key={a.id} className="block text-xs text-muted">+ {a.name} ({formatINR(a.pricePaise)})</span>
                    ))}
                  </td>
                  <td className="py-2.5 pl-3 text-right">{i.quantity}</td>
                  <td className="py-2.5 pl-3 text-right">{formatINR(i.unitPricePaise + i.addons.reduce((s, a) => s + a.pricePaise, 0))}</td>
                  <td className="py-2.5 pl-3 text-right font-medium">{formatINR(i.lineTotalPaise)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="grid gap-6 px-6 py-6 sm:grid-cols-[1fr_minmax(0,18rem)] sm:px-8">
          <div className="self-end">
            {paidLabel === "Paid" && (
              <span className="mb-4 inline-block -rotate-6 rounded-sm border-2 border-double border-berry/70 px-3 py-1 text-xs font-bold uppercase tracking-[0.22em] text-berry">
                Paid
              </span>
            )}
            <p className="text-xs text-muted">Amount in words</p>
            <p className="font-medium text-ink">{rupeesInWords(order.totalPaise)}</p>
          </div>
          <dl className="tabular space-y-1.5 rounded-xl bg-paper p-4">
            <div className="flex justify-between"><dt>Subtotal</dt><dd>{formatINR(order.subtotalPaise)}</dd></div>
            {order.discountPaise > 0 && <div className="flex justify-between"><dt>Discount</dt><dd>−{formatINR(order.discountPaise)}</dd></div>}
            {order.deliveryFeePaise > 0 && <div className="flex justify-between"><dt>Delivery</dt><dd>{formatINR(order.deliveryFeePaise)}</dd></div>}
            {isTaxInvoice && order.taxPaise > 0 && (
              <>
                <div className="flex justify-between text-ink/80"><dt>CGST {halfRate}%{tax.inclusive ? " (incl.)" : ""}</dt><dd>{formatINR(Math.floor(order.taxPaise / 2))}</dd></div>
                <div className="flex justify-between text-ink/80"><dt>SGST {halfRate}%{tax.inclusive ? " (incl.)" : ""}</dt><dd>{formatINR(Math.ceil(order.taxPaise / 2))}</dd></div>
              </>
            )}
            <div className="flex justify-between mt-2 rounded-lg bg-berry px-3 py-2 text-lg font-semibold text-cream"><dt>Grand total</dt><dd>{formatINR(order.totalPaise)}</dd></div>
          </dl>
        </div>

        <footer className="border-t border-line bg-paper px-6 py-4 text-xs text-ink/80 sm:px-8">
          {paid && (
            <p>
              Paid online{paid.method ? ` by ${paid.method}` : ""}, reference <span className="tabular">{paid.razorpayPaymentId}</span>
            </p>
          )}
          {!isTaxInvoice && <p className="mt-1">This is a bill of sale, not a GST tax invoice.</p>}
          <p className="mt-1 flex flex-wrap justify-between gap-2">
            <span>Thank you for eating clean with us.</span>
            <span>{site}{store.instagram ? `  ·  @${store.instagram}` : ""}</span>
          </p>
        </footer>
        <div aria-hidden="true" className="absolute inset-x-0 top-full h-2 bg-paper" style={{
          clipPath: "polygon(0 0, 100% 0, 100% 100%, 97.5% 0, 95% 100%, 92.5% 0, 90% 100%, 87.5% 0, 85% 100%, 82.5% 0, 80% 100%, 77.5% 0, 75% 100%, 72.5% 0, 70% 100%, 67.5% 0, 65% 100%, 62.5% 0, 60% 100%, 57.5% 0, 55% 100%, 52.5% 0, 50% 100%, 47.5% 0, 45% 100%, 42.5% 0, 40% 100%, 37.5% 0, 35% 100%, 32.5% 0, 30% 100%, 27.5% 0, 25% 100%, 22.5% 0, 20% 100%, 17.5% 0, 15% 100%, 12.5% 0, 10% 100%, 7.5% 0, 5% 100%, 2.5% 0, 0 100%)",
        }} />
      </article>
    </div>
  );
}
