"use client";
import { useState } from "react";
import { Empty, Page } from "@/components/ui";
import { useLeaderboard } from "@/lib/chain";
import { short } from "@/lib/format";
import { useSession } from "@/lib/session";

const PERIODS = [{ days: 1, label: "24h" }, { days: 7, label: "7 days" }, { days: 0, label: "All time" }];

export default function LeaderboardPage() {
  const me = useSession().publicKey?.toBase58();
  const [days, setDays] = useState(7);
  const board = useLeaderboard(days);
  const rows = board.data;
  return (
    <Page title="Leaderboard" intro="Ranked by profit: SOL back from hits and misses, less what was staked. Refunds, voids and boost don't count.">
      <div role="group" aria-label="Period" className="flex gap-2">
        {PERIODS.map((p) => (
          <button key={p.days} onClick={() => setDays(p.days)} aria-pressed={days === p.days}
            className={`btn text-sm ${days === p.days ? "border border-accent text-accent" : "border border-line text-muted hover:text-ink"}`}>{p.label}</button>
        ))}
      </div>
      <section className="panel overflow-x-auto p-4">
        {rows?.length ? (
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted">
              <tr className="[&>th]:py-2 [&>th]:font-normal"><th className="w-10">#</th><th>Wallet</th><th className="text-right">Profit</th><th className="text-right">Hit rate</th><th className="text-right">Calls</th><th className="text-right">Staked</th></tr>
            </thead>
            <tbody className="num">
              {rows.map((r, i) => (
                <tr key={r.user} className="border-t border-line [&>td]:py-3">
                  <td className="text-muted">{i + 1}</td>
                  <td>{short(r.user)}{r.user === me && <span className="ml-1.5 font-sans text-xs text-accent">you</span>}</td>
                  <td className={`text-right ${r.profit < 0 ? "text-down" : "text-up"}`}>{r.profit > 0 ? "+" : ""}{r.profit.toLocaleString("en-US", { maximumFractionDigits: 3 })} SOL</td>
                  <td className="text-right">{Math.round((r.hits / r.calls) * 100)}%</td>
                  <td className="text-right">{r.calls}</td>
                  <td className="text-right">{r.staked.toLocaleString("en-US", { maximumFractionDigits: 2 })} SOL</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <Empty>{board.isError ? "Couldn't load results. Retrying." : rows ? "No settled calls yet." : "Loading…"}</Empty>
        )}
      </section>
    </Page>
  );
}
