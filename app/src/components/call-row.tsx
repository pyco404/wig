"use client";
import { createAssociatedTokenAccountIdempotentInstruction } from "@solana/spl-token";
import { PublicKey } from "@solana/web3.js";
import { durationLabel, multiplierOf, wigAta } from "@wig/client";
import { useRef, useState } from "react";
import { useBoost, useHolding, useNow, useProgram, useSend } from "@/lib/chain";
import { pct, sol, span, usd } from "@/lib/format";
import { boostPayout, boostWeight, clock, profit, progress, times } from "@/lib/game";
import { useSession } from "@/lib/session";
import type { Call, Epoch, Token } from "@/lib/types";
import { Avatar, Notice, Wig } from "./ui";

const STATUS: Record<Call["status"], string> = { open: "", hit: "Hit", miss: "Missed", refunded: "Refunded: price data went missing", void: "Voided: you traded the token" };

/** "↑ Up to $0.0₅1234 (+25%) in 4h" */
export const callName = (c: Call) =>
  `${c.side === "up" ? "↑ Up" : "↓ Down"} to ${usd(c.target)} (${pct((c.target / c.entry - 1) * 100, 1)}) in ${durationLabel(c.deadlineTs - c.placedTs)}`;

export function CallRow({ c, token, epoch }: { c: Call; token?: Token; epoch?: Epoch }) {
  const { publicKey } = useSession();
  const { ix } = useProgram();
  const holding = useHolding().data;
  const pool = useBoost().data;
  const now = useNow();
  const send = useSend();
  const card = useRef<HTMLDialogElement>(null);
  const symbol = token?.symbol ?? c.mint.slice(0, 6);
  const net = profit(c);
  const open = c.status === "open";
  const price = token?.price ?? null;
  const done = open ? progress(c, price) : c.status === "hit" ? 1 : progress(c, price);
  const left = c.deadlineTs - now;

  // Boost on a hit, while its epoch's pot can be claimed. Mirrors claim_boost.
  const boostOpen = c.status === "hit" && c.onChain && !c.boostClaimed && c.eligible > 0n && !c.released && !!epoch?.funded && !epoch.expired && now <= epoch.claimDeadline;
  const backed = holding && holding.value < c.eligible ? holding.value : c.eligible;
  const multiplier = pool && holding ? Math.min(c.boostMultiplier, multiplierOf(pool.tiers, holding.low, holding.supply)) : c.boostMultiplier;
  const room = (pool?.cap ?? 0n) - (epoch ? holding?.received.get(epoch.id) ?? 0n : 0n);
  const boost = boostOpen && pool && epoch
    ? boostPayout({ win: c.payout, ratioBps: pool.ratioBps, weight: boostWeight(c.payout, backed, multiplier), total: epoch.totalWeight, pot: epoch.pot, room, wigPrice: pool.wigPriceRaw, decimals: pool.wigDecimals })
    : 0n;
  const claimBoost = () => {
    const { mint, tokenProgram } = holding!;
    send.mutate([
      // The wallet may have sold everything and closed its $WIG account.
      Promise.resolve(createAssociatedTokenAccountIdempotentInstruction(publicKey!, wigAta(mint, publicKey!, tokenProgram), publicKey!, mint, tokenProgram)),
      ix.claimBoost(publicKey!, new PublicKey(c.key), epoch!.id, mint, tokenProgram),
    ]);
  };

  return (
    <li className="space-y-3 border-t border-line py-4 first:border-0">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <div className="flex min-w-52 flex-1 items-center gap-3">
          <Avatar token={token} />
          <div className="min-w-0">
            <p className="font-medium">${symbol} <span className={`text-sm ${c.side === "up" ? "text-up" : "text-down"}`}>{callName(c)}</span></p>
            <p className="text-sm text-muted">
              {now === 0 ? "" : open ? (left > 0 ? <>Ends in <span className="num text-ink">{span(left)}</span> · by {clock(c.deadlineTs)}</> : "Deadline passed. Settling…")
                : c.status === "hit" && c.hitTs ? `Hit at ${clock(c.hitTs)}` : STATUS[c.status]}
            </p>
          </div>
        </div>
        <p className="num min-w-36 text-sm"><span className="block">{sol(c.stake)} SOL · {c.multiplier.toFixed(2)}×</span><span className="text-xs text-muted">{sol(c.atRisk)} at risk · {Math.round(c.chance * 100)}% chance</span></p>
        <p className="num min-w-28 text-right text-sm">
          {net === null ? <span className="text-xs text-muted">Hit pays <span className="text-up">+{sol(c.payout - c.atRisk)}</span></span>
            : <span className={net > 0n ? "text-up" : net < 0n ? "text-down" : ""}>{net > 0n ? "+" : ""}{sol(net)} SOL</span>}
          {c.boostPaid > 0n && <span className="block text-xs text-accent"><Wig raw={c.boostPaid} plus compact /></span>}
        </p>
        <div className="flex min-w-32 justify-end gap-2">
          {boost > 0n ? (
            <button onClick={claimBoost} disabled={send.isPending} className="btn border border-accent font-semibold text-accent">
              {send.isPending ? "Claiming…" : <span>Claim&nbsp;<Wig raw={boost} plus compact /></span>}
            </button>
          ) : c.status === "hit" && c.eligible > 0n && !c.boostClaimed && !c.released ? (
            <span className="text-sm text-muted">{!epoch?.funded ? "Boost after the epoch ends" : room > 0n ? "Hold $WIG for 24h to claim boost" : "Boost limit reached"}</span>
          ) : null}
          {(open || c.status === "hit") && (
            <button onClick={() => card.current?.showModal()} className="btn border border-line text-sm text-muted hover:text-ink">Share</button>
          )}
        </div>
      </div>
      {(open || c.status === "hit" || c.status === "miss") && (
        <div>
          <div role="progressbar" aria-label={`How far ${symbol} has gone towards the target`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(done * 100)}
            className="h-2 overflow-hidden rounded-full bg-line">
            <div className={`h-full rounded-full ${c.side === "up" ? "bg-up" : "bg-down"}`} style={{ width: `${done * 100}%` }} />
          </div>
          <div className="num mt-1 flex justify-between text-xs text-muted">
            <span>Entry {usd(c.entry)}</span>{open && price !== null && <span>Now {usd(price)}</span>}<span>Target {usd(c.target)}</span>
          </div>
        </div>
      )}
      {send.isError && <Notice error>{send.error.message}</Notice>}
      <ShareCard dialog={card} c={c} symbol={symbol} token={token} />
    </li>
  );
}

