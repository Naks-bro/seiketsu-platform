import type { Metadata } from "next";
import { can, requirePage } from "@/lib/server/auth";
import { env } from "@/lib/server/env";
import { inboxCounts, deskOutletId } from "@/lib/server/wa-desk";
import { templatesCached, type MetaTemplate } from "@/lib/server/wa-meta";
import { PageHeader } from "@/components/admin/ui";
import { WaTabs } from "../wa-tabs";
import { TemplateBuilder, TemplateCard } from "./template-builder";

export const metadata: Metadata = { title: "WhatsApp templates" };

export default async function WhatsAppTemplatesPage({ searchParams }: { searchParams: Promise<{ fresh?: string }> }) {
  const staff = await requirePage(can.messaging);
  // Chats belong to the outlet that owns the WhatsApp number, whichever outlet this person is working in.
  const outletId = await deskOutletId(staff.outletId);
  const sp = await searchParams;
  const counts = await inboxCounts(outletId);
  let templates: MetaTemplate[] = [];
  let error: string | null = null;
  if (!env.messaging.meta) error = "WhatsApp isn't connected on this server (WHATSAPP_ACCESS_TOKEN and WHATSAPP_PHONE_NUMBER_ID).";
  else
    try {
      templates = await templatesCached(sp.fresh === "1");
    } catch (e) {
      error = (e as Error).message;
    }

  const order: Record<string, number> = { APPROVED: 0, PENDING: 1, IN_APPEAL: 1, REJECTED: 2, PAUSED: 3, DISABLED: 4 };
  const sorted = [...templates].sort((a, b) => (order[a.status] ?? 5) - (order[b.status] ?? 5) || a.name.localeCompare(b.name));

  return (
    <div>
      <PageHeader
        title="WhatsApp"
        lede="Templates are pre-approved messages. They're the only way to message a customer first, or more than 24 hours after their last message. Meta reviews each one, usually within minutes."
      />
      <WaTabs current="templates" canManage needs={counts.needs} />

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <section>
          <div className="mb-3 flex items-center justify-between gap-2">
            <h2 className="font-display text-2xl text-berry">Your templates</h2>
            <a href="/admin/whatsapp/templates?fresh=1" className="rounded-full border border-line px-3 py-1.5 text-xs font-medium hover:bg-paper">
              ↻ Check approvals
            </a>
          </div>
          {error ? (
            <div className="rounded-2xl border border-nonveg/30 bg-nonveg/5 p-4 text-sm">
              <p className="font-semibold text-nonveg">Couldn&apos;t load templates from Meta</p>
              <p className="mt-1">{error}</p>
            </div>
          ) : sorted.length === 0 ? (
            <p className="rounded-2xl border border-dashed border-line p-6 text-center text-sm text-muted">No templates yet. Create your first one.</p>
          ) : (
            <ul className="space-y-3">
              {sorted.map((t) => (
                <li key={t.id}>
                  <TemplateCard
                    t={{
                      name: t.name,
                      status: t.status,
                      category: t.category,
                      language: t.language,
                      rejectedReason: t.rejected_reason && t.rejected_reason !== "NONE" ? t.rejected_reason : null,
                      header: t.components.find((c) => c.type === "HEADER")?.text ?? null,
                      body: t.components.find((c) => c.type === "BODY")?.text ?? "",
                      footer: t.components.find((c) => c.type === "FOOTER")?.text ?? null,
                      buttons: (t.components.find((c) => c.type === "BUTTONS") as { buttons?: { text: string }[] } | undefined)?.buttons?.map((b) => b.text) ?? [],
                      // Login-code and order-update templates are used by the website itself.
                      protected: t.category === "AUTHENTICATION" || t.name.startsWith("seiketsu_"),
                    }}
                  />
                </li>
              ))}
            </ul>
          )}
        </section>

        <section>
          <h2 className="mb-3 font-display text-2xl text-berry">New template</h2>
          <TemplateBuilder disabled={!!error} />
        </section>
      </div>
    </div>
  );
}
