"use client";
import { DURATION_LABELS } from "@wig/client";
import { useNow, usePositions } from "@/lib/chain";
import { short, sol, span, usd } from "@/lib/format";
import type { Round } from "@/lib/types";
import { Empty, SideTag } from "./ui";

const perSol = (mine: bigint, theirs: bigint) => (mine === 0n ? null : Number(theirs) / Number(mine));

export function RoundPanel({ round, symbol, duration, me }: { round: Round | null; symbol: string; duration: number; me: string | null }) {
  const now = useNow();
  const callers = usePositions(round ? { round: round.key } : null);
  const title = `$${symbol} · ${DURATION_LABELS[duration]} round`;
  if (!round) {
    return (
      <section aria-labelledby="round" className="panel p-4 sm:p-5">
        <h2 id="round" className="text-lg font-bold">{title}</h2>
        <Empty>No round is taking calls for this token and expiry. Pick another expiry, or a token from the list.</Empty>
      </section>
    );
  }
  const { up, down } = round.atRisk;
  const total = up + down;
  const upShare = total === 0n ? 50 : (Number(up) / Number(total)) * 100;
  const target = round.status === "open" ? round.lockTs : round.endTs;
  const left = target - now;
  const rows = [...(callers.data ?? [])].sort((a, b) => (b.atRisk > a.atRisk ? 1 : -1));
  const [upPays, downPays] = [perSol(up, down), perSol(down, up)];
  return (
    <section aria-labelledby="round" className="panel p-4 sm:p-5">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <div>
          <h2 id="round" className="text-lg font-bold">{title}</h2>
          <p className="text-sm text-muted">Start TWAP <span className="num text-ink">{round.startPrice ? usd(round.startPrice) : "set when calls close"}</span></p>
        </div>
        <p className="text-sm text-muted">
          {now === 0 ? "" : left > 0 ? (
            <>{round.status === "open" ? "calls close in " : "ends in "}<span className="num text-base text-accent">{span(left)}</span></>
          ) : round.status === "open" ? "Calls closed. Locking…" : "Ended. Settling…"}
        </p>
      </div>
      {/* min-w-max keeps each label readable however lopsided the pool is. */}
      <div className="mt-4 flex h-12 gap-0.5 overflow-hidden rounded-[10px] text-sm font-semibold">
        <div className="flex min-w-max items-center bg-up px-3 whitespace-nowrap text-up-ink" style={{ width: `${upShare}%` }}>↑ Up · <span className="num ml-1">{sol(up)} SOL</span></div>
        <div className="flex min-w-max flex-1 items-center justify-end bg-down px-3 whitespace-nowrap text-white"><span className="num mr-1">{sol(down)} SOL</span> · Down ↓</div>
      </div>
      <dl className="mt-2 flex justify-between gap-4 text-xs text-muted">
        {([["Up", upPays], ["Down", downPays]] as const).map(([name, v]) => (
          <div key={name} className="last:text-right">
            <dt className="inline">{name} pays </dt>
            <dd className="num inline text-ink">{v === null ? "–" : `+${v.toLocaleString("en-US", { maximumFractionDigits: 2 })} SOL`}</dd>
            <span className="hidden sm:inline"> per SOL at risk</span>
          </div>
        ))}
      </dl>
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
      ) : (
        <Empty>{callers.isPending ? "Loading callers…" : callers.isError ? "Couldn't load callers. Retrying." : "No calls yet. Be the first."}</Empty>
      )}
    </section>
  );
}
