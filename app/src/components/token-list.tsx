"use client";
import { useMemo, useState } from "react";
import { age, compactUsd, pct } from "@/lib/format";
import type { Round, Token } from "@/lib/types";
import { Avatar, Empty } from "./ui";

export const isMint = (s: string) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s);

export function TokenList({ mints, tokens, rounds, selected, onSelect, loading, failed }: {
  mints: string[]; tokens?: Map<string, Token>; rounds: Round[]; selected: string | null;
  onSelect: (mint: string) => void; loading: boolean; failed: boolean;
}) {
  const [query, setQuery] = useState("");
  const q = query.trim();
  const openRounds = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of rounds) if (r.status === "open") m.set(r.mint, (m.get(r.mint) ?? 0) + 1);
    return m;
  }, [rounds]);
  const rows = useMemo(
    () =>
      mints
        .filter((m) => {
          const t = tokens?.get(m);
          return !q || m === q || `${t?.symbol} ${t?.name}`.toLowerCase().includes(q.replace(/^\$/, "").toLowerCase());
        })
        .sort((a, b) => (tokens?.get(b)?.createdAt ?? 0) - (tokens?.get(a)?.createdAt ?? 0)),
    [mints, tokens, q],
  );
  const change = (v: string) => {
    setQuery(v);
    if (isMint(v.trim())) onSelect(v.trim());
  };

  return (
    <section aria-labelledby="tokens" className="panel flex flex-col p-3 lg:max-h-[calc(100vh-7rem)]">
      <h2 id="tokens" className="px-1 pb-3 text-lg font-bold">New tokens</h2>
      <input type="search" value={query} onChange={(e) => change(e.target.value)} aria-label="Search tokens or paste a mint"
        placeholder="Search or paste mint" spellCheck={false}
        className="mb-2 min-h-11 w-full rounded-[10px] border border-line bg-bg px-3 text-sm placeholder:text-muted" />
      <ul className="-mx-1 max-h-80 space-y-1 overflow-y-auto p-1 lg:max-h-none">
        {rows.map((mint) => {
          const t = tokens?.get(mint);
          const n = openRounds.get(mint) ?? 0;
          return (
            <li key={mint}>
              <button onClick={() => onSelect(mint)} aria-pressed={mint === selected}
                className={`flex min-h-14 w-full items-center gap-3 rounded-[10px] border px-2.5 py-2 text-left ${mint === selected ? "border-accent" : "border-transparent hover:border-line"}`}>
                <Avatar token={t} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{t?.symbol ?? `${mint.slice(0, 6)}…`}</span>
                  <span className="num block truncate text-xs text-muted">{age(t?.createdAt ?? null)} · {compactUsd(t?.liquidity ?? null)}</span>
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
      {!rows.length && (
        <Empty>
          {loading ? "Loading rounds…" : failed ? "Can't reach the Solana RPC. Retrying."
            : q ? "No listed token matches. Paste a mint to look up any token." : "No rounds yet. The keeper opens them for tokens that pass the filter."}
        </Empty>
      )}
    </section>
  );
}