/** A card to screenshot or post: the call, its odds, and how it ended. */
function ShareCard({ dialog, c, symbol, token }: { dialog: React.RefObject<HTMLDialogElement | null>; c: Call; symbol: string; token?: Token }) {
  const [copied, setCopied] = useState(false);
  const hit = c.status === "hit";
  const text = hit
    ? `Called $${symbol} ${c.side === "up" ? "up" : "down"} to ${usd(c.target)} in ${durationLabel(c.deadlineTs - c.placedTs)} and hit it. ${c.multiplier.toFixed(2)}× on wig.fun`
    : `Calling $${symbol} ${c.side === "up" ? "up" : "down"} to ${usd(c.target)} by ${clock(c.deadlineTs)}. ${Math.round(c.chance * 100)}% chance, ${c.multiplier.toFixed(2)}× if it hits. wig.fun`;
  const site = typeof location === "undefined" ? "https://trywig.fun" : location.origin;
  return (
    <dialog ref={dialog} aria-label="Share your call" onClick={(e) => e.target === e.currentTarget && dialog.current?.close()}
      className="m-auto w-[min(420px,calc(100vw-32px))] rounded-panel border border-line bg-panel p-0 text-ink backdrop:bg-black/70">
      <div className="space-y-4 p-4">
        <div className="space-y-3 rounded-[14px] border border-line bg-bg p-5">
          <p className="flex items-center gap-2 text-sm text-muted"><Avatar token={token} size={28} /><span className="font-head text-lg font-bold text-ink">${symbol}</span><span className="ml-auto font-head font-bold text-accent">wig.fun</span></p>
          <p className={`font-head text-2xl font-bold ${c.side === "up" ? "text-up" : "text-down"}`}>{callName(c)}</p>
          <p className="num flex gap-4 text-sm">
            <span><span className="block text-xs text-muted">Chance</span>{Math.round(c.chance * 100)}%</span>
            <span><span className="block text-xs text-muted">Win</span>{c.multiplier.toFixed(2)}×</span>
            <span><span className="block text-xs text-muted">{hit ? "Result" : "Deadline"}</span>{hit ? <span className="text-up">Hit {times(Math.round(c.multiplier * 100))}</span> : clock(c.deadlineTs)}</span>
          </p>
        </div>
        <div className="flex gap-2">
          <a href={`https://x.com/intent/post?text=${encodeURIComponent(text)}&url=${encodeURIComponent(site)}`} target="_blank" rel="noreferrer"
            className="btn flex-1 bg-accent text-center font-semibold text-bg">Post on X</a>
          <button onClick={() => navigator.clipboard.writeText(`${text} ${site}`).then(() => setCopied(true))} className="btn flex-1 border border-line">{copied ? "Copied" : "Copy text"}</button>
          <button onClick={() => dialog.current?.close()} aria-label="Close" className="btn text-muted hover:text-ink">✕</button>
        </div>
      </div>
    </dialog>
  );
}
