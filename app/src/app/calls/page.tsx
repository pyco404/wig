"use client";
import { createAssociatedTokenAccountIdempotentInstruction } from "@solana/spl-token";
import { PublicKey } from "@solana/web3.js";
import { durationLabel, multiplierOf, wigAta, wigValue } from "@wig/client";
import { useMemo, type ReactNode } from "react";
import { SignInButton } from "@/components/sign-in-button";
import { Avatar, Empty, Notice, Page, SideTag, Wig } from "@/components/ui";
import { useBoost, useHolding, useNow, usePositions, useProgram, useRounds, useSend, useTokens } from "@/lib/chain";
import { pct, share, sol, span } from "@/lib/format";
import { boostPayout, boostWeight, isFinal, movePct, profit, times, winner, winnings } from "@/lib/game";
import type { Epoch, Position, Round, Token } from "@/lib/types";
import { useSession } from "@/lib/session";

/** How a settled call's result came about. */
function Breakdown({ p, r, net, boost, multiplier }: { p: Position; r: Round; net: bigint; boost: bigint; multiplier: number }) {
  const won = winner(r) === p.side;
  const { gross, fee } = winnings(p, r, r.factor);
  const rows: [string, ReactNode][] = [
    ["Price move", pct(movePct(r), 2)],
    ["Move factor", share(r.factor)],
    ...(won
      ? [["Gross win", `+${sol(gross, 4)} SOL`], [`${r.winFeeBps / 100}% fee`, `${fee ? "-" : ""}${sol(fee, 4)} SOL`], ["Net", `+${sol(net, 4)} SOL`]] as [string, ReactNode][]
      : [["At risk", `${sol(p.atRisk, 4)} SOL`], ["You paid", `${sol(-net, 4)} SOL`]] as [string, ReactNode][]),
  ];
  return (
    <dl aria-label="Payout breakdown" className="grid w-full grid-cols-2 gap-x-6 gap-y-2 rounded-[10px] border border-line bg-bg p-3 text-sm sm:grid-cols-3 lg:grid-cols-5">
      {rows.map(([name, value]) => <div key={name}><dt className="text-xs text-muted">{name}</dt><dd className="num">{value}</dd></div>)}
      {won && (
        <div className="col-span-full border-t border-line pt-2">
          <dt className="text-xs text-muted">$WIG boost</dt>
          <dd><span className="num text-accent">{boost > 0n ? <Wig raw={boost} plus compact /> : "–"}</span>{" "}
            <span className="text-xs text-muted">{p.eligible > 0n ? <>Boost based on what you won · <span className="num">{times(multiplier)}</span></> : "No $WIG backed this call"}</span></dd>
        </div>
      )}
    </dl>
  );
}

