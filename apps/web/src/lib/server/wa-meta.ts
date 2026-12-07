import "server-only";
import { randomBytes } from "node:crypto";
import { maskPhone } from "@seiketsu/core/messaging";
import type { Interactive } from "@seiketsu/core/wa-bot";
import { env } from "./env";

/**
 * Meta WhatsApp Cloud API calls for customer care: interactive (button/list) replies, message templates
 * (list, create, delete, send). In local development (messaging "log" mode) sends are printed instead.
 */
const GRAPH = "https://graph.facebook.com/v23.0";
const intl = (phone: string) => `91${phone.replace(/\D/g, "").slice(-10)}`;

export class MetaError extends Error {}

function meta() {
  const m = env.messaging.meta;
  if (!m) throw new MetaError("WhatsApp is not connected (WHATSAPP_ACCESS_TOKEN and WHATSAPP_PHONE_NUMBER_ID are not set).");
  return m;
}

/** Meta's own explanation of an error, which is usually clear enough to show staff. */
async function graph(path: string, init: { method?: string; body?: unknown; query?: Record<string, string> } = {}) {
  const m = meta();
  const url = new URL(`${GRAPH}/${path}`);
  for (const [k, v] of Object.entries(init.query ?? {})) url.searchParams.set(k, v);
  const res = await fetch(url, {
    method: init.method ?? (init.body ? "POST" : "GET"),
    headers: { Authorization: `Bearer ${m.accessToken}`, ...(init.body ? { "Content-Type": "application/json" } : {}) },
    body: init.body ? JSON.stringify(init.body) : undefined,
    signal: AbortSignal.timeout(10_000),
    cache: "no-store",
  });
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown> & { error?: { message?: string; error_user_msg?: string; code?: number } };
  if (!res.ok || json.error) {
    const e = json.error;
    throw new MetaError(e?.error_user_msg || e?.message || `Meta returned HTTP ${res.status}`);
  }
  return json;
}

const logMode = () => env.messaging.mode === "log";

async function sendMessage(to: string, message: Record<string, unknown>): Promise<string | null> {
  if (logMode()) {
    console.log(`[whatsapp:log] → ${maskPhone(to)}`, JSON.stringify(message).slice(0, 400));
    return `log-${randomBytes(6).toString("hex")}`;
  }
  const json = await graph(`${meta().phoneNumberId}/messages`, { body: { messaging_product: "whatsapp", recipient_type: "individual", to: intl(to), ...message } });
  return (json.messages as { id?: string }[] | undefined)?.[0]?.id ?? null;
}

export const sendText = (to: string, body: string) => sendMessage(to, { type: "text", text: { preview_url: true, body } });
export const sendInteractive = (to: string, interactive: Interactive) => sendMessage(to, { type: "interactive", interactive });

// ── Templates ──────────────────────────────────────────────────────

export type TemplateButton = { type: "QUICK_REPLY" | "URL" | "PHONE_NUMBER"; text: string; url?: string; phone_number?: string };
export type TemplateComponent =
  | { type: "HEADER"; format: "TEXT" | "IMAGE" | "VIDEO" | "DOCUMENT" | "LOCATION"; text?: string; example?: unknown }
  | { type: "BODY"; text: string; example?: unknown }
  | { type: "FOOTER"; text: string }
  | { type: "BUTTONS"; buttons: TemplateButton[] };
export type MetaTemplate = {
  id: string;
  name: string;
  language: string;
  status: "APPROVED" | "PENDING" | "REJECTED" | "PAUSED" | "DISABLED" | "IN_APPEAL" | string;
  category: "MARKETING" | "UTILITY" | "AUTHENTICATION" | string;
  components: TemplateComponent[];
  rejected_reason?: string;
};

let wabaCache: string | null = null;

/**
 * The WhatsApp Business Account that owns our number. WHATSAPP_BUSINESS_ACCOUNT_ID if set; otherwise read from
 * the access token's own permissions (a system-user token lists the accounts it may manage).
 */
export async function businessAccountId(): Promise<string> {
  const fromEnv = process.env.WHATSAPP_BUSINESS_ACCOUNT_ID?.trim();
  if (fromEnv) return fromEnv;
  if (wabaCache) return wabaCache;
  const json = await graph("debug_token", { query: { input_token: meta().accessToken } });
  const scopes = ((json.data as { granular_scopes?: { scope: string; target_ids?: string[] }[] } | undefined)?.granular_scopes ?? []).filter(
    (s) => s.scope === "whatsapp_business_management",
  );
  const ids = [...new Set(scopes.flatMap((s) => s.target_ids ?? []))];
  if (ids.length !== 1)
    throw new MetaError(
      ids.length
        ? "This token can manage several WhatsApp accounts. Set WHATSAPP_BUSINESS_ACCOUNT_ID in Vercel to choose Seiketsu's."
        : "Set WHATSAPP_BUSINESS_ACCOUNT_ID in Vercel (Meta Business Settings → WhatsApp accounts → the account's ID).",
    );
  wabaCache = ids[0];
  return wabaCache;
}

export async function listTemplates(): Promise<MetaTemplate[]> {
  const waba = await businessAccountId();
  const json = await graph(`${waba}/message_templates`, { query: { fields: "id,name,language,status,category,components,rejected_reason", limit: "200" } });
  return ((json.data as MetaTemplate[]) ?? []).sort((a, b) => a.name.localeCompare(b.name));
}

export type NewTemplate = { name: string; category: "MARKETING" | "UTILITY"; language: string; components: TemplateComponent[] };

/** Submits a template to Meta for review. It can be sent once its status is APPROVED (usually minutes). */
export async function createTemplate(t: NewTemplate) {
  const waba = await businessAccountId();
  const json = await graph(`${waba}/message_templates`, { body: t });
  templateCache = null;
  return { id: String(json.id ?? ""), status: String(json.status ?? "PENDING"), category: String(json.category ?? t.category) };
}

export async function deleteTemplate(name: string) {
  const waba = await businessAccountId();
  await graph(`${waba}/message_templates`, { method: "DELETE", query: { name } });
  templateCache = null;
}

/** Sends an approved template (works outside the 24-hour window; Meta charges per its category). */
export async function sendTemplate(to: string, t: Pick<MetaTemplate, "name" | "language">, bodyValues: string[], headerValues: string[] = []) {
  const components: Record<string, unknown>[] = [];
  if (headerValues.length) components.push({ type: "header", parameters: headerValues.map((text) => ({ type: "text", text })) });
  if (bodyValues.length) components.push({ type: "body", parameters: bodyValues.map((text) => ({ type: "text", text })) });
  return sendMessage(to, { type: "template", template: { name: t.name, language: { code: t.language }, ...(components.length ? { components } : {}) } });
}

let templateCache: { at: number; list: MetaTemplate[] } | null = null;

/** Approved and pending templates, cached for a minute (the inbox refreshes on every new message). */
export async function templatesCached(fresh = false): Promise<MetaTemplate[]> {
  if (!fresh && templateCache && Date.now() - templateCache.at < 60_000) return templateCache.list;
  const list = await listTemplates();
  templateCache = { at: Date.now(), list };
  return list;
}
