"use server";

import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { addons, getDb, menuItems } from "@seiketsu/db";
import { ADDON_ICONS } from "@seiketsu/core/extras";
import { isDemoOutlet } from "@/lib/server/demo-mode";
import { can, requireStaff } from "@/lib/server/auth";
import { audit } from "@/lib/server/audit";
import { saveMenuItem, setDiet } from "@/lib/server/menu-admin";

export type MenuSaveResult = { ok?: true; id?: string; error?: string; fieldErrors?: Record<string, string>; problems?: string[] };

const FIELD: Record<string, string> = {
  name: "Dish name",
  categoryId: "Category",
  description: "Description",
  diet: "Veg / egg / non-veg",
  imageUrl: "Photo",
  variants: "Sizes",
  label: "Size name",
  portionAmount: "Portion",
  portionUnit: "Portion unit",
  priceRupees: "Price",
  kcal: "Calories",
  proteinG: "Protein",
  carbsG: "Carbs",
  fatG: "Fat",
  fibreG: "Fibre",
};

/** "variants.1.proteinG" → "Size 2 · Protein". */
function fieldName(path: PropertyKey[]) {
  if (path[0] === "variants" && typeof path[1] === "number") return `Size ${path[1] + 1} · ${FIELD[String(path[2])] ?? String(path[2] ?? "")}`;
  return FIELD[String(path[0])] ?? String(path[0] ?? "Dish");
}

export async function saveMenuItemAction(payload: unknown): Promise<MenuSaveResult> {
  const staff = await requireStaff();
  if (!can.manageMenu(staff)) return { error: "You do not have permission to edit the menu." };
  if (await isDemoOutlet(staff.outletId)) return { error: "In the demo you can only mark dishes sold out. Dish details are shared with the real menu." };
  try {
    const id = await saveMenuItem(payload, staff.outletId);
    const db = await getDb();
    await audit(db, { actorId: staff.id, outletId: staff.outletId, action: "menu.save", entity: "menu_item", entityId: id });
    revalidatePath("/", "layout");
    return { ok: true, id };
  } catch (err) {
    if (err instanceof z.ZodError) {
      const fieldErrors: Record<string, string> = {};
      for (const i of err.issues) fieldErrors[i.path.join(".")] ??= i.message;
      // Name every problem: some fields (category, photo, nutrition) have no inline message on the form.
      const problems = [...new Set(err.issues.map((i) => `${fieldName(i.path)}: ${i.message}`))];
      return { error: problems.length === 1 ? `Couldn't save. ${problems[0]}` : "Couldn't save. Please fix these:", fieldErrors, problems: problems.length > 1 ? problems : undefined };
    }
    console.error("[menu] save failed", err);
    return { error: err instanceof Error ? err.message : "Could not save the dish." };
  }
}

/** Removes a dish from the menu. It stays in the database so past orders and bills still show it. */
export async function archiveMenuItemAction(itemId: string): Promise<MenuSaveResult> {
  const staff = await requireStaff();
  if (!can.manageMenu(staff)) return { error: "You do not have permission to edit the menu." };
  if (await isDemoOutlet(staff.outletId)) return { error: "In the demo you can only mark dishes sold out. Dish details are shared with the real menu." };
  if (!z.string().uuid().safeParse(itemId).success) return { error: "Dish not found." };
  const db = await getDb();
  await db.update(menuItems).set({ deletedAt: new Date() }).where(eq(menuItems.id, itemId));
  await audit(db, { actorId: staff.id, outletId: staff.outletId, action: "menu.archive", entity: "menu_item", entityId: itemId });
  revalidatePath("/", "layout");
  return { ok: true };
}

const addonInput = z.object({
  addonId: z.string().uuid(),
  name: z.string().trim().min(2, "Enter the extra's name").max(60),
  price: z.coerce.number().min(0).max(10_000),
  icon: z.enum(ADDON_ICONS).or(z.literal("")).optional(),
});

export async function saveAddonAction(_prev: { error?: string; ok?: string } | undefined, form: FormData) {
  const staff = await requireStaff();
  if (!can.manageMenu(staff)) return { error: "You do not have permission to edit the menu." };
  if (await isDemoOutlet(staff.outletId)) return { error: "In the demo you can only mark dishes sold out. Dish details are shared with the real menu." };
  const parsed = addonInput.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const db = await getDb();
  await db.update(addons).set({ name: parsed.data.name, pricePaise: Math.round(parsed.data.price * 100), ...(parsed.data.icon !== undefined ? { icon: parsed.data.icon || null } : {}) }).where(eq(addons.id, parsed.data.addonId));
  await audit(db, { actorId: staff.id, outletId: staff.outletId, action: "addon.save", entity: "addon", entityId: parsed.data.addonId, data: parsed.data });
  revalidatePath("/", "layout");
  return { ok: "Saved" };
}

const dietInput = z.object({ target: z.enum(["dish", "option", "extra"]), id: z.string().uuid(), diet: z.enum(["veg", "egg", "non_veg", ""]) });

/** One-tap veg / egg / non-veg switch on the menu page. An empty diet turns the tag off. */
export async function setDietAction(form: FormData) {
  const staff = await requireStaff();
  if (!can.manageMenu(staff)) throw new Error("You do not have permission to edit the menu.");
  if (await isDemoOutlet(staff.outletId)) return; // shared with the real menu
  const { target, id, diet } = dietInput.parse(Object.fromEntries(form));
  if (!(await setDiet(target, id, diet || null))) return;
  await audit(await getDb(), { actorId: staff.id, outletId: staff.outletId, action: "menu.diet", entity: target === "dish" ? "menu_item" : target === "option" ? "menu_item_variant" : "addon", entityId: id, data: { diet: diet || null } });
  revalidatePath("/", "layout");
}
