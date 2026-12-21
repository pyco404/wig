"use client";
import { PublicKey } from "@solana/web3.js";
import { atRiskOf, estimateWin, winFee, type SideName } from "@wig/client";
import { useState } from "react";
import { useBalance, useBoost, useNow, usePositions, useProgram, useSend, useHolding } from "@/lib/chain";
import { parseSol, sol } from "@/lib/format";
import { boostPayout, other, winnings } from "@/lib/game";
import type { Round } from "@/lib/types";
import { SignInButton } from "./sign-in-button";
import { FeeNote, Notice, SideTag, Wig } from "./ui";
import { useSession } from "@/lib/session";

const min = (a: bigint, b: bigint) => (a < b ? a : b);

export function CallPanel({ round, symbol, sheet = false }: { round: Round | null; symbol: string; sheet?: boolean }) {
  const { publicKey } = useSession();
  const { ix } = useProgram();
  const now = useNow();
  const boostQuery = useBoost();
  const boost = boostQuery.data;
  const holdingQuery = useHolding();
  const holding = holdingQuery.data;
  const balance = useBalance().data;
  const send = useSend();
  const [side, setSide] = useState<SideName>("up");
  const [text, setText] = useState("1");
  const [risk, setRisk] = useState(25);
  const mine = usePositions(round && publicKey ? { round: round.key } : null).data?.find((p) => p.user === publicKey?.toBase58());

  const stake = parseSol(text);
  const atRisk = stake ? atRiskOf(stake, risk) : 0n;
  const gross = round ? estimateWin(atRisk, round.atRisk[side], round.atRisk[other(side)]) : 0n;
  const win = gross - winFee(gross, round?.winFeeBps ?? 0);
  // Assumes this round settles in the current epoch, with nothing else added before then.
  const eligible = min(atRisk, holding?.free ?? 0n);
  const counted = (boost?.epoch.totalAtRisk ?? 0n) + (round ? round.atRisk.up + round.atRisk.down : 0n) + atRisk;
  const boostEst = boost
    ? boostPayout({ eligible, total: counted, pot: boost.pot, room: boost.cap, wigPrice: boost.wigPriceRaw, decimals: boost.wigDecimals })
    : 0n;

  const open = round?.status === "open" && now < round.lockTs;
  const tooMuch = stake !== null && balance !== undefined && stake > balance;
  const name = side === "up" ? "Up" : "Down";
  const submit = () => {
    if (!round || !publicKey || !stake || !holding) return;
    send.mutate([ix.placeCall(publicKey, new PublicKey(round.key), side, stake, risk, holding?.exists ?? false)]);
  };

  return (
    <section aria-labelledby="your-call" className={sheet ? "space-y-4 px-4 pb-4" : "panel h-fit space-y-5 p-4 sm:p-5 lg:sticky lg:top-4"}>
      <h2 id="your-call" className={sheet ? "sr-only" : "text-lg font-bold"}>Your call</h2>
      {mine ? (
        <div className="space-y-3">
          <dl className="divide-y divide-line rounded-[10px] border border-line px-3 text-sm [&>div]:flex [&>div]:justify-between [&>div]:py-3">
            <div><dt className="text-muted">You called</dt><dd><SideTag side={mine.side} /></dd></div>
            <div><dt className="text-muted">Stake</dt><dd className="num">{sol(mine.stake)} SOL</dd></div>
            <div><dt className="text-muted">At risk</dt><dd className="num">{sol(mine.atRisk)} SOL · {mine.risk}%</dd></div>
            <div><dt className="text-muted">If right</dt><dd className="num text-up">+{sol(winnings(mine, round!).net)} SOL</dd></div>
          </dl>
          <FeeNote bps={round?.winFeeBps} />
          <p className="text-sm text-muted">One call per wallet per round. Claim from My calls once it settles.</p>
          {send.isSuccess && <Notice>Call placed.</Notice>}
        </div>
      ) : (
        <>
          <div role="group" aria-label="Direction" className="grid grid-cols-2 gap-2">
            {(["up", "down"] as const).map((s) => (
              <button key={s} onClick={() => setSide(s)} aria-pressed={side === s}
                className={`btn min-h-16 font-head text-xl font-bold ${side !== s ? "border border-line text-muted hover:text-ink" : s === "up" ? "bg-up text-up-ink" : "bg-down text-white"}`}>
                {s === "up" ? "↑ Up" : "↓ Down"}
              </button>
            ))}
          </div>
          <div>
            <div className="mb-1.5 flex justify-between text-sm">
              <label htmlFor="stake" className="text-muted">Stake</label>
              {balance !== undefined && <span className="num text-xs text-muted">{sol(balance)} SOL available</span>}
            </div>
            <div className="flex items-center rounded-[10px] border border-line bg-bg focus-within:border-accent">
              <input id="stake" inputMode="decimal" autoComplete="off" value={text} onChange={(e) => setText(e.target.value.replace(",", "."))}
                aria-invalid={text !== "" && (stake === null || tooMuch)} aria-describedby="stake-error"
                className="num min-h-12 w-full bg-transparent px-3 text-lg outline-none" />
              <span className="pr-3 text-sm text-muted">SOL</span>
            </div>
            <p id="stake-error" className="mt-1 text-xs text-down empty:hidden">
              {text !== "" && stake === null ? "Enter an amount above 0, with up to 9 decimals." : tooMuch ? "That's more than your balance." : ""}
            </p>
          </div>
          <div>
            <div className="flex justify-between text-sm">
              <label htmlFor="risk" className="text-muted">Risk</label>
              <output htmlFor="risk" className="num">{risk}%</output>
            </div>
            <input id="risk" type="range" min={5} max={100} step={5} value={risk} onChange={(e) => setRisk(+e.target.value)}
              aria-valuetext={`${risk}% of stake`} className="risk" style={{ ["--fill" as string]: `${((risk - 5) / 95) * 100}%` }} />
            <div className="grid grid-cols-5 gap-2">
              {[5, 25, 50, 75, 100].map((r) => (
                <button key={r} onClick={() => setRisk(r)} aria-pressed={risk === r}
                  className={`btn num rounded-full px-0 text-sm ${risk === r ? "border border-accent text-accent" : "border border-line text-muted hover:text-ink"}`}>{r}%</button>
              ))}
            </div>
          </div>
          <dl className="space-y-2.5 rounded-[10px] border border-line bg-bg p-3.5 text-sm [&>div]:flex [&>div]:justify-between [&_dd]:font-mono [&_dt]:text-muted">
            <div><dt>At risk</dt><dd>{sol(atRisk)} SOL</dd></div>
            <div><dt>If right</dt><dd className="text-up">+{sol(win)} SOL</dd></div>
            <div className="flex-wrap gap-x-3"><dt>+ $WIG boost (est.)</dt><dd className="ml-auto text-accent"><Wig raw={boostEst} plus compact /></dd></div>
            <div><dt>If wrong you keep</dt><dd>{sol((stake ?? 0n) - atRisk)} SOL</dd></div>
          </dl>
          <FeeNote bps={round?.winFeeBps} />
          <p className="text-xs text-muted">Boost applies up to the $WIG you've held for 24h. Flat price or empty other side = full refund.</p>
          <div className={sheet ? "sticky bottom-0 bg-panel py-2" : ""}>
            {publicKey ? (
              <button onClick={submit} disabled={!open || !stake || atRisk === 0n || tooMuch || !holding || send.isPending}
                className="btn min-h-13 w-full bg-accent font-head text-lg font-bold text-bg hover:bg-accent/90">
                {send.isPending ? "Confirming…" : !round ? "No open round" : !open ? "Calls closed" : `Call ${name} on $${symbol}`}
              </button>
            ) : (
              <SignInButton className="min-h-13 w-full text-lg" />
            )}
          </div>
          {publicKey && !holding && (boostQuery.isError || holdingQuery.isError) && (
            <Notice error>Couldn&apos;t load your $WIG, so calling is paused to protect your boost. Retrying.</Notice>
          )}
          {send.isError && <Notice error>{send.error.message}</Notice>}
        </>
      )}
    </section>
  );
}
