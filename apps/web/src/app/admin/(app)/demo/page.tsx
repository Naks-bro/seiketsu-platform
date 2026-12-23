import type { Metadata } from "next";
import { can, requirePage } from "@/lib/server/auth";
import { demoOutlet } from "@/lib/server/demo";
import { PageHeader, panel } from "@/components/admin/ui";
import { formatDateTime } from "@/lib/format";
import { ClearDemo, OpenDemo, Simulation, StartDemo } from "./demo-forms";

export const metadata: Metadata = { title: "Demo" };
export const maxDuration = 60;

const SCREENS = [["/admin/orders", "Orders"], ["/kitchen", "Kitchen"], ["/pos", "Counter"], ["/admin/team", "Team room"], ["/admin/whatsapp", "WhatsApp"], ["/admin/reports", "Reports"], ["/admin/inventory", "Inventory"], ["/admin/invoices", "Invoices"]] as const;

export default async function DemoPage() {
  const staff = await requirePage(can.manageStaff);
  const demo = await demoOutlet();
  const inside = demo?.id === staff.outletId;

  return (
    <div className="space-y-6">
      <PageHeader title="Demo" lede="Fills every admin screen with sample data, so you can show or try the whole system. It is kept apart from the real café: your orders, reports, stock and bill numbers do not change." />

      {!inside && (
        <section className={`${panel} space-y-4`}>
          {demo ? (
            <>
              <p className="text-sm">A demo is ready, filled on {formatDateTime(demo.createdAt)}.</p>
              <div className="flex flex-wrap items-start gap-3"><OpenDemo /><StartDemo label="Start again with fresh data" plain /><ClearDemo /></div>
            </>
          ) : (
            <>
              <p className="max-w-2xl text-sm text-muted">You get a month of orders, eight orders in progress, customers, stock, subscriptions, chats, tickets and a sample team. Your real menu and prices are used.</p>
              <StartDemo label="Fill demo data" />
            </>
          )}
        </section>
      )}

      {inside && (
        <>
          <section className={panel}>
            <h2 className="font-display text-xl">Look around</h2>
            <p className="mt-1 text-sm text-muted">Each opens in a new tab and updates live while the simulation runs.</p>
            <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-sm">
              {SCREENS.map(([href, label]) => <li key={href}><a href={href} target="_blank" className="font-medium text-berry underline">{label}</a></li>)}
            </ul>
          </section>
          <Simulation />
          <section className={`${panel} space-y-3`}>
            <h2 className="font-display text-xl">Test with real people</h2>
            <p className="max-w-2xl text-sm text-muted">Add someone in the demo’s Team room with a role, then run the simulation. They really receive that role’s updates, marked [DEMO]. Email arrives straight away; WhatsApp starts after they send Hi to the Seiketsu number. The sample team members never get anything.</p>
          </section>
          <section className={`${panel} space-y-3`}>
            <h2 className="font-display text-xl">Finish</h2>
            <p className="max-w-2xl text-sm text-muted">Clearing deletes all the sample data, including anyone you added to the demo team. Real data is not touched.</p>
            <div className="flex flex-wrap items-start gap-3"><ClearDemo /><StartDemo label="Start again with fresh data" plain /></div>
          </section>
        </>
      )}
    </div>
  );
}
