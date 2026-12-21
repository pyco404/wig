"use client";
import { durationLabel } from "@wig/client";
import { useNow, usePositions } from "@/lib/chain";
import { pct, short, sol, span, usd } from "@/lib/format";
import { capMoves } from "@/lib/game";
import type { Round, Token } from "@/lib/types";
import { Empty, PadIcon, SideTag } from "./ui";

/** The most one SOL at risk can win, after the win fee. */
const perSol = (mine: bigint, theirs: bigint, feeBps: number) => (mine === 0n ? null : (Number(theirs) / Number(mine)) * (1 - feeBps / 10_000));

type Tab = "open" | "live";

/** "Launched on StonkFun · paired with NVDAx" */
function Origin({ token }: { token?: Token }) {
  if (!token?.launchpad) return null;
  const { launchpad: pad, quote } = token;
  const known = pad.slug !== "other";
  return (
    <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-sm text-muted">
      {known && <><PadIcon pad={pad} /><span>Launched on <a href={pad.url} target="_blank" rel="noreferrer" className="text-ink underline decoration-line underline-offset-4 hover:decoration-ink">{pad.name}</a></span></>}
      {known && quote && <span aria-hidden>·</span>}
      {quote && <span>{known ? "paired" : "Paired"} with <span className="text-ink">{quote.symbol}</span></span>}
    </p>
  );
}

