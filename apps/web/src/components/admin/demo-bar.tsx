import { leaveDemoAction } from "@/app/admin/demo-actions";
import { isDemoOutlet } from "@/lib/server/demo-mode";

/** Shown on every staff screen while in the demo, so nobody mistakes sample orders for real ones. */
export async function DemoBar({ outletId }: { outletId: string }) {
  if (!(await isDemoOutlet(outletId))) return null;
  return (
    <div role="status" className="no-print flex flex-wrap items-center justify-between gap-x-4 gap-y-1 bg-ink px-4 py-2 text-sm text-cream">
      <span>Demo: everything here is sample data. Customers get no messages.</span>
      <form action={leaveDemoAction}>
        <button type="submit" className="font-semibold underline">Back to the real café</button>
      </form>
    </div>
  );
}