function Row({ p, r, token, epoch }: { p: Position; r?: Round; token?: Token; epoch?: Epoch }) {
  const { publicKey } = useSession();
  const { ix } = useProgram();
  const holding = useHolding().data;
  const pool = useBoost().data;
  const now = useNow();
  const send = useSend();
  const net = profit(p, r);
  const canClaim = !!r && isFinal(r) && !p.claimed && p.stake + (net ?? 0n) > 0n;
  const won = r ? winner(r) === p.side : p.boostEpoch !== null;
  const boostOpen = won && !p.boostClaimed && p.eligible > 0n && !!epoch?.funded && !epoch.expired && now <= epoch.claimDeadline;
  // What the call reserved, up to what the 24h low is worth now, and the lower multiplier of then and now, like the program.
  const backed = holding && holding.value < p.eligible ? holding.value : p.eligible;
  const multiplier = pool && holding ? Math.min(p.multiplier, multiplierOf(pool.tiers, holding.low, holding.supply)) : p.multiplier;
  const room = (pool?.cap ?? 0n) - (epoch ? holding?.received.get(epoch.id) ?? 0n : 0n);
  const gross = r ? winnings(p, r, r.factor).gross : 0n;
  const boost = boostOpen && pool && r
    ? boostPayout({ win: gross, ratioBps: pool.ratioBps, weight: boostWeight(gross, backed, multiplier), total: epoch.totalWeight, pot: epoch.pot, room, wigPrice: pool.wigPriceRaw, decimals: pool.wigDecimals })
    : 0n;
  const status = !r ? "Settled"
    : r.status === "open" ? (now < r.lockTs ? `Locks in ${span(r.lockTs - now)}` : "Locking…")
    : r.status === "locked" ? (now < r.endTs ? `Ends in ${span(r.endTs - now)}` : "Settling…")
    : r.status === "flat" ? "Flat · refunded" : r.status === "cancelled" ? "Cancelled · refunded" : won ? "Won" : "Lost";
  const key = new PublicKey(p.round);
  const claimBoost = () => {
    const { mint, tokenProgram } = holding!;
    send.mutate([
      // The wallet may have sold everything and closed its $WIG account.
      Promise.resolve(createAssociatedTokenAccountIdempotentInstruction(publicKey!, wigAta(mint, publicKey!, tokenProgram), publicKey!, mint, tokenProgram)),
      ix.claimBoost(publicKey!, key, epoch!.id, mint, tokenProgram),
    ]);
  };
  return (
    <li className="flex flex-wrap items-center gap-x-6 gap-y-3 border-t border-line py-4 first:border-0">
      <div className="flex min-w-44 flex-1 items-center gap-3">
        <Avatar token={token} />
        <div>
          <p className="font-medium">{r ? <>${token?.symbol ?? r.mint.slice(0, 6)} <span className="num text-sm text-muted">· {durationLabel(r.duration)}</span></> : "Archived round"}</p>
          <p className="text-sm text-muted">{now === 0 ? "" : status}</p>
        </div>
      </div>
      <p className="w-20 text-sm"><SideTag side={p.side} /></p>
      <p className="num min-w-36 text-sm"><span className="block">{sol(p.stake)} SOL</span><span className="text-xs text-muted">{sol(p.atRisk)} at risk · {p.risk}%</span></p>
      <p className="num min-w-24 text-right text-sm">
        {net === null ? <span className="text-muted">–</span> : <span className={net > 0n ? "text-up" : net < 0n ? "text-down" : ""}>{net > 0n ? "+" : ""}{sol(net)} SOL</span>}
        {p.boostPaid > 0n && <span className="block text-xs text-accent"><Wig raw={p.boostPaid} plus compact /></span>}
      </p>
      <div className="flex min-w-40 justify-end">
        {canClaim ? (
          <button onClick={() => send.mutate([ix.claim(publicKey!, key, holding?.exists ?? false)])} disabled={send.isPending} className="btn bg-accent font-semibold text-bg">
            {send.isPending ? "Claiming…" : `Claim ${sol(p.stake + net!)} SOL`}
          </button>
        ) : boost > 0n ? (
          <button onClick={() => claimBoost()} disabled={send.isPending}
            className="btn border border-accent font-semibold text-accent">
            {send.isPending ? "Claiming…" : <span>Claim&nbsp;<Wig raw={boost} plus compact /></span>}
          </button>
        ) : p.claimed ? (
          <span className="text-sm text-muted">{boostOpen ? (room > 0n ? "Hold $WIG for 24h to claim boost" : "Boost limit reached") : won && p.eligible > 0n && !p.boostClaimed && !epoch?.funded ? "Boost after epoch ends" : "Claimed"}</span>
        ) : null}
      </div>
      {r && winner(r) && <Breakdown p={p} r={r} net={net!} boost={p.boostPaid || boost} multiplier={multiplier} />}
      {send.isError && <div className="w-full"><Notice error>{send.error.message}</Notice></div>}
    </li>
  );
}

export default function CallsPage() {
  const { publicKey } = useSession();
  const rounds = useRounds().data;
  const positions = usePositions(publicKey ? { user: publicKey.toBase58() } : null);
  const boost = useBoost().data;
  const byKey = useMemo(() => new Map(rounds?.map((r) => [r.key, r])), [rounds]);
  const mints = useMemo(() => (positions.data ?? []).flatMap((p) => byKey.get(p.round)?.mint ?? []), [positions.data, byKey]);
  const { data: tokens } = useTokens(mints);
  const rows = [...(positions.data ?? [])].sort((a, b) => b.placedTs - a.placedTs);
  return (
    <Page title="My calls" intro="Every call you've made. The further it goes, the more you win. 1% of winnings goes to the $WIG boost pot. Claim payouts when a round settles, and boost within 7 days of its epoch being funded. Boost is paid in $WIG, to your wallet.">
      <section className="panel px-4">
        {!publicKey ? (
          <div className="flex flex-col items-center py-8"><Empty>Sign in to see your calls.</Empty><SignInButton /></div>
        ) : rows.length && rounds ? (
          <ul>{rows.map((p) => {
            const r = byKey.get(p.round);
            const epochId = p.boostEpoch ?? r?.boostEpoch;
            return <Row key={p.key} p={p} r={r} token={r && tokens?.get(r.mint)} epoch={boost?.epochs.find((e) => e.id === epochId)} />;
          })}</ul>
        ) : (
          <Empty>{positions.isError ? "Couldn't load your calls. Retrying." : positions.isPending || !rounds ? "Loading…" : "You haven't called anything yet. Pick a token on Rounds."}</Empty>
        )}
      </section>
    </Page>
  );
}
