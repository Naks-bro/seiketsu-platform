import type { Metadata } from "next";
import { can, requirePage } from "@/lib/server/auth";
import { getStore } from "@/lib/server/catalog";
import { getBotContent } from "@/lib/server/whatsapp-inbox";
import { inboxCounts, deskOutletId } from "@/lib/server/wa-desk";
import { PageHeader } from "@/components/admin/ui";
import { WaTabs } from "../wa-tabs";
import { BotEditor } from "./bot-editor";

export const metadata: Metadata = { title: "WhatsApp bot & replies" };

export default async function WhatsAppBotPage() {
  const staff = await requirePage(can.messaging);
  // Chats belong to the outlet that owns the WhatsApp number, whichever outlet this person is working in.
  const outletId = await deskOutletId(staff.outletId);
  const [bot, store, counts] = await Promise.all([getBotContent(outletId), getStore(outletId), inboxCounts(outletId)]);
  return (
    <div>
      <PageHeader
        title="WhatsApp"
        lede="What the assistant says, the answers customers can tap, and the saved replies your team uses. Changes go live as soon as you save."
      />
      <WaTabs current="bot" canManage needs={counts.needs} />
      <BotEditor initial={bot} hasMap={!!store.mapUrl} />
    </div>
  );
}
