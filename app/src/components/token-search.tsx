"use client";
import { useEffect, useRef } from "react";
import { useTokenList } from "@/lib/chain";
import { TokenList } from "./token-list";

/** Full screen on phones, a centred dialog on larger screens. */
export function TokenSearch({ selected, onSelect, onClose }: { selected: string | null; onSelect: (mint: string) => void; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
    dialog.current?.querySelector("input")?.focus();
  }, []);
  const list = useTokenList();
  return (
    <dialog ref={dialog} onClose={onClose} onClick={(e) => e.target === e.currentTarget && dialog.current?.close()} aria-label="Search tokens"
      className="m-0 h-dvh max-h-none w-screen max-w-none bg-bg pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] text-ink backdrop:bg-black/70 md:m-auto md:h-[min(640px,80dvh)] md:w-[560px] md:rounded-panel md:border md:border-line md:bg-panel md:p-0">
      <TokenList {...list} selected={selected} onSelect={onSelect}
        onClose={() => dialog.current?.close()} />
    </dialog>
  );
}
