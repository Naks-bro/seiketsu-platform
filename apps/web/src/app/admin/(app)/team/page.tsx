import type { Metadata } from "next";
import Link from "next/link";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { getDb, messageLog, orders, teamMembers, teamPosts } from "@seiketsu/db";
import { ACTIVE_STATUSES, STATUS_LABEL } from "@seiketsu/core/order-status";
import { shareLink, TEAM_ROLES } from "@seiketsu/core/team";
import { can, requirePage } from "@/lib/server/auth";
import { env } from "@/lib/server/env";
import { channelReady } from "@/lib/server/messaging/providers";
import { teamPostText, whatsappOpen } from "@/lib/server/team";
import { formatDateTime, formatTimeOnly, whatsappLink } from "@/lib/format";
import { AddMembersForm, MemberCard, PostForm, TeamLive } from "./team-forms";

export const metadata: Metadata = { title: "Team room" };

export default async function TeamPage() {
  const staff = await requirePage(can.manageOrders);
  const manage = can.manageSettings(staff);
  const db = await getDb();
  const [posts, active, members, lastEmail] = await Promise.all([
    db.select().from(teamPosts).where(eq(teamPosts.outletId, staff.outletId)).orderBy(desc(teamPosts.createdAt)).limit(60),
    db
      .select({ id: orders.id, orderNumber: orders.orderNumber, status: orders.status, fulfilment: orders.fulfilment, placedAt: orders.placedAt })
      .from(orders)
      .where(and(eq(orders.outletId, staff.outletId), inArray(orders.status, [...ACTIVE_STATUSES])))
      .orderBy(asc(orders.placedAt))
      .limit(50),
    manage ? db.select().from(teamMembers).where(eq(teamMembers.outletId, staff.outletId)).orderBy(asc(teamMembers.createdAt)) : [],
    manage
      ? db.select().from(messageLog).where(and(eq(messageLog.outletId, staff.outletId), eq(messageLog.kind, "team_update"), eq(messageLog.channel, "email"))).orderBy(desc(messageLog.createdAt)).limit(1)
      : [],
  ]);
  const hi = whatsappLink(env.whatsapp.loginNumber, "Hi");
  const mail = lastEmail[0];

  return (
    <div className="space-y-6">
      <TeamLive outletId={staff.outletId} />
      <div>
        <h1 className="font-display text-3xl text-berry">Team room</h1>
        <p className="text-sm text-muted">Every order, delivery and alert as it happens. What you write here reaches the whole team.</p>
      </div>

      <section className="rounded-2xl border border-line bg-white p-5">
        <h2 className="font-display text-xl">In progress now</h2>
        {active.length === 0 ? (
          <p className="mt-2 text-sm text-muted">No open orders.</p>
        ) : (
          <ul className="mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {active.map((o) => (
              <li key={o.id} className="text-sm">
                <Link href={`/admin/orders/${o.id}`} className="font-semibold text-berry underline">{o.orderNumber}</Link>{" "}
                {STATUS_LABEL[o.status]}, {o.fulfilment}
                {o.placedAt && <span className="text-muted">, {formatTimeOnly(o.placedAt)}</span>}
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className={manage ? "grid items-start gap-6 lg:grid-cols-[1fr_340px]" : ""}>
        <section className="rounded-2xl border border-line bg-white p-5">
          <PostForm />
          {posts.length === 0 ? (
            <p className="mt-5 border-t border-line pt-4 text-sm text-muted">Nothing yet. The next order will show up here.</p>
          ) : (
            <ol className="mt-5">
              {posts.map((p) => (
                <li key={p.id} className="border-t border-line py-3 text-sm">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                    <span className="font-semibold">{p.authorName ? `${p.authorName}${p.source === "whatsapp" ? " on WhatsApp" : ""}` : p.event === "alert" ? "Alert" : "Order update"}</span>
                    <time className="text-xs text-muted" dateTime={p.createdAt.toISOString()}>{formatDateTime(p.createdAt)}</time>
                  </div>
                  <p className="mt-0.5 whitespace-pre-wrap break-words">{p.body}</p>
                  <div className="mt-1 flex flex-wrap gap-x-4 text-xs">
                    <a href={shareLink(teamPostText(p))} target="_blank" rel="noreferrer" className="py-1 text-berry underline">Share to group</a>
                    {p.orderId && <Link href={`/admin/orders/${p.orderId}`} className="py-1 text-berry underline">Open order</Link>}
                  </div>
                </li>
              ))}
            </ol>
          )}
        </section>

        {manage && (
          <section className="space-y-4 rounded-2xl border border-line bg-white p-5">
            <h2 className="font-display text-xl">People</h2>
            {!channelReady("email") && <p className="text-sm text-nonveg">Email is not connected yet: SMTP_USER and SMTP_PASS are missing in the hosting settings.</p>}
            {mail && <p className="text-xs text-muted">Last team email: {mail.status}, {formatDateTime(mail.createdAt)}{mail.error ? ` (${mail.error.slice(0, 160)})` : ""}</p>}
            <AddMembersForm />
            <div>
              {members.map((m) => (
                <MemberCard
                  key={m.id}
                  m={{ id: m.id, name: m.name, email: m.email, phone: m.phone, role: m.role, roleLabel: TEAM_ROLES.find((r) => r.key === m.role)?.label ?? "Custom", events: m.events, whatsapp: !m.phone ? null : whatsappOpen(m) ? "WhatsApp connected for today" : "WhatsApp paused: needs to send Hi" }}
                />
              ))}
            </div>
            <p className="text-xs text-muted">
              WhatsApp updates run for 24 hours after a person sends Hi to the Seiketsu number{hi && <> (<a href={hi} className="underline">open the chat</a>)</>}. Their replies are passed on to everyone.
            </p>
          </section>
        )}
      </div>
    </div>
  );
}
