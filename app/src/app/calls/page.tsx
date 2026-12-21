"use client";
import { useWallet } from "@solana/wallet-adapter-react";
import { PublicKey } from "@solana/web3.js";
import { DURATION_LABELS } from "@wig/client";
import { useMemo } from "react";
import { ConnectButton } from "@/components/header";
import { Avatar, Empty, Notice, Page, SideTag, Wig } from "@/components/ui";
import { useBoost, useNow, usePositions, useProgram, useRounds, useSend, useTokens, useStake } from "@/lib/chain";
import { sol, span } from "@/lib/format";
import { boostPayout, isFinal, profit, winner } from "@/lib/game";
import type { Epoch, Position, Round, Token } from "@/lib/types";

function Row({ p, r, token, epoch }: { p: Position; r?: Round; token?: Token; epoch?: Epoch }) {
  const { publicKey } = useWallet();
  const { ix } = useProgram();
  const stake = useStake().data;
  const pool = useBoost().data;
  const now = useNow();
  const send = useSend();
  const net = profit(p, r);
  const canClaim = !!r && isFinal(r) && !p.claimed && p.stake + (net ?? 0n) > 0n;
  const won = r ? winner(r) === p.side : p.boostEpoch !== null;
  const boostOpen = won && !p.boostClaimed && p.eligible > 0n && !!epoch?.funded && !epoch.expired && now <= epoch.claimDeadline;
  const backed = stake && stake.value < p.eligible ? stake.value : p.eligible;
  const room = (pool?.cap ?? 0n) - (epoch ? stake?.received.get(epoch.id) ?? 0n : 0n);
  const boost = boostOpen && pool
    ? boostPayout({ eligible: backed, total: epoch.totalAtRisk, pot: epoch.pot, room, wigPrice: pool.wigPriceRaw, decimals: pool.wigDecimals })
    : 0n;
  const status = !r ? "Settled"
    : r.status === "open" ? (now < r.lockTs ? `Locks in ${span(r.lockTs - now)}` : "Locking…")
    : r.status === "locked" ? (now < r.endTs ? `Ends in ${span(r.endTs - now)}` : "Settling…")
    : r.status === "flat" ? "Flat · refunded" : r.status === "cancelled" ? "Cancelled · refunded" : won ? "Won" : "Lost";
  const key = new PublicKey(p.round);
  return (
    <li className="flex flex-wrap items-center gap-x-6 gap-y-3 border-t border-line py-4 first:border-0">
      <div className="flex min-w-44 flex-1 items-center gap-3">
        <Avatar token={token} />
        <div>
          <p className="font-medium">{r ? <>${token?.symbol ?? r.mint.slice(0, 6)} <span className="num text-sm text-muted">· {DURATION_LABELS[r.duration]}</span></> : "Archived round"}</p>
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
          <button onClick={() => send.mutate([ix.claim(publicKey!, key, stake?.exists ?? false)])} disabled={send.isPending || !stake} className="btn bg-accent font-semibold text-bg">
            {send.isPending ? "Claiming…" : `Claim ${sol(p.stake + net!)} SOL`}
          </button>
        ) : boost > 0n ? (
          <button onClick={() => send.mutate([ix.claimBoost(publicKey!, key, epoch!.id, stake!.mint, stake!.tokenProgram)])} disabled={send.isPending}
            className="btn border border-accent font-semibold text-accent">
            {send.isPending ? "Claiming…" : <span>Claim&nbsp;<Wig raw={boost} plus compact /></span>}
          </button>
        ) : p.claimed ? (
          <span className="text-sm text-muted">{boostOpen ? (room > 0n ? "Stake $WIG to claim boost" : "Boost limit reached") : won && p.eligible > 0n && !p.boostClaimed && !epoch?.funded ? "Boost after epoch ends" : "Claimed"}</span>
        ) : null}
      </div>
      {send.isError && <div className="w-full"><Notice error>{send.error.message}</Notice></div>}
    </li>
  );
}

export default function CallsPage() {
  const { publicKey } = useWallet();
  const rounds = useRounds().data;
  const positions = usePositions(publicKey ? { user: publicKey.toBase58() } : null);
  const boost = useBoost().data;
  const byKey = useMemo(() => new Map(rounds?.map((r) => [r.key, r])), [rounds]);
  const mints = useMemo(() => (positions.data ?? []).flatMap((p) => byKey.get(p.round)?.mint ?? []), [positions.data, byKey]);
  const { data: tokens } = useTokens(mints);
  const rows = [...(positions.data ?? [])].sort((a, b) => b.placedTs - a.placedTs);
  return (
    <Page title="My calls" intro="Every call you've made. Claim payouts when a round settles, and boost within 7 days of its epoch being funded. Boost is paid in $WIG, straight into your stake.">
      <section className="panel px-4">
        {!publicKey ? (
          <div className="flex flex-col items-center py-8"><Empty>Connect the wallet you call with.</Empty><ConnectButton /></div>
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
