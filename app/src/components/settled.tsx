"use client";
import { durationLabel, FACTOR_ONE, winFee } from "@wig/client";
import { useMemo } from "react";
import { pct, share, sol } from "@/lib/format";
import { isFinal, movePct, other, winner } from "@/lib/game";
import type { Round, Token } from "@/lib/types";
import { Avatar, Empty } from "./ui";

/** Rounds nobody called are left out: nothing happened in them. */
export const settledRounds = (rounds: Round[]) =>
  rounds.filter((r) => isFinal(r) && r.count.up + r.count.down > 0).sort((a, b) => b.settledTs - a.settledTs).slice(0, 12);

export function Settled({ rounds, tokens }: { rounds: Round[]; tokens?: Map<string, Token> }) {
  const cards = useMemo(() => settledRounds(rounds), [rounds]);
  return (
    <section aria-labelledby="settled" className="panel p-4">
      <h2 id="settled" className="text-lg font-bold">Recently settled</h2>
      {cards.length ? (
        <ul className="mt-3 flex gap-3 overflow-x-auto pb-1">
          {cards.map((r) => {
            const t = tokens?.get(r.mint);
            const won = winner(r);
            const pot = won ? (r.atRisk[other(won)] * r.factor) / FACTOR_ONE : 0n;
            return (
              <li key={r.key} className="w-60 shrink-0 rounded-[10px] border border-line bg-bg p-3.5 text-sm">
                <p className="flex items-center gap-2"><Avatar token={t} size={22} /><span className="truncate font-medium">${t?.symbol ?? r.mint.slice(0, 6)}</span><span className="num text-muted">· {durationLabel(r.duration) ?? `${r.duration}s`}</span></p>
                {won ? (
                  <>
                    <p className={`mt-2 font-head text-lg font-bold ${won === "up" ? "text-up" : "text-down"}`}>{won === "up" ? "↑ Up" : "↓ Down"} won <span className="num text-sm">{pct(movePct(r), 2)}</span></p>
                    <p className="mt-0.5 text-muted"><span className="num text-ink">{sol(pot - winFee(pot, r.winFeeBps))} SOL</span> paid to {r.count[won]} caller{r.count[won] === 1 ? "" : "s"}</p>
                    <p className="mt-0.5 text-muted"><span className="num text-ink">{share(r.factor)}</span> of the max win</p>
                  </>
                ) : (
                  <>
                    <p className="mt-2 font-head text-lg font-bold">{r.status === "flat" ? "Flat" : "Cancelled"} · refunded</p>
                    <p className="mt-0.5 text-muted">{r.status === "flat" ? "Price ended where it started" : "Full stakes returned"}</p>
                  </>
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <Empty>Nothing has settled yet.</Empty>
      )}
    </section>
  );
}
