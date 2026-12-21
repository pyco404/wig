"use client";
import Link from "next/link";
import { useId, useMemo, useState } from "react";
import { age, compactUsd, pct } from "@/lib/format";
import { inTab, TABS, tokensPage } from "@/lib/tabs";
import type { Category, Round, Token } from "@/lib/types";
import { Avatar, Empty } from "./ui";

export const isMint = (s: string) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s);

/** Rows shown on the Rounds page below 1280px, where the list sits above the round. */
const TOP = 5;

export function TokenList({ mints, tokens, rounds, selected, onSelect, loading, failed, onClose, full, tab, onTab, className = "" }: {
  mints: string[]; tokens?: Map<string, Token>; rounds: Round[]; selected: string | null;
  onSelect: (mint: string) => void; loading: boolean; failed: boolean; className?: string;
  /** Set in the search dialog: fills it and adds a close button. */
  onClose?: () => void;
  /** Shows every row without scrolling inside, for the page of all tokens. */
  full?: boolean;
  /** Without these the list has no tabs and shows every token. */
  tab?: Category; onTab?: (tab: Category) => void;
}) {
  const [query, setQuery] = useState("");
  const title = useId();
  const q = query.trim();
  const openRounds = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of rounds) if (r.status === "open") m.set(r.mint, (m.get(r.mint) ?? 0) + 1);
    return m;
  }, [rounds]);
  const rows = useMemo(
    () =>
      // A search looks through every tab.
      inTab(mints, tokens, q ? undefined : tab).filter((m) => {
        const t = tokens?.get(m);
        return !q || m === q || `${t?.symbol} ${t?.name}`.toLowerCase().includes(q.replace(/^\$/, "").toLowerCase());
      }),
    [mints, tokens, q, tab],
  );
  const change = (v: string) => {
    setQuery(v);
    if (isMint(v.trim())) onSelect(v.trim());
  };

  return (
    <section aria-labelledby={title} className={`flex flex-col p-3 ${onClose ? "h-full" : full ? "panel" : "panel xl:max-h-[calc(100vh-2rem)]"} ${className}`}>
      <div className="flex items-center justify-between px-1 pb-3">
        <h2 id={title} className="text-lg font-bold">{onClose ? "Search" : full ? "All tokens" : "Tokens"}</h2>
        {onClose && <button onClick={onClose} aria-label="Close" className="btn -my-1.5 text-muted hover:text-ink">✕</button>}
      </div>
      <input type="search" value={query} onChange={(e) => change(e.target.value)} aria-label="Search tokens or paste a mint"
        placeholder="Search or paste mint" spellCheck={false}
        className="mb-2 min-h-11 w-full rounded-[10px] border border-line bg-bg px-3 placeholder:text-muted" />
      {onTab && (
        <div role="group" aria-label="Token type" className="mb-2 flex border-b border-line">
          {TABS.map(({ id, label }) => {
            const active = !q && id === tab;
            return (
              <button key={id} onClick={() => { setQuery(""); onTab(id); }} aria-pressed={active}
                className={`-mb-px min-h-11 flex-auto border-b-2 px-1 text-sm font-medium transition-colors ${active ? "border-accent text-ink" : "border-transparent text-muted hover:text-ink"}`}>
                {label}
              </button>
            );
          })}
        </div>
      )}
      <ul className={`-mx-1 space-y-1 p-1 ${onClose ? "overflow-y-auto" : full ? "" : "xl:overflow-y-auto"}`}>
        {!loading && rows.map((mint, i) => {
          const t = tokens?.get(mint);
          const n = openRounds.get(mint) ?? 0;
          return (
            <li key={mint} className={!onClose && !full && i >= TOP ? "max-xl:hidden" : ""}>
              <button onClick={() => onSelect(mint)} aria-pressed={mint === selected}
                className={`flex min-h-14 w-full items-center gap-3 rounded-[10px] border px-2.5 py-2 text-left ${mint === selected ? "border-accent" : "border-transparent hover:border-line"}`}>
                <Avatar token={t} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{t?.symbol ?? `${mint.slice(0, 6)}…`}</span>
                  <span className="block truncate text-xs text-muted tabular-nums">{t?.category === "majors" ? t.name : <>{age(t?.createdAt ?? null)} · {compactUsd(t?.liquidity ?? null)}</>}</span>
                </span>
                <span className="shrink-0 text-right">
                  <span className={`num block text-sm ${(t?.change24h ?? 0) < 0 ? "text-down" : "text-up"}`}>{pct(t?.change24h ?? null)}</span>
                  <span className="block text-xs text-muted">{n} open</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {!loading && !onClose && !full && rows.length > TOP && (
        <Link href={tokensPage(tab ?? "new")} className="btn mt-2 border border-line text-sm hover:border-muted xl:hidden">See all tokens</Link>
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
