"use client";

import { useState, useSyncExternalStore } from "react";
import { btnGhost, btnPrimary, panel } from "@/components/admin/ui";

const noSubscribe = () => () => {};

/**
 * Share a coupon: a link that opens the menu with the code saved for checkout, its QR code (SVG, or a PNG
 * card ready to print or post), and one-tap sharing to WhatsApp or the phone's share sheet.
 */
export function CouponShare({ code, link, svg, offer, live }: { code: string; link: string; svg: string; offer: string; live: boolean }) {
  const [copied, setCopied] = useState<"link" | "text" | null>(null);
  const [busy, setBusy] = useState(false);
  const message = `🎟️ ${offer} at Seiketsu! Use code ${code} at checkout, or tap the link and it's applied for you:\n${link}`;
  // Phones have a share sheet; the server render never shows the button.
  const canShare = useSyncExternalStore(noSubscribe, () => "share" in navigator, () => false);

  const copy = async (what: "link" | "text") => {
    try {
      await navigator.clipboard.writeText(what === "link" ? link : message);
      setCopied(what);
      setTimeout(() => setCopied(null), 1800);
    } catch {
      window.prompt("Copy this:", what === "link" ? link : message);
    }
  };

  const download = (href: string, name: string) => {
    const a = document.createElement("a");
    a.href = href;
    a.download = name;
    a.click();
  };

  const downloadCard = async () => {
    setBusy(true);
    try {
      download(await couponCard({ code, link, offer }), `seiketsu-${code.toLowerCase()}-qr.png`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section id="share" className={`${panel} space-y-4`} aria-labelledby="share-h">
      <div>
        <h2 id="share-h" className="font-display text-2xl text-berry">Share this coupon</h2>
        <p className="mt-1 text-sm text-muted">
          Anyone who opens the link or scans the QR lands on the menu with <span className="font-mono font-semibold text-ink">{code}</span> saved. It&apos;s applied on its own at checkout.
        </p>
      </div>
      {!live && (
        <p role="alert" className="rounded-lg bg-butter/70 p-3 text-sm">
          This coupon isn&apos;t live right now (switched off or outside its dates), so customers will be told it doesn&apos;t work.
        </p>
      )}

      <div className="grid gap-5 sm:grid-cols-[180px_minmax(0,1fr)]">
        <div className="mx-auto w-[180px] rounded-2xl border border-line bg-white p-3">
          <div className="aspect-square [&>svg]:h-full [&>svg]:w-full" dangerouslySetInnerHTML={{ __html: svg }} />
          <p className="mt-2 text-center font-mono text-sm font-bold tracking-wider text-berry">{code}</p>
        </div>

        <div className="min-w-0 space-y-3">
          <div>
            <label htmlFor="share-link" className="text-xs font-semibold text-muted">Link</label>
            <div className="mt-1 flex gap-2">
              <input id="share-link" readOnly value={link} onFocus={(e) => e.currentTarget.select()} className="min-w-0 flex-1 rounded-lg border border-line bg-paper px-3 py-2 font-mono text-xs" />
              <button type="button" onClick={() => copy("link")} className={btnGhost} aria-live="polite">
                {copied === "link" ? "Copied ✓" : "Copy"}
              </button>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <a href={`https://wa.me/?text=${encodeURIComponent(message)}`} target="_blank" rel="noreferrer" className={btnPrimary}>
              Share on WhatsApp
            </a>
            {canShare && (
              <button type="button" onClick={() => navigator.share({ title: `Seiketsu coupon ${code}`, text: message.replace(`\n${link}`, ""), url: link }).catch(() => {})} className={btnGhost}>
                Share…
              </button>
            )}
            <button type="button" onClick={() => copy("text")} className={btnGhost} aria-live="polite">
              {copied === "text" ? "Message copied ✓" : "Copy message"}
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={downloadCard} disabled={busy} className={btnGhost}>
              {busy ? "Making…" : "Download QR card (PNG)"}
            </button>
            <button type="button" onClick={() => download(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`, `seiketsu-${code.toLowerCase()}-qr.svg`)} className={btnGhost}>
              QR only (SVG, for print)
            </button>
          </div>
          <p className="text-xs text-muted">The card is 1080 × 1350, good for Instagram posts, table tents and flyers.</p>
        </div>
      </div>
    </section>
  );
}

/** A 1080×1350 PNG card: brand band, offer, QR and the code on a ticket. Drawn in the browser. */
async function couponCard({ code, link, offer }: { code: string; link: string; offer: string }): Promise<string> {
  const QR = await import("qrcode");
  const W = 1080, H = 1350;
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const g = c.getContext("2d")!;
  const serif = 'Georgia, "Times New Roman", serif';
  const sans = 'system-ui, -apple-system, "Segoe UI", sans-serif';

  g.fillStyle = "#fffcf5";
  g.fillRect(0, 0, W, H);
  g.fillStyle = "#a51c47";
  g.fillRect(0, 0, W, 300);
  g.textAlign = "center";
  g.fillStyle = "#fce9ab";
  g.font = `600 44px ${sans}`;
  g.fillText("SEIKETSU", W / 2, 110);
  g.fillStyle = "#fffcf5";
  fitText(g, offer, W / 2, 215, W - 120, 78, serif);

  // QR on a white card
  const qr = document.createElement("canvas");
  await QR.toCanvas(qr, link, { width: 560, margin: 1, errorCorrectionLevel: "M", color: { dark: "#2a181e", light: "#ffffff" } });
  g.fillStyle = "#ffffff";
  g.beginPath();
  g.roundRect((W - 640) / 2, 360, 640, 640, 36);
  g.fill();
  g.drawImage(qr, (W - 560) / 2, 400, 560, 560);

  // The code on a ticket with a bite out of each end
  const tx = 170, ty = 1060, tw = W - 340, th = 130;
  g.fillStyle = "#fce9ab";
  g.beginPath();
  g.roundRect(tx, ty, tw, th, 22);
  g.fill();
  g.fillStyle = "#fffcf5";
  for (const x of [tx, tx + tw]) {
    g.beginPath();
    g.arc(x, ty + th / 2, 24, 0, Math.PI * 2);
    g.fill();
  }
  g.setLineDash([14, 12]);
  g.strokeStyle = "#a51c47";
  g.lineWidth = 3;
  g.beginPath();
  g.roundRect(tx + 34, ty + 16, tw - 68, th - 32, 14);
  g.stroke();
  g.setLineDash([]);
  g.fillStyle = "#7f1336";
  g.font = `800 64px ui-monospace, "SF Mono", Menlo, Consolas, monospace`;
  g.fillText(code, W / 2, ty + th / 2 + 22);

  g.fillStyle = "#6e5b60";
  g.font = `500 34px ${sans}`;
  g.fillText("Scan to order · the code is applied at checkout", W / 2, 1265);
  g.fillStyle = "#a51c47";
  g.font = `600 30px ${sans}`;
  g.fillText(new URL(link).host.replace(/^www\./, ""), W / 2, 1312);
  return c.toDataURL("image/png");
}

/** Shrinks the font until the line fits. */
function fitText(g: CanvasRenderingContext2D, text: string, x: number, y: number, max: number, size: number, family: string) {
  let s = size;
  for (; s > 30; s -= 4) {
    g.font = `700 ${s}px ${family}`;
    if (g.measureText(text).width <= max) break;
  }
  g.font = `700 ${s}px ${family}`;
  g.fillText(text, x, y);
}
