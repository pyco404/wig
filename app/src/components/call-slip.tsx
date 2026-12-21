"use client";
import { DURATION_LABELS } from "@wig/client";
import { useRef, useSyncExternalStore } from "react";
import { useNow, usePositions } from "@/lib/chain";
import { span } from "@/lib/format";
import { useSession } from "@/lib/session";
import type { Round } from "@/lib/types";
import { CallPanel } from "./call-panel";
import { useKeyboard } from "./nav";

const PHONE = "(max-width: 767.98px)";
const watch = (changed: () => void) => {
  const m = matchMedia(PHONE);
  m.addEventListener("change", changed);
  return () => m.removeEventListener("change", changed);
};

/** The bet slip: beside the round from 768px, a bottom sheet behind a button below that. */
export function CallSlip({ round, symbol }: { round: Round | null; symbol: string }) {
  const phone = useSyncExternalStore(watch, () => matchMedia(PHONE).matches, () => false);
  const sheet = useRef<HTMLDialogElement>(null);
  const { publicKey } = useSession();
  const now = useNow();
  const keyboard = useKeyboard();
  const me = publicKey?.toBase58();
  const mine = usePositions(phone && round && me ? { round: round.key } : null).data?.some((p) => p.user === me);
  const panel = <CallPanel key={round?.key ?? "none"} round={round} symbol={symbol} sheet={phone} />;
  // The server can't tell a phone, so its copy stays hidden there until this has.
  if (!phone) return <div className="max-md:hidden">{panel}</div>;
  return (
    <>
      {round && !keyboard && (
        <div className="call-bar pointer-events-none fixed inset-x-0 z-40 px-4">
          <button onClick={() => sheet.current?.showModal()} aria-haspopup="dialog" className="btn pointer-events-auto min-h-12 w-full bg-accent font-head text-lg font-bold text-bg shadow-[0_8px_32px_rgb(0_0_0/0.45)]">
            {mine ? "See your call" : "Make a call"}
          </button>
        </div>
      )}
      <dialog ref={sheet} aria-label="Your call" onClick={(e) => e.target === e.currentTarget && sheet.current?.close()}
        className="sheet m-0 mt-auto max-h-[calc(100dvh-24px)] w-full max-w-none overflow-y-auto overscroll-contain rounded-t-panel border-t border-line bg-panel pb-[env(safe-area-inset-bottom)] text-ink backdrop:bg-black/70">
        <div className="sticky top-0 z-10 flex items-center justify-between gap-3 bg-panel py-2 pr-2 pl-4">
          <p className="min-w-0">
            <span className="block truncate font-head text-lg leading-tight font-bold"><span className="text-accent">${symbol}</span>{round && ` · ${DURATION_LABELS[round.duration]} round`}</span>
            {round && now > 0 && <span className="block text-xs text-muted">{now < round.lockTs ? <>calls close in <span className="num">{span(round.lockTs - now)}</span></> : "Calls closed"}</span>}
          </p>
          <button onClick={() => sheet.current?.close()} aria-label="Close" className="btn text-muted hover:text-ink">✕</button>
        </div>
        {panel}
      </dialog>
    </>
  );
}
