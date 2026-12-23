"use client";
import Link from "next/link";
import { useId, useMemo, useState } from "react";
import { age, compactUsd, pct } from "@/lib/format";
import { type Filter, launchpads, matching, SORTS, TABS, tokensPage } from "@/lib/tabs";
import type { Token } from "@/lib/types";
import { Avatar, Empty, PadIcon } from "./ui";

export const isMint = (s: string) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s);

/** Rows shown on the Call page below 1280px, where the list sits above the token. */
const TOP = 5;

export function TokenList({ mints, tokens, selected, onSelect, onCall, loading, failed, onClose, full, filter, onFilter, className = "" }: {
  mints: string[]; tokens?: Map<string, Token>; selected: string | null;
  onSelect: (mint: string) => void; loading: boolean; failed: boolean; className?: string;
  /** Adds a "Call it" button to each row, which picks the token and opens the call slip. */
  onCall?: (mint: string) => void;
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
        <h2 id={title} className="text-lg font-bold">{onClose ? "Search" : !filter || filter.tab === "new" ? "New launches" : "More tokens"}</h2>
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
              <button key={id} onClick={() => choose({ tab: id, launchpad: null, sort: filter?.sort ?? "newest" })} aria-pressed={active}
                className={`-mb-px min-h-11 flex-auto border-b-2 px-1 text-sm font-medium transition-colors ${active ? "border-accent text-ink" : "border-transparent text-muted hover:text-ink"}`}>
                {label}
              </button>
            );
          })}
        </div>
      )}
      {filter?.tab === "new" && !q && (
        <div role="group" aria-label="Order" className="mb-2 flex gap-1 rounded-[10px] bg-bg p-1">
          {SORTS.map(({ id, label }) => (
            <button key={id} onClick={() => onFilter?.({ ...filter, sort: id })} aria-pressed={filter.sort === id}
              className={`min-h-9 flex-1 rounded-lg text-sm font-medium transition-colors ${filter.sort === id ? "bg-panel text-ink" : "text-muted hover:text-ink"}`}>
              {label}{id === "hottest" && <span className="sr-only"> (most traded in the last hour)</span>}
            </button>
          ))}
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
          const change24h = t?.change24h ?? 0;
          const major = t?.category === "majors";
          const symbol = t ? `$${t.symbol.replace(/^\$/, "")}` : `${mint.slice(0, 6)}…`;
          return (
            <li key={mint} className={`flex items-center gap-1 rounded-[10px] border pr-1.5 ${mint === selected ? "border-accent" : "border-transparent hover:border-line"} ${!onClose && !full && i >= TOP ? "max-xl:hidden" : ""}`}>
              <button onClick={() => onSelect(mint)} aria-pressed={mint === selected}
                className="flex min-h-14 min-w-0 flex-1 items-center gap-3 rounded-[10px] px-2.5 py-2 text-left">
                <Avatar token={t} />
                {/* Each line runs the full width, so the narrow sidebar has room for it. */}
                <span className="min-w-0 flex-1 text-xs text-muted tabular-nums">
                  <span className="flex items-baseline justify-between gap-2 text-base text-ink">
                    <span className="truncate font-medium">{symbol}</span>
                    <span className={`num shrink-0 text-sm ${change24h < 0 ? "text-down" : "text-up"}`}>{pct(t?.change24h ?? null, Math.abs(change24h) >= 1000 ? 0 : 1)}</span>
                  </span>
                  <span className="flex min-w-0 items-center gap-1">
                    {t?.launchpad && <PadIcon pad={t.launchpad} />}
                    <span className="truncate">{major ? t.name : t?.launchpad ? t.launchpad.name : "Launchpad unknown"}</span>
                    {!major && <span className="shrink-0">· {age(t?.createdAt ?? null)} old</span>}
                  </span>
                  <span className="block truncate">MC {compactUsd(t?.mcap ?? null)} · Liq {compactUsd(t?.liquidity ?? null)}</span>
                </span>
              </button>
              {onCall && (
                <button onClick={() => onCall(mint)} aria-label={`Call it on ${symbol}`}
                  className="btn min-h-10 shrink-0 rounded-lg bg-accent px-3 text-sm font-bold text-bg">
                  Call it
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {!loading && !onClose && !full && rows.length > TOP && (
        <Link href={tokensPage(filter ?? { tab: "new", launchpad: null, sort: "newest" })} className="btn mt-2 border border-line text-sm hover:border-muted xl:hidden">See all tokens</Link>
      )}
      {(loading || !rows.length) && (
        <Empty>
          {loading ? "Loading tokens…" : failed ? "Can't load the token list right now. Retrying."
            : q ? "No listed token matches. Paste a mint to look up any token."
            : filter?.tab === "new" ? "No new launches pass the filters right now. Check More, or paste a mint." : "Nothing here right now."}
        </Empty>
      )}
    </section>
  );
}
