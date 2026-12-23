import "server-only";
import { env } from "../env";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** A plain branded email. Table layout and inline styles, because mail apps ignore most CSS. */
export function emailHtml(text: string, button?: { label: string; href: string }): string {
  const lines = text.split("\n").map((l) => `<p style="margin:0 0 10px">${esc(l)}</p>`).join("");
  const cta = button
    ? `<p style="margin:20px 0 0"><a href="${esc(button.href)}" style="display:inline-block;background:#8f1d3f;color:#ffffff;text-decoration:none;padding:11px 20px;border-radius:8px;font-weight:bold">${esc(button.label)}</a></p>`
    : "";
  return `<!doctype html><html><body style="margin:0;background:#f7f3ea;padding:24px 12px;font-family:Arial,Helvetica,sans-serif;color:#2b2320;font-size:15px;line-height:1.5"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:12px"><tr><td style="padding:24px"><p style="margin:0 0 18px;font-size:20px;font-weight:bold;color:#8f1d3f">seiketsu</p>${lines}${cta}</td></tr></table><p style="margin:14px 0 0;font-size:12px;color:#7a6f68"><a href="${esc(env.siteUrl)}" style="color:#7a6f68">${esc(env.siteUrl.replace(/^https?:\/\//, ""))}</a></p></td></tr></table></body></html>`;
}
