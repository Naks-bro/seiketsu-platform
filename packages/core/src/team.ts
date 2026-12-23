/**
 * The team room: which updates staff get, how they read, and what a member's WhatsApp reply means.
 * Pure functions so they can be unit-tested.
 */
import { DIET_LABEL } from "./diet-filter.ts";
import type { Diet } from "./menu-parse.ts";
import type { OrderStatus } from "./order-status.ts";
import { findLoginCode } from "./whatsapp-login.ts";

export type TeamEvent = "new_order" | "kitchen" | "ready" | "out_for_delivery" | "delivered" | "cancelled" | "alert" | "chat";

export const TEAM_EVENTS: { key: TeamEvent; label: string }[] = [
  { key: "new_order", label: "New orders and counter sales" },
  { key: "kitchen", label: "Kitchen progress (accepted, preparing)" },
  { key: "ready", label: "Ready for pickup or the rider" },
  { key: "out_for_delivery", label: "Out for delivery" },
  { key: "delivered", label: "Delivered or picked up" },
  { key: "cancelled", label: "Cancelled, rejected or refunded" },
  { key: "alert", label: "Alerts (low stock, failed messages)" },
  { key: "chat", label: "Messages from the team" },
];

export type TeamRole = "manager" | "counter" | "kitchen" | "rider" | "client_services" | "custom";

/** What each role is told by default. Managers skip kitchen progress: two extra messages per order is a lot. */
export const TEAM_ROLES: { key: TeamRole; label: string; events: TeamEvent[] }[] = [
  { key: "manager", label: "Owner or manager", events: ["new_order", "out_for_delivery", "delivered", "cancelled", "alert", "chat"] },
  { key: "counter", label: "Counter", events: ["new_order", "ready", "cancelled", "alert", "chat"] },
  { key: "kitchen", label: "Kitchen", events: ["new_order", "cancelled", "alert", "chat"] },
  { key: "rider", label: "Rider", events: ["ready", "out_for_delivery", "delivered", "chat"] },
  { key: "client_services", label: "Client services", events: ["out_for_delivery", "delivered", "cancelled", "chat"] },
  { key: "custom", label: "Custom", events: ["chat"] },
];
export const TEAM_ROLE_KEYS = TEAM_ROLES.map((r) => r.key) as [TeamRole, ...TeamRole[]];
export const roleEvents = (role: TeamRole) => TEAM_ROLES.find((r) => r.key === role)!.events;

/** Opens WhatsApp with the text written, to pick any chat or group. Works with groups made in the phone app. */
export const shareLink = (text: string) => `https://wa.me/?text=${encodeURIComponent(text)}`;

export type TeamOrderChange = OrderStatus | "refunded";

/** The team event an order change belongs to, or null when it is not worth telling anyone. */
export function teamEventFor(change: TeamOrderChange): TeamEvent | null {
  switch (change) {
    case "placed":
      return "new_order";
    case "accepted":
    case "preparing":
      return "kitchen";
    case "ready":
      return "ready";
    case "out_for_delivery":
      return "out_for_delivery";
    case "completed":
      return "delivered";
    case "rejected":
    case "cancelled":
    case "refunded":
      return "cancelled";
    default:
      return null;
  }
}

export type TeamOrder = {
  orderNumber: string;
  customerName: string;
  fulfilment: "pickup" | "delivery";
  source: string;
  tableLabel?: string | null;
  total: string;
  reason?: string | null;
  items: { name: string; quantity: number; diet?: Diet | null }[];
};

/** One update as plain text; the first line works as an email subject. No phone number or address: this leaves the app. */
export function teamOrderText(change: TeamOrderChange, o: TeamOrder): string {
  const first = o.customerName.trim().split(/\s+/)[0] || "Customer";
  const kind = o.source === "pos" ? "counter sale" : `${o.fulfilment} order`;
  const reason = o.reason ? `: ${o.reason}` : "";
  switch (change) {
    case "placed": {
      const shown = o.items.slice(0, 8).map((i) => `${i.quantity} x ${i.name}${i.diet ? ` (${DIET_LABEL[i.diet]})` : ""}`);
      if (o.items.length > 8) shown.push(`and ${o.items.length - 8} more`);
      return [`New ${kind} ${o.orderNumber} for ${o.total}`, [first, o.tableLabel].filter(Boolean).join(", "), ...shown].join("\n");
    }
    case "accepted":
      return `${o.orderNumber} accepted (${first})`;
    case "preparing":
      return `${o.orderNumber} is being prepared (${first})`;
    case "ready":
      return `${o.orderNumber} is ready${o.fulfilment === "delivery" ? " for the rider" : " for pickup"} (${first})`;
    case "out_for_delivery":
      return `${o.orderNumber} is out for delivery (${first})`;
    case "completed":
      return `${o.orderNumber} ${o.fulfilment === "delivery" ? "delivered" : "picked up"} (${first}, ${o.total})`;
    case "rejected":
      return `${o.orderNumber} rejected${reason} (${first}, ${o.total})`;
    case "cancelled":
      return `${o.orderNumber} cancelled${reason} (${first}, ${o.total})`;
    case "refunded":
      return `${o.orderNumber} refunded ${o.total} (${first})`;
    default:
      return `${o.orderNumber}: ${change}`;
  }
}

const CONNECT_RE = /^\s*(hi+|hello+|hey+|ok+|okay|start|yes)[\s!.,👍🙏👋]*$/iu;

/**
 * What a team member's WhatsApp message is for. "connect" only opens Meta's free 24-hour window; "post" goes to the
 * team; "customer" is a sign-in code or a tapped button, handled like any customer's.
 */
export function teamInboundKind(m: { text: string; type: string; choice: string | null }): "connect" | "post" | "customer" {
  if (m.choice || findLoginCode(m.text)) return "customer";
  return CONNECT_RE.test(m.text) ? "connect" : "post";
}

export type ParsedContact = { name: string; email: string | null; phone: string | null };

/** Splits pasted emails and mobile numbers (commas, semicolons, new lines) into members. Returns what it could not read. */
export function parseContacts(raw: string): { contacts: ParsedContact[]; invalid: string[] } {
  const contacts: ParsedContact[] = [];
  const invalid: string[] = [];
  const seen = new Set<string>();
  for (const part of raw.split(/[,;\n]+/).map((p) => p.trim()).filter(Boolean)) {
    const email = part.toLowerCase();
    const phone = part.replace(/[\s()-]/g, "").replace(/^(\+?91|0)(?=[6-9]\d{9}$)/, "");
    if (/^[^\s@<>"]+@[^\s@<>"]+\.[a-z]{2,}$/.test(email)) {
      if (!seen.has(email)) contacts.push({ name: email.split("@")[0].replace(/^./, (c) => c.toUpperCase()), email, phone: null });
      seen.add(email);
    } else if (/^[6-9]\d{9}$/.test(phone)) {
      if (!seen.has(phone)) contacts.push({ name: `Team ${phone.slice(-4)}`, email: null, phone });
      seen.add(phone);
    } else invalid.push(part);
  }
  return { contacts, invalid };
}
