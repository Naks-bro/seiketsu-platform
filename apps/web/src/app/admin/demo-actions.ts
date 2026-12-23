"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getDb, staffRoles } from "@seiketsu/db";
import { DEMO_STEPS, type DemoStep } from "@seiketsu/core/demo";
import { audit } from "@/lib/server/audit";
import { can, requireStaff } from "@/lib/server/auth";
import { deleteDemo, DemoError, demoOutlet, playDemoStep, realOutletFor, startDemo } from "@/lib/server/demo";
import { isDemoOutlet } from "@/lib/server/demo-mode";
import { OrderError } from "@/lib/server/orders";
import { ADMIN_OUTLET_COOKIE } from "@/lib/server/outlets";

export type DemoState = { error?: string } | undefined;

async function workIn(outletId: string) {
  (await cookies()).set(ADMIN_OUTLET_COOKIE, outletId, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 60 * 60 * 24 * 365 });
}

async function owner() {
  const staff = await requireStaff();
  if (!can.manageStaff(staff)) throw new DemoError("Only the owner can use the demo.");
  return staff;
}

const message = (e: unknown) => {
  if (e instanceof DemoError || e instanceof OrderError) return e.message;
  console.error("[demo]", e);
  return "Something went wrong. Please try again.";
};

/** Fills a fresh demo, or refills the current one, and switches this person into it. */
export async function startDemoAction(): Promise<DemoState> {
  try {
    const staff = await owner();
    const from = (await isDemoOutlet(staff.outletId)) ? await realOutletFor(staff.id) : staff.outletId;
    if (!from) throw new DemoError("You need a real outlet to copy the menu from.");
    const id = await startDemo(from, staff.id);
    await audit(await getDb(), { actorId: staff.id, outletId: from, action: "demo.start", entity: "outlet", entityId: id });
    await workIn(id);
  } catch (e) {
    return { error: message(e) };
  }
  redirect("/admin/demo");
}

export async function openDemoAction(): Promise<DemoState> {
  try {
    const staff = await owner();
    const demo = await demoOutlet();
    if (!demo) throw new DemoError("There is no demo right now. Start one first.");
    await (await getDb()).insert(staffRoles).values({ staffUserId: staff.id, outletId: demo.id, role: "owner" }).onConflictDoNothing();
    await workIn(demo.id);
  } catch (e) {
    return { error: message(e) };
  }
  redirect("/admin/demo");
}

export async function leaveDemoAction() {
  const staff = await requireStaff();
  const real = await realOutletFor(staff.id);
  if (real) await workIn(real);
  redirect("/admin");
}

export async function clearDemoAction(): Promise<DemoState> {
  try {
    const staff = await owner();
    const real = await realOutletFor(staff.id);
    if (!real) throw new DemoError("You need a real outlet to go back to.");
    await deleteDemo();
    await audit(await getDb(), { actorId: staff.id, outletId: real, action: "demo.clear", entity: "outlet", entityId: real });
    await workIn(real);
  } catch (e) {
    return { error: message(e) };
  }
  redirect("/admin/demo");
}

export async function playDemoStepAction(step: DemoStep, run: string): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const staff = await owner();
    await playDemoStep(z.enum(DEMO_STEPS.map((s) => s.key) as [DemoStep, ...DemoStep[]]).parse(step), z.uuid().parse(run), staff);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: message(e) };
  }
}
