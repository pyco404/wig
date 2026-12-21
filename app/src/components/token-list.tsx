"use client";
import Link from "next/link";
import { useId, useMemo, useState } from "react";
import { age, compactUsd, pct } from "@/lib/format";
import { expiriesOf } from "@/lib/game";
import { type Filter, launchpads, matching, TABS, tokensPage } from "@/lib/tabs";
import type { Round, Token } from "@/lib/types";
import { Avatar, Empty, PadIcon } from "./ui";

export const isMint = (s: string) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s);

/** Rows shown on the Rounds page below 1280px, where the list sits above the round. */
const TOP = 5;

export function TokenList({ mints, tokens, rounds, selected, onSelect, loading, failed, onClose, full, filter, onFilter, className = "" }: {
  mints: string[]; tokens?: Map<string, Token>; rounds: Round[]; selected: string | null;
  onSelect: (mint: string) => void; loading: boolean; failed: boolean; className?: string;
  /** Set in the search dialog: fills it and adds a close button. */
  onClose?: () => void;
  /** Shows every row without scrolling inside, for the page of all tokens. */
  full?: boolean;
  /** Without these the list has no tabs or launchpads to pick from and shows every token. */
  filter?: Filter; onFilter?: (next: Filter) => void;
}) {
  const [query, setQuery] = useState("");
  const title = useId();
  const q = query.trim();
  const openRounds = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of rounds) if (r.status === "open" && expiriesOf(tokens?.get(r.mint)).includes(r.duration)) m.set(r.mint, (m.get(r.mint) ?? 0) + 1);
    return m;
  }, [rounds, tokens]);
  const rows = useMemo(
    () =>
      // A search looks through everything.
      matching(mints, tokens, q ? undefined : filter).filter((m) => {
        const t = tokens?.get(m);
        return !q || m === q || `${t?.symbol} ${t?.name}`.toLowerCase().includes(q.replace(/^\$/, "").toLowerCase());
      }),
    [mints, tokens, q, filter],
  );
  const pads = useMemo(() => (filter ? launchpads(mints, tokens, filter) : []), [mints, tokens, filter]);
  const choose = (next: Filter) => {
    setQuery("");
    onFilter?.(next);
  };
  const change = (v: string) => {
    setQuery(v);
    if (isMint(v.trim())) onSelect(v.trim());
  };

  return (
    <section aria-labelledby={title} className={`flex min-w-0 flex-col p-3 ${onClose ? "h-full" : full ? "panel" : "panel xl:max-h-[calc(100vh-2rem)]"} ${className}`}>
      <div className="flex items-center justify-between px-1 pb-3">
        <h2 id={title} className="text-lg font-bold">{onClose ? "Search" : full ? "All tokens" : "Tokens"}</h2>
        {onClose && <button onClick={onClose} aria-label="Close" className="btn -my-1.5 text-muted hover:text-ink">✕</button>}
      </div>
      <input type="search" value={query} onChange={(e) => change(e.target.value)} aria-label="Search tokens or paste a mint"
        placeholder="Search or paste mint" spellCheck={false}
        className="mb-2 min-h-11 w-full rounded-[10px] border border-line bg-bg px-3 placeholder:text-muted" />
      {onFilter && (
        <div role="group" aria-label="Token type" className="mb-2 flex border-b border-line">
          {TABS.map(({ id, label }) => {
            const active = !q && id === filter?.tab;
            return (
              <button key={id} onClick={() => choose({ tab: id, launchpad: null })} aria-pressed={active}
                className={`-mb-px min-h-11 flex-auto border-b-2 px-1 text-sm font-medium transition-colors ${active ? "border-accent text-ink" : "border-transparent text-muted hover:text-ink"}`}>
                {label}
              </button>
            );
          })}
        </div>
      )}
      {/* One launchpad leaves nothing to choose. Phones scroll the row sideways, the narrow sidebar wraps it. */}
      {filter && !loading && (pads.length > 1 || filter.launchpad) && (
        <div role="group" aria-label="Launchpad" className="-mx-3 mb-1 flex shrink-0 gap-2 overflow-x-auto px-3 py-1 [scrollbar-width:none] xl:flex-wrap xl:gap-1.5">
          {[null, ...pads].map((pad) => {
            const active = !q && (pad?.slug ?? null) === filter.launchpad;
            return (
              <button key={pad?.slug ?? "all"} onClick={() => choose({ ...filter, launchpad: pad?.slug ?? null })} aria-pressed={active}
                className={`relative flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs font-medium whitespace-nowrap transition-colors before:absolute before:inset-x-0 before:-inset-y-1 xl:h-8 xl:px-2.5 xl:before:hidden ${active ? "border-accent text-ink" : "border-line text-muted hover:text-ink"}`}>
                {pad && <PadIcon pad={pad} />}{pad?.name ?? "All"}
              </button>
            );
          })}
        </div>
      )}
      <ul className={`-mx-1 space-y-1 p-1 ${onClose ? "overflow-y-auto" : full ? "" : "xl:overflow-y-auto"}`}>
        {!loading && rows.map((mint, i) => {
          const t = tokens?.get(mint);
          const n = openRounds.get(mint) ?? 0;
          const change24h = t?.change24h ?? 0;
          return (
            <li key={mint} className={!onClose && !full && i >= TOP ? "max-xl:hidden" : ""}>
              <button onClick={() => onSelect(mint)} aria-pressed={mint === selected}
                className={`flex min-h-14 w-full items-center gap-3 rounded-[10px] border px-2.5 py-2 text-left ${mint === selected ? "border-accent" : "border-transparent hover:border-line"}`}>
                <Avatar token={t} />
                {/* Each line runs the full width, so the narrow sidebar has room for it. */}
                <span className="min-w-0 flex-1 text-xs text-muted tabular-nums">
                  <span className="flex items-baseline justify-between gap-2 text-base text-ink">
                    <span className="truncate font-medium">{t ? `$${t.symbol.replace(/^\$/, "")}` : `${mint.slice(0, 6)}…`}</span>
                    <span className={`num shrink-0 text-sm ${change24h < 0 ? "text-down" : "text-up"}`}>{pct(t?.change24h ?? null, Math.abs(change24h) >= 1000 ? 0 : 1)}</span>
                  </span>
                  <span className="flex items-center justify-between gap-2">
                    <span className="flex min-w-0 items-center gap-1">
                      {t?.launchpad && <PadIcon pad={t.launchpad} />}
                      <span className="truncate">{t?.launchpad ? t.launchpad.name : t?.category === "majors" ? t.name : `${age(t?.createdAt ?? null)} · ${compactUsd(t?.liquidity ?? null)}`}</span>
                      {t?.launchpad && <span className="shrink-0">· {age(t.createdAt)}</span>}
                    </span>
                    <span className="shrink-0">{n} open</span>
                  </span>
                  {t?.launchpad && <span className="pair block truncate">{t.quote && `paired with ${t.quote.symbol} · `}{compactUsd(t.liquidity)}</span>}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {!loading && !onClose && !full && rows.length > TOP && (
        <Link href={tokensPage(filter ?? { tab: "new", launchpad: null })} className="btn mt-2 border border-line text-sm hover:border-muted xl:hidden">See all tokens</Link>
      )}
      {(loading || !rows.length) && (
        <Empty>
          {loading ? "Loading tokens…" : failed ? "Can't reach the Solana RPC. Retrying."
            : q ? "No listed token matches. Paste a mint to look up any token." : "Nothing here right now. Try another tab."}
        </Empty>
      )}
    </section>
  );
}
