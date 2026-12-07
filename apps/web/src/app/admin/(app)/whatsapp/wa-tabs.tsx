import Link from "next/link";

/** Inbox · Templates · Bot & replies. The last two are for owners and managers. */
export function WaTabs({ current, canManage, needs = 0 }: { current: "inbox" | "templates" | "bot"; canManage: boolean; needs?: number }) {
  const tabs = [
    { key: "inbox", href: "/admin/whatsapp", label: "Inbox", badge: needs },
    ...(canManage
      ? [
          { key: "templates", href: "/admin/whatsapp/templates", label: "Templates", badge: 0 },
          { key: "bot", href: "/admin/whatsapp/bot", label: "Bot & replies", badge: 0 },
        ]
      : []),
  ];
  return (
    <nav aria-label="WhatsApp" className="mb-5 flex w-fit max-w-full gap-1 overflow-x-auto rounded-full border border-line bg-white p-1 text-sm">
      {tabs.map((t) => (
        <Link
          key={t.key}
          href={t.href}
          aria-current={current === t.key ? "page" : undefined}
          className={`inline-flex min-h-9 shrink-0 items-center gap-2 rounded-full px-4 font-medium ${current === t.key ? "bg-berry text-cream" : "text-muted hover:bg-paper hover:text-ink"}`}
        >
          {t.label}
          {t.badge > 0 && <span className={`rounded-full px-1.5 text-[11px] font-bold ${current === t.key ? "bg-cream text-berry" : "bg-berry text-cream"}`}>{t.badge}</span>}
        </Link>
      ))}
    </nav>
  );
}

/** "+91 98765 43210" from a 10-digit mobile. */
export const prettyPhone = (p: string) => (p.length === 10 ? `+91 ${p.slice(0, 5)} ${p.slice(5)}` : p);

export const initials = (name: string | null, phone: string) =>
  (name?.trim() || "")
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? "")
    .join("") || phone.slice(-2);