export function RoundPanel({ round, token, symbol, duration, me, tab, onTab, live, onLive }: {
  round: Round | null; token?: Token; symbol: string; duration: number; me: string | null;
  tab: Tab; onTab: (t: Tab) => void; live: Round[]; onLive: (key: string) => void;
}) {
  const now = useNow();
  const callers = usePositions(round && round.count.up + round.count.down > 0 ? { round: round.key } : null);
  const title = `$${symbol} · ${durationLabel(duration)} round`;
  const tabs = (
    <div className="mb-4 space-y-3">
      <div role="group" aria-label="Rounds to show" className="flex gap-2">
        {(["open", "live"] as const).map((t) => (
          <button key={t} onClick={() => onTab(t)} aria-pressed={tab === t}
            className={`btn text-sm ${tab === t ? "border border-accent text-accent" : "border border-line text-muted hover:text-ink"}`}>
            {t === "open" ? "Open for calls" : <>Live <span className="num ml-1.5">{live.length}</span></>}
          </button>
        ))}
      </div>
      {tab === "live" && live.length > 1 && (
        <div role="group" aria-label="Live rounds" className="flex gap-2 overflow-x-auto p-0.5">
          {live.map((r) => (
            <button key={r.key} onClick={() => onLive(r.key)} aria-pressed={r.key === round?.key}
              className={`btn num shrink-0 text-xs ${r.key === round?.key ? "border border-ink text-ink" : "border border-line text-muted hover:text-ink"}`}>
              #{r.id} · {now === 0 ? "" : r.endTs > now ? `${span(r.endTs - now)} left` : "settling"}
            </button>
          ))}
        </div>
      )}
    </div>
  );
  if (!round) {
    return (
      <section aria-labelledby="round" className="panel p-4 sm:p-5">
        {tabs}
        <h2 id="round" className="text-lg font-bold">{title}</h2>
        <Origin token={token} />
        <Empty>
          {tab === "live" ? "No live rounds. A round goes live when its calls close with both sides called."
            : "No round is taking calls for this token and expiry. Pick another expiry, or a token from the list."}
        </Empty>
      </section>
    );
  }
  const { up, down } = round.atRisk;
  const total = up + down;
  const upShare = total === 0n ? 50 : (Number(up) / Number(total)) * 100;
  const target = round.status === "open" ? round.lockTs : round.endTs;
  const left = target - now;
  const called = round.count.up + round.count.down > 0;
  // A refresh after a failure counts as pending again, so isError alone would flip back to "loading" for good.
  const failed = !callers.data && (callers.errorUpdateCount > 0 || callers.failureCount > 0);
  const rows = [...(callers.data ?? [])].sort((a, b) => (b.atRisk > a.atRisk ? 1 : -1));
  const cap = round.maxMoveBps > 0 ? capMoves(round.maxMoveBps) : null;
  const [upPays, downPays] = [perSol(up, down, round.winFeeBps), perSol(down, up, round.winFeeBps)];
  return (
    <section aria-labelledby="round" className="panel p-4 sm:p-5">
      {tabs}
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <div>
          <h2 id="round" className="text-lg font-bold">{title} <span className="num text-sm font-normal text-muted">#{round.id}</span></h2>
          <Origin token={token} />
          <p className="text-sm text-muted">Start TWAP <span className="num text-ink">{round.startPrice ? usd(round.startPrice) : "set when calls close"}</span></p>
          {cap && <p className="text-sm text-muted">Max win at <span className="num text-ink">{pct(cap.up)} / {pct(cap.down)}</span></p>}
        </div>
        <p className="text-sm text-muted">
          {now === 0 ? "" : left > 0 ? (
            <>{round.status === "open" ? "calls close in " : "ends in "}<span className="num text-base text-accent">{span(left)}</span></>
          ) : round.status === "open" ? "Calls closed. Locking…" : "Ended. Settling…"}
        </p>
      </div>
      {/* min-w-max keeps each label readable however lopsided the pool is. */}
      {total === 0n ? (
        <p className="mt-4 grid h-12 place-items-center rounded-[10px] bg-line text-sm font-semibold text-muted">No calls yet — be first</p>
      ) : (
      <div className="mt-4 flex h-12 gap-0.5 overflow-hidden rounded-[10px] text-sm font-semibold">
        <div className="flex min-w-max items-center bg-up px-3 whitespace-nowrap text-up-ink" style={{ width: `${upShare}%` }}>↑ Up · <span className="num ml-1">{sol(up)} SOL</span></div>
        <div className="flex min-w-max flex-1 items-center justify-end bg-down px-3 whitespace-nowrap text-white"><span className="num mr-1">{sol(down)} SOL</span> · Down ↓</div>
      </div>
      )}
      {up > 0n && down > 0n && <dl className="mt-2 flex justify-between gap-4 text-xs text-muted">
        {([["Up", upPays], ["Down", downPays]] as const).map(([name, v]) => (
          <div key={name} className="last:text-right">
            <dt className="inline">{name} pays up to </dt>
            <dd className="num inline text-ink">{v === null ? "–" : `+${v.toLocaleString("en-US", { maximumFractionDigits: 2 })} SOL`}</dd>
            <span className="hidden sm:inline"> per SOL at risk</span>
          </div>
        ))}
      </dl>}
      <h3 className="mt-6 mb-1 text-sm font-medium text-muted">Callers</h3>
      {rows.length ? (
        <div className="max-h-80 overflow-auto">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-panel text-left text-xs text-muted">
              <tr className="[&>th]:py-2 [&>th]:font-normal"><th>Wallet</th><th>Call</th><th className="text-right">Stake</th><th className="text-right">At risk · %</th></tr>
            </thead>
            <tbody>
              {rows.map((p) => (
                <tr key={p.key} className="border-t border-line [&>td]:py-2.5">
                  <td className="num">{short(p.user)}{p.user === me && <span className="ml-1.5 font-sans text-xs text-accent">you</span>}</td>
                  <td><SideTag side={p.side} /></td>
                  <td className="num text-right">{sol(p.stake)}</td>
                  <td className="num text-right">{sol(p.atRisk)} · {p.risk}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : !called || callers.data ? <Empty>No callers yet</Empty>
          : failed ? (
            <div role="alert" className="flex flex-col items-center gap-3 px-4 py-6 text-center text-sm text-muted">
              Couldn&apos;t load callers. The Solana network connection is busy or offline.
              <button onClick={() => callers.refetch()} className="btn border border-line text-ink hover:border-muted">Try again</button>
            </div>
          ) : <Empty>Loading callers…</Empty>}
    </section>
  );
}
