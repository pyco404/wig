"use client";
import { DURATION_LABELS, DURATIONS } from "@wig/client";
import { useChart } from "@/lib/chain";
import { age, compactUsd, pct, usd } from "@/lib/format";
import type { Round, Token } from "@/lib/types";
import { PriceChart } from "./chart";
import { Avatar, Empty } from "./ui";

/** The 15s expiry only exists in the short-rounds build used on localnet. */
const TABS: number[] = process.env.NEXT_PUBLIC_CLUSTER === "localnet" ? [15, ...DURATIONS] : [...DURATIONS];

export function TokenPanel({ mint, token, round, duration, onDuration }: {
  mint: string; token?: Token; round: Round | null; duration: number; onDuration: (d: number) => void;
}) {
  const chart = useChart(mint, duration);
  const symbol = token?.symbol ?? `${mint.slice(0, 6)}…`;
  return (
    <section aria-label={`${symbol} price`} id="token" className="panel scroll-mt-4 p-4 sm:p-5">
      <div className="flex items-center gap-2 text-sm text-muted">
        <Avatar token={token} size={24} />
        {token?.category === "majors" ? <span>{token.name}</span> : <span className="num">{age(token?.createdAt ?? null)} old · {compactUsd(token?.liquidity ?? null)} liquidity</span>}
      </div>
      {token && !token.liquid && <p className="mt-2 text-sm text-muted">Below the liquidity minimum, so it gets no new rounds. Rounds already running will finish.</p>}
      <h1 className="mt-2 text-2xl font-bold break-words sm:text-4xl">
        <span className="text-accent">${symbol}</span> where&apos;s it going?
      </h1>
      <p className="num mt-2 flex items-baseline gap-3">
        <span className="text-xl">{usd(token?.price ?? null)}</span>
        <span className={(token?.change24h ?? 0) < 0 ? "text-down" : "text-up"}>{pct(token?.change24h ?? null)}</span>
        <span className="font-sans text-sm text-muted">24h</span>
      </p>
      <div className="mt-4 min-h-60">
        {chart.data?.length ? (
          <PriceChart key={`${mint}${duration}`} points={chart.data} symbol={symbol} startPrice={round?.startPrice || null} />
        ) : (
          <div className="grid h-60 place-items-center">
            <Empty>{chart.isPending ? "Loading chart…" : chart.isError ? "Chart data is unavailable right now. Rounds still work." : "No price history for this token yet."}</Empty>
          </div>
        )}
      </div>
      <div role="group" aria-label="Expiry" className="mt-4 grid auto-cols-fr grid-flow-col gap-2">
        {TABS.map((d) => (
          <button key={d} onClick={() => onDuration(d)} aria-pressed={d === duration}
            className={`btn num px-0 text-sm ${d === duration ? "bg-accent font-bold text-bg" : "border border-line text-muted hover:text-ink"}`}>
            {DURATION_LABELS[d]}
          </button>
        ))}
      </div>
    </section>
  );
}
