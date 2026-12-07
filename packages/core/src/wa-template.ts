/**
 * WhatsApp message templates: Meta's rules for a new template, and filling {{1}}-style placeholders.
 * Templates are the only messages that can start a conversation, or reply after the free 24-hour window.
 */

/** {{1}}, {{2}} … used in a template's text: the highest number, 0 when none. */
export function placeholderCount(text: string | undefined | null): number {
  return Math.max(0, ...[...(text ?? "").matchAll(/\{\{(\d+)\}\}/g)].map((m) => Number(m[1])));
}

/** The text a template message shows, with the given values filled in. */
export function fillTemplate(text: string, values: string[]): string {
  return text.replace(/\{\{(\d+)\}\}/g, (_, n) => values[Number(n) - 1]?.trim() || `{{${n}}}`);
}

export type TemplateDraft = {
  name: string;
  category: "MARKETING" | "UTILITY";
  language: string;
  header: string;
  body: string;
  footer: string;
  /** sample values for {{1}}, {{2}} … in the body (Meta's reviewers need them) */
  examples: string[];
  quickReplies: string[];
  url: { text: string; url: string } | null;
  phone: { text: string; phone: string } | null;
};

/** Checks a draft against Meta's rules. Returns problems keyed by field; empty when it can be submitted. */
export function templateProblems(d: TemplateDraft): Record<string, string> {
  const p: Record<string, string> = {};
  if (!/^[a-z0-9_]{1,512}$/.test(d.name)) p.name = "Use lowercase letters, numbers and _ only, e.g. weekend_offer";
  if (!d.body.trim()) p.body = "Write the message";
  else if (d.body.length > 1024) p.body = "At most 1,024 characters";
  const vars = [...d.body.matchAll(/\{\{(\d+)\}\}/g)].map((m) => Number(m[1]));
  const n = placeholderCount(d.body);
  if (vars.length && !Array.from({ length: n }, (_, i) => i + 1).every((i) => vars.includes(i))) p.body = "Number the blanks in order: {{1}}, {{2}}, {{3}} …";
  else if (/^\s*\{\{\d+\}\}|\{\{\d+\}\}\s*$/.test(d.body)) p.body = "Meta rejects a message that starts or ends with a blank. Add words around it.";
  if (n && (d.examples.length < n || d.examples.slice(0, n).some((e) => !e.trim()))) p.examples = "Give a sample value for every blank";
  if (d.header.length > 60) p.header = "At most 60 characters";
  if (/\{\{\d+\}\}/.test(d.header)) p.header = "Keep the title fixed (no blanks)";
  if (d.footer.length > 60) p.footer = "At most 60 characters";
  if (d.quickReplies.length > 3) p.quickReplies = "Up to 3 reply buttons";
  if (d.quickReplies.some((q) => !q.trim() || q.length > 25)) p.quickReplies = "Each button needs a label of 25 characters or fewer";
  if (d.url && (!d.url.text.trim() || d.url.text.length > 25 || !/^https:\/\/\S+$/.test(d.url.url))) p.url = "Give the button a label (25 characters max) and an https:// link";
  if (d.phone && (!d.phone.text.trim() || d.phone.text.length > 25 || !/^\+?\d{10,15}$/.test(d.phone.phone.replace(/[\s-]/g, ""))))
    p.phone = "Give the button a label and a phone number with country code, e.g. +91 98…";
  return p;
}

/** The components Meta's create-template API expects. */
export function templateComponents(d: TemplateDraft) {
  const n = placeholderCount(d.body);
  const buttons = [
    ...d.quickReplies.map((text) => ({ type: "QUICK_REPLY" as const, text: text.trim() })),
    ...(d.url ? [{ type: "URL" as const, text: d.url.text.trim(), url: d.url.url.trim() }] : []),
    ...(d.phone ? [{ type: "PHONE_NUMBER" as const, text: d.phone.text.trim(), phone_number: d.phone.phone.replace(/[\s-]/g, "") }] : []),
  ];
  return [
    ...(d.header.trim() ? [{ type: "HEADER" as const, format: "TEXT" as const, text: d.header.trim() }] : []),
    { type: "BODY" as const, text: d.body.trim(), ...(n ? { example: { body_text: [d.examples.slice(0, n).map((e) => e.trim())] } } : {}) },
    ...(d.footer.trim() ? [{ type: "FOOTER" as const, text: d.footer.trim() }] : []),
    ...(buttons.length ? [{ type: "BUTTONS" as const, buttons }] : []),
  ];
}
