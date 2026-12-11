"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { PhoneLogin } from "@/app/(site)/account/phone-login";

export function LoginOverlay({ enabled, children }: { enabled: boolean; children: ReactNode }) {
  const pathname = usePathname();
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLElement | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const modal = dialog.current;
    if (!enabled || !open) {
      if (modal?.open) modal.close();
      return;
    }
    if (modal && !modal.open) modal.showModal();
  }, [enabled, open]);

  return (
    <div onClickCapture={(event) => {
      if (!enabled || pathname === "/account" || event.defaultPrevented || event.button !== 0 ||
          event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || !(event.target instanceof Element)) return;
      const link = event.target.closest<HTMLAnchorElement>('a[href="/account"]');
      if (!link || link.target || link.hasAttribute("download")) return;
      event.preventDefault();
      trigger.current = link;
      setOpen(true);
    }}>
      {children}
      <dialog
        ref={dialog}
        aria-labelledby="site-login-title"
        className="fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-sm overflow-auto rounded-3xl bg-cream p-5 text-ink shadow-xl backdrop:bg-black/55"
        onClose={() => {
          setOpen(false);
          trigger.current?.focus();
        }}
      >
        {enabled && open && (
          <>
            <div className="mb-3 flex items-center justify-between gap-4">
              <h2 id="site-login-title" className="font-display text-2xl text-berry">Sign in</h2>
              <button type="button" aria-label="Close sign-in" className="grid size-10 place-items-center rounded-full text-2xl hover:bg-white" onClick={() => setOpen(false)}>×</button>
            </div>
            <PhoneLogin onSuccess={() => setOpen(false)} />
          </>
        )}
      </dialog>
    </div>
  );
}
