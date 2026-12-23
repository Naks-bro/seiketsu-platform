"use server";

import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb, storeSettings } from "@seiketsu/db";
import { withBotDefaults, WA_LIMITS, type WaBotContent } from "@seiketsu/core/wa-bot";
import { templateComponents, templateProblems, type TemplateDraft } from "@seiketsu/core/wa-template";
import { can, requireStaff } from "@/lib/server/auth";
import { audit } from "@/lib/server/audit";
import { isDemoOutlet } from "@/lib/server/demo-mode";
import { DeskError, deskOutletId, markRead, setConversationStatus, staffReply, staffTemplate } from "@/lib/server/wa-desk";
import { createTemplate, deleteTemplate, MetaError } from "@/lib/server/wa-meta";

export type DeskResult = { ok: true; message?: string } | { ok: false; error: string; problems?: Record<string, string> };

const fail = (e: unknown): DeskResult => {
  if (e instanceof DeskError || e instanceof MetaError) return { ok: false, error: e.message };
  if (e instanceof z.ZodError) return { ok: false, error: e.issues[0]?.message ?? "Check the form." };
  console.error("[whatsapp desk]", e);
  return { ok: false, error: "Something went wrong. Please try again." };
};

async function agent() {
  const staff = await requireStaff();
  if (!can.whatsapp(staff)) throw new DeskError("You do not have permission to answer WhatsApp messages.");
  return staff;
}

async function owner() {
  const staff = await requireStaff();
  if (!can.messaging(staff)) throw new DeskError("Only owners and managers can change WhatsApp templates and replies.");
  return staff;
}

const id = z.string().uuid();

export async function replyAction(conversationId: string, text: string): Promise<DeskResult> {
  try {
    const staff = await agent();
    await staffReply(id.parse(conversationId), (await deskOutletId(staff.outletId)), staff.id, String(text));
    revalidatePath("/admin/whatsapp");
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

export async function sendTemplateAction(conversationId: string, templateName: string, values: string[]): Promise<DeskResult> {
  try {
    const staff = await agent();
    await staffTemplate({
      conversationId: id.parse(conversationId),
      outletId: (await deskOutletId(staff.outletId)),
      staffId: staff.id,
      templateName: z.string().regex(/^[a-z0-9_]{1,512}$/).parse(templateName),
      bodyValues: z.array(z.string().max(300)).max(20).parse(values),
    });
    revalidatePath("/admin/whatsapp");
    return { ok: true, message: "Template sent." };
  } catch (e) {
    return fail(e);
  }
}

export async function setStatusAction(conversationId: string, status: "bot" | "open" | "resolved"): Promise<DeskResult> {
  try {
    const staff = await agent();
    await setConversationStatus(id.parse(conversationId), (await deskOutletId(staff.outletId)), z.enum(["bot", "open", "resolved"]).parse(status));
    revalidatePath("/admin/whatsapp");
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

export async function markReadAction(conversationId: string): Promise<void> {
  const staff = await agent().catch(() => null);
  if (!staff || !id.safeParse(conversationId).success) return;
  await markRead(conversationId, (await deskOutletId(staff.outletId)));
}

// ── Bot & replies ──────────────────────────────────────────────────

export async function saveBotAction(input: WaBotContent): Promise<DeskResult> {
  try {
    const staff = await owner();
    const raw = z
      .object({
        greeting: z.string().max(WA_LIMITS.greeting, `Greeting: at most ${WA_LIMITS.greeting} characters`),
        handoff: z.string().max(WA_LIMITS.handoff, `Hand-over message: at most ${WA_LIMITS.handoff} characters`),
        faqs: z
          .array(z.object({ title: z.string().max(WA_LIMITS.title, `FAQ titles: at most ${WA_LIMITS.title} characters`), body: z.string().max(WA_LIMITS.body) }))
          .max(WA_LIMITS.faqs, `Up to ${WA_LIMITS.faqs} FAQs`),
        quickReplies: z.array(z.object({ title: z.string().max(40, "Quick reply names: at most 40 characters"), body: z.string().max(WA_LIMITS.body) })).max(WA_LIMITS.quickReplies),
      })
      .parse(input);
    const content = withBotDefaults(raw);
    const db = await getDb();
    await db.update(storeSettings).set({ whatsappBot: content }).where(eq(storeSettings.outletId, (await deskOutletId(staff.outletId))));
    await audit(db, { actorId: staff.id, outletId: (await deskOutletId(staff.outletId)), action: "whatsapp.bot", entity: "store_settings", entityId: (await deskOutletId(staff.outletId)) });
    revalidatePath("/admin/whatsapp", "layout");
    return { ok: true, message: "Saved. New chats get this straight away." };
  } catch (e) {
    return fail(e);
  }
}

// ── Templates ──────────────────────────────────────────────────────

export async function createTemplateAction(d: TemplateDraft): Promise<DeskResult> {
  try {
    const staff = await owner();
    if (await isDemoOutlet(staff.outletId)) throw new DeskError("Leave the demo to change real WhatsApp templates.");
    const problems = templateProblems(d);
    if (Object.keys(problems).length) return { ok: false, error: "Fix the highlighted fields.", problems };
    const r = await createTemplate({ name: d.name, category: d.category, language: d.language || "en", components: templateComponents(d) });
    const db = await getDb();
    await audit(db, { actorId: staff.id, outletId: (await deskOutletId(staff.outletId)), action: "whatsapp.template.create", entity: "whatsapp_template", entityId: d.name, data: { category: r.category } });
    revalidatePath("/admin/whatsapp/templates");
    return { ok: true, message: r.status === "APPROVED" ? "Approved by Meta. You can send it now." : "Sent to Meta for review. Approval usually takes a few minutes." };
  } catch (e) {
    return fail(e);
  }
}

export async function deleteTemplateAction(name: string): Promise<DeskResult> {
  try {
    const staff = await owner();
    if (await isDemoOutlet(staff.outletId)) throw new DeskError("Leave the demo to change real WhatsApp templates.");
    await deleteTemplate(z.string().regex(/^[a-z0-9_]{1,512}$/).parse(name));
    const db = await getDb();
    await audit(db, { actorId: staff.id, outletId: (await deskOutletId(staff.outletId)), action: "whatsapp.template.delete", entity: "whatsapp_template", entityId: name });
    revalidatePath("/admin/whatsapp/templates");
    return { ok: true, message: "Template deleted." };
  } catch (e) {
    return fail(e);
  }
}
