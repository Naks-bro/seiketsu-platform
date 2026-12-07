/**
 * The WhatsApp assistant's content, editable by the owner in Admin → WhatsApp → Bot & replies, and the
 * interactive (button and list) messages built from it. Interactive messages sent as replies within
 * 24 hours of the customer's message are free, like text replies.
 */

export type WaFaq = { title: string; body: string };
export type WaQuickReply = { title: string; body: string };

export type WaBotContent = {
  /** first line(s) of the welcome, above the buttons */
  greeting: string;
  /** sent when a customer asks for a person; staff then see the chat under "Needs reply" */
  handoff: string;
  /** tappable answers in the "More options" list (up to 7) */
  faqs: WaFaq[];
  /** saved answers staff can drop into a reply (up to 30) */
  quickReplies: WaQuickReply[];
};

export const DEFAULT_WA_BOT: WaBotContent = {
  greeting: "*Welcome to Seiketsu* 🌿\n_The art of clean eating · Versova, Mumbai_\n\nHow can we help you today?",
  handoff: "Thanks! 🙏 A member of our team will reply right here in this chat soon.",
  faqs: [],
  quickReplies: [],
};

export const WA_LIMITS = { faqs: 7, quickReplies: 30, title: 24, body: 1000, greeting: 900, handoff: 600 } as const;

const clip = (s: unknown, n: number) => (typeof s === "string" ? s.trim().slice(0, n) : "");
const pairs = (v: unknown, max: number, titleMax: number) =>
  (Array.isArray(v) ? v : [])
    .map((x) => ({ title: clip(x?.title, titleMax), body: clip(x?.body, WA_LIMITS.body) }))
    .filter((x) => x.title && x.body)
    .slice(0, max);

/** Saved content with defaults filled in and every limit enforced, so a bad save can't break a send. */
export function withBotDefaults(v: Partial<WaBotContent> | null | undefined): WaBotContent {
  return {
    greeting: clip(v?.greeting, WA_LIMITS.greeting) || DEFAULT_WA_BOT.greeting,
    handoff: clip(v?.handoff, WA_LIMITS.handoff) || DEFAULT_WA_BOT.handoff,
    faqs: pairs(v?.faqs, WA_LIMITS.faqs, WA_LIMITS.title),
    quickReplies: pairs(v?.quickReplies, WA_LIMITS.quickReplies, 40),
  };
}

// ── Interactive messages (Meta Cloud API "interactive" objects) ────

export type Interactive =
  | { type: "button"; body: { text: string }; footer?: { text: string }; action: { buttons: { type: "reply"; reply: { id: string; title: string } }[] } }
  | {
      type: "list";
      body: { text: string };
      footer?: { text: string };
      action: { button: string; sections: { title: string; rows: { id: string; title: string; description?: string }[] }[] };
    }
  | { type: "cta_url"; body: { text: string }; footer?: { text: string }; action: { name: "cta_url"; parameters: { display_text: string; url: string } } };

/** Ids of the assistant's own buttons and list rows. */
export const CHOICE = { menu: "menu", track: "track", human: "human", more: "more", find: "find" } as const;

/** Meta's limits: button titles 20 characters, list row titles 24, descriptions 72. */
const t = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export function welcomeMessage(c: WaBotContent): Interactive {
  return {
    type: "button",
    body: { text: c.greeting },
    action: {
      buttons: [
        { type: "reply", reply: { id: CHOICE.menu, title: "🥗 Menu & order" } },
        { type: "reply", reply: { id: CHOICE.track, title: "📦 Track order" } },
        { type: "reply", reply: { id: CHOICE.more, title: "More options" } },
      ],
    },
  };
}

/** Every option in one list: sent for "help" and the "More options" button. */
export function optionsMessage(c: WaBotContent, o: { hasMap: boolean }): Interactive {
  const fixed = [
    { id: CHOICE.menu, title: "🥗 Menu & order", description: "See today's menu and order online" },
    { id: CHOICE.track, title: "📦 Track my order", description: "Status of your latest order" },
    ...(o.hasMap ? [{ id: CHOICE.find, title: "📍 Find us", description: "Directions to Seiketsu Versova" }] : []),
  ];
  // Meta allows 10 rows; "Talk to our team" always stays, so extra FAQs drop off rather than it.
  const faqs = c.faqs.slice(0, 10 - fixed.length - 1).map((f, i) => ({ id: `faq:${i}`, title: t(f.title, 24) }));
  const rows = [...fixed, ...faqs, { id: CHOICE.human, title: "🙋 Talk to our team", description: "A person replies in this chat" }];
  return { type: "list", body: { text: "Here's how we can help 🌿\nTap *Options* and choose one." }, action: { button: "Options", sections: [{ title: "Seiketsu", rows }] } };
}

export function linkMessage(body: string, label: string, url: string): Interactive {
  return { type: "cta_url", body: { text: body }, action: { name: "cta_url", parameters: { display_text: t(label, 20), url } } };
}

/** Lets a customer with several recent orders pick one. */
export function ordersListMessage(orders: { orderNumber: string; statusLabel: string; when: string }[]): Interactive {
  return {
    type: "list",
    body: { text: "Which order would you like to track?" },
    action: {
      button: "Your orders",
      sections: [{ title: "Recent orders", rows: orders.slice(0, 10).map((o) => ({ id: `order:${o.orderNumber}`, title: o.orderNumber, description: t(`${o.statusLabel} · ${o.when}`, 72) })) }],
    },
  };
}

/** Plain text of an interactive message, for the staff inbox and the message log. */
export function interactiveText(m: Interactive): string {
  const opts =
    m.type === "button" ? m.action.buttons.map((b) => b.reply.title) : m.type === "list" ? m.action.sections.flatMap((s) => s.rows.map((r) => r.title)) : [m.action.parameters.display_text];
  return `${m.body.text}\n\n[${opts.join(" · ")}]`;
}

/** A message that is only a greeting ("Hi", "hello 👋", "good morning"): always answered with the welcome buttons. */
export const GREETING_RE = /^\s*(hi+|hello+|hey+|hola|namaste|namaskar|start|good (morning|afternoon|evening))( (there|seiketsu|team))?[\s!.,🙏👋]*$/iu;

/** After a staff reply the assistant stays quiet this long; then it takes the chat back. */
export const STAFF_HOLD_MS = 30 * 60_000;

/** Customer wants a person: typed words, or "help with" an order. */
export const WANTS_PERSON_RE =
  /\b(talk|speak|chat) (to|with) (a |an |some)?(person|human|someone|agent|staff|team|manager)\b|\b(human|real person|customer care|call me|complain(t)?|wrong order|missing|refund|need help with|issue with|problem with)\b/i;
