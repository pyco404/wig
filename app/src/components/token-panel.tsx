"use client";
import { useChart } from "@/lib/chain";
import { age, compactUsd, pct, usd } from "@/lib/format";
import type { Token } from "@/lib/types";
import { type Level, PriceChart } from "./chart";
import { Avatar, Empty, PadIcon } from "./ui";

/** "Launched on StonkFun · paired with NVDAx" */
function Origin({ token }: { token?: Token }) {
  if (!token?.launchpad) return null;
  const { launchpad: pad, quote } = token;
  const known = pad.slug !== "other";
  return (
    <p className="mt-1 flex flex-wrap items-center gap-x-1.5 text-sm text-muted">
      {known && <><PadIcon pad={pad} /><span>Launched on <a href={pad.url} target="_blank" rel="noreferrer" className="text-ink underline decoration-line underline-offset-4 hover:decoration-ink">{pad.name}</a></span></>}
      {known && quote && <span aria-hidden>·</span>}
      {quote && <span>{known ? "paired" : "Paired"} with <span className="text-ink">{quote.symbol}</span></span>}
    </p>
  );
}

/** The token, its chart over about twice the chosen deadline, and the target being picked. */
export function TokenPanel({ mint, token, hours, levels }: { mint: string; token?: Token; hours: number; levels: Level[] }) {
  const chart = useChart(mint, hours * 3600);
  const symbol = token?.symbol ?? `${mint.slice(0, 6)}…`;
  return (
    <section aria-label={`${symbol} price`} id="token" className="panel scroll-mt-4 p-4 sm:p-5">
      <div className="flex items-center gap-2 text-sm text-muted">
        <Avatar token={token} size={24} />
        {token?.category === "majors" ? <span>{token.name}</span> : <span className="num">{age(token?.createdAt ?? null)} old · {compactUsd(token?.liquidity ?? null)} liquidity</span>}
      </div>
      {token && !token.liquid && <p className="mt-2 text-sm text-muted">Below the liquidity minimum, so it can&apos;t be called right now.</p>}
      <h1 className="mt-2 text-2xl font-bold break-words sm:text-4xl">
        <span className="text-accent">${symbol}</span> where&apos;s it going?
      </h1>
      <Origin token={token} />
      <p className="num mt-2 flex items-baseline gap-3">
        <span className="text-xl">{usd(token?.price ?? null)}</span>
        <span className={(token?.change24h ?? 0) < 0 ? "text-down" : "text-up"}>{pct(token?.change24h ?? null)}</span>
        <span className="font-sans text-sm text-muted">24h</span>
      </p>
      <div className="mt-4 min-h-60">
        {chart.data?.length ? (
          <PriceChart key={`${mint}${hours}`} points={chart.data} symbol={symbol} levels={levels} />
        ) : (
          <div className="grid h-60 place-items-center">
            <Empty>{chart.isPending ? "Loading chart…" : chart.isError ? "Chart data is unavailable right now. Calls still work." : "No price history for this token yet."}</Empty>
          </div>
        )}
      </div>
    </section>
  );
}
