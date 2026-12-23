"use client";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { CallPanel, type Pick } from "./call-panel";
import { useKeyboard } from "./nav";

const PHONE = "(max-width: 767.98px)";
const watch = (changed: () => void) => {
  const m = matchMedia(PHONE);
  m.addEventListener("change", changed);
  return () => m.removeEventListener("change", changed);
};

/** The bet slip: beside the token from 768px, a bottom sheet behind a button below that. */
export function CallSlip({ mint, symbol, pick, onPick, opened = 0 }: {
  mint: string | null; symbol: string; pick: Pick; onPick: (p: Pick) => void;
  /** Counts "Call it" presses: each one opens the sheet on a phone, or brings the slip into view. */
  opened?: number;
}) {
  const phone = useSyncExternalStore(watch, () => matchMedia(PHONE).matches, () => false);
  const sheet = useRef<HTMLDialogElement>(null);
  const keyboard = useKeyboard();
  useEffect(() => {
    if (!opened) return;
    if (phone) sheet.current?.showModal();
    else document.getElementById("slip")?.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "nearest" });
  }, [opened, phone]);
  if (!mint) return null;
  const panel = <CallPanel key={mint} mint={mint} symbol={symbol} pick={pick} onPick={onPick} sheet={phone} />;
  // The server can't tell a phone, so its copy stays hidden there until this has.
  if (!phone) return <div id="slip" className="max-md:hidden scroll-mt-4">{panel}</div>;
  return (
    <>
      {!keyboard && (
        <div className="call-bar pointer-events-none fixed inset-x-0 z-40 px-4">
          <button onClick={() => sheet.current?.showModal()} aria-haspopup="dialog" className="btn pointer-events-auto min-h-12 w-full bg-accent font-head text-lg font-bold text-bg shadow-[0_8px_32px_rgb(0_0_0/0.45)]">
            Call your shot
          </button>
        </div>
      )}
      <dialog ref={sheet} aria-label="Your call" onClick={(e) => e.target === e.currentTarget && sheet.current?.close()}
        className="sheet m-0 mt-auto max-h-[calc(100dvh-24px)] w-full max-w-none overflow-y-auto overscroll-contain rounded-t-panel border-t border-line bg-panel pb-[env(safe-area-inset-bottom)] text-ink backdrop:bg-black/70">
        <div className="sticky top-0 z-10 flex items-center justify-between gap-3 bg-panel py-2 pr-2 pl-4">
          <p className="min-w-0 truncate font-head text-lg leading-tight font-bold"><span className="text-accent">${symbol}</span> · call your shot</p>
          <button onClick={() => sheet.current?.close()} aria-label="Close" className="btn text-muted hover:text-ink">✕</button>
        </div>
        {panel}
      </dialog>
    </>
  );
}
