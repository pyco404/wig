"use client";
import { useWallet } from "@solana/wallet-adapter-react";
import { useMemo } from "react";
import { Empty, Page } from "@/components/ui";
import { usePositions, useRounds } from "@/lib/chain";
import { short, sol } from "@/lib/format";
import { profit, winner } from "@/lib/game";

export default function LeaderboardPage() {
  const me = useWallet().publicKey?.toBase58();
  const rounds = useRounds();
  const positions = usePositions("all");
  const rows = useMemo(() => {
    if (!rounds.data || !positions.data) return null;
    const byKey = new Map(rounds.data.map((r) => [r.key, r]));
    const users = new Map<string, { net: bigint; wins: number; calls: number }>();
    for (const p of positions.data) {
      const r = byKey.get(p.round);
      const net = profit(p, r);
      // Refunds are not wins or losses.
      if (net === null || (r ? !winner(r) : net === 0n)) continue;
      const u = users.get(p.user) ?? { net: 0n, wins: 0, calls: 0 };
      const won = r ? winner(r) === p.side : net > 0n;
      users.set(p.user, { net: u.net + net, wins: u.wins + (won ? 1 : 0), calls: u.calls + 1 });
    }
    return [...users].map(([user, u]) => ({ user, ...u })).sort((a, b) => (b.net > a.net ? 1 : b.net < a.net ? -1 : 0)).slice(0, 100);
  }, [rounds.data, positions.data]);

  return (
    <Page title="Leaderboard" intro="Ranked by net SOL won: winnings minus at-risk lost, across settled rounds. Refunds and boost don't count.">
      <section className="panel overflow-x-auto p-4">
        {rows?.length ? (
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted">
              <tr className="[&>th]:py-2 [&>th]:font-normal"><th className="w-10">#</th><th>Wallet</th><th className="text-right">Net SOL</th><th className="text-right">Win rate</th><th className="text-right">Calls</th></tr>
            </thead>
            <tbody className="num">
              {rows.map((r, i) => (
                <tr key={r.user} className="border-t border-line [&>td]:py-3">
                  <td className="text-muted">{i + 1}</td>
                  <td>{short(r.user)}{r.user === me && <span className="ml-1.5 font-sans text-xs text-accent">you</span>}</td>
                  <td className={`text-right ${r.net < 0n ? "text-down" : "text-up"}`}>{r.net > 0n ? "+" : ""}{sol(r.net)}</td>
                  <td className="text-right">{Math.round((r.wins / r.calls) * 100)}%</td>
                  <td className="text-right">{r.calls}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <Empty>{rounds.isError || positions.isError ? "Couldn't load results. Retrying." : rows ? "No settled calls yet." : "Loading…"}</Empty>
        )}
      </section>
    </Page>
  );
}
