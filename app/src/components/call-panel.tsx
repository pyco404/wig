"use client";
import { Transaction } from "@solana/web3.js";
import { DEADLINE_HOURS, type SideName } from "@wig/client";
import { useState } from "react";
import { keeper, useBalance, useHolding, useNow, useOdds, useSend } from "@/lib/chain";
import { parseSol, pct, sol, usd } from "@/lib/format";
import { between, clock, outcomes, times } from "@/lib/game";
import { useSession } from "@/lib/session";
import { SignInButton } from "./sign-in-button";
import { Notice } from "./ui";

/** What the slip is set to. `at`: the slider, from 0 (closest target) to the last of the keeper's points. */
export type Pick = { side: SideName; hours: number; at: number };

type Quoted = { transaction: string; lastValidBlockHeight: number; quote: { multiplier: number; chance: number; target: number } };

export function CallPanel({ mint, symbol, pick, onPick, sheet = false }: {
  mint: string; symbol: string; pick: Pick; onPick: (p: Pick) => void; sheet?: boolean;
}) {
  const { publicKey } = useSession();
  const now = useNow();
  const odds = useOdds(mint);
  const holding = useHolding().data;
  const balance = useBalance().data;
  const send = useSend();
  const [text, setText] = useState("0.1");
  const [risk, setRisk] = useState(50);
  const [placed, setPlaced] = useState<Quoted["quote"] | null>(null);

  const points = odds.data?.curves[pick.side][pick.hours] ?? [];
  const at = Math.min(pick.at, Math.max(0, points.length - 1));
  const point = points.length ? between(points, at) : null;
  const stake = parseSol(text);
  const result = point && stake ? outcomes(stake, risk, point.multiplier) : null;
  // The largest stake at this risk the vault and the pool can pay out on.
  const maxStake = point ? (point.maxPayoutLamports * 10_000n * 100n) / BigInt(Math.max(1, Math.floor(point.multiplier * 10_000))) / BigInt(risk) : null;
  const tooMuch = stake !== null && balance !== undefined && stake > balance;
  const tooBig = stake !== null && maxStake !== null && stake > maxStake;
  const deadline = now ? now + pick.hours * 3600 : 0;
  const move = point && odds.data ? (point.target / odds.data.entry - 1) * 100 : null;

  const submit = () => {
    if (!publicKey || !stake || !point) return;
    setPlaced(null);
    send.mutate(async () => {
      const q = await keeper<Quoted>("quote", {
        method: "POST",
        body: JSON.stringify({ user: publicKey.toBase58(), mint, side: pick.side, hours: pick.hours, target: point.target, stake: stake.toString(), risk }),
      });
      setPlaced(q.quote);
      return { tx: Transaction.from(Uint8Array.from(atob(q.transaction), (c) => c.charCodeAt(0))), lastValidBlockHeight: q.lastValidBlockHeight };
    }, { onError: () => setPlaced(null) });
  };

  return (
    <section aria-labelledby="your-call" className={sheet ? "space-y-4 px-4 pb-4" : "panel h-fit space-y-5 p-4 sm:p-5 lg:sticky lg:top-4"}>
      <h2 id="your-call" className={sheet ? "sr-only" : "text-lg font-bold"}>Call your shot</h2>
      <div role="group" aria-label="Direction" className="grid grid-cols-2 gap-2">
        {(["up", "down"] as const).map((s) => (
          <button key={s} onClick={() => onPick({ ...pick, side: s, at: 0 })} aria-pressed={pick.side === s}
            className={`btn min-h-14 font-head text-xl font-bold ${pick.side !== s ? "border border-line text-muted hover:text-ink" : s === "up" ? "bg-up text-up-ink" : "bg-down text-white"}`}>
            {s === "up" ? "↑ Up to" : "↓ Down to"}
          </button>
        ))}
      </div>
      <div role="group" aria-label="Deadline" className="grid grid-cols-6 gap-1.5">
        {DEADLINE_HOURS.map((h) => {
          const none = !!odds.data && !odds.data.curves[pick.side][h]?.length;
          return (
            <button key={h} onClick={() => onPick({ ...pick, hours: h, at: 0 })} aria-pressed={pick.hours === h} disabled={none}
              className={`btn num rounded-full px-0 text-sm ${pick.hours === h ? "bg-accent font-bold text-bg" : "border border-line text-muted hover:text-ink"}`}>
              {h}h
            </button>
          );
        })}
      </div>
      {!point ? (
        <p className="rounded-[10px] border border-line bg-bg p-4 text-center text-sm text-muted">
          {odds.isPending ? "Loading odds…" : odds.isError ? odds.error.message : "No targets on this side and deadline right now. Try another."}
        </p>
      ) : (
        <div>
          <div className="flex items-baseline justify-between text-sm">
            <label htmlFor="target" className="text-muted">Target</label>
            <output htmlFor="target" className="num text-lg">{usd(point.target)} <span className={`text-sm ${pick.side === "up" ? "text-up" : "text-down"}`}>{pct(move, 1)}</span></output>
          </div>
          <input id="target" type="range" min={0} max={points.length - 1} step={0.01} value={at} onChange={(e) => onPick({ ...pick, at: +e.target.value })}
            aria-valuetext={`${usd(point.target)}, ${pct(move, 1)}, ${Math.round(point.chance * 100)}% chance`} className="risk"
            style={{ ["--fill" as string]: `${(at / Math.max(1, points.length - 1)) * 100}%` }} />
          <div className="flex justify-between text-xs text-muted"><span>Likelier</span><span>Bigger win</span></div>
        </div>
      )}
      <div>
        <div className="mb-1.5 flex justify-between text-sm">
          <label htmlFor="stake" className="text-muted">Stake</label>
          {balance !== undefined && <span className="num text-xs text-muted">{sol(balance)} SOL available</span>}
        </div>
        <div className="flex items-center rounded-[10px] border border-line bg-bg focus-within:border-accent">
          <input id="stake" inputMode="decimal" autoComplete="off" value={text} onChange={(e) => setText(e.target.value.replace(",", "."))}
            aria-invalid={text !== "" && (stake === null || tooMuch || tooBig)} aria-describedby="stake-error"
            className="num min-h-12 w-full bg-transparent px-3 text-lg outline-none" />
          <span className="pr-3 text-sm text-muted">SOL</span>
        </div>
        <p id="stake-error" className="mt-1 text-xs text-down empty:hidden">
          {text !== "" && stake === null ? "Enter an amount above 0, with up to 9 decimals." : tooMuch ? "That's more than your balance."
            : tooBig ? `The most you can stake here at ${risk}% risk is ${sol(maxStake!)} SOL.` : ""}
        </p>
      </div>
      <div>
        <div className="flex justify-between text-sm">
          <label htmlFor="risk" className="text-muted">Risk</label>
          <output htmlFor="risk" className="num">{risk}% of stake</output>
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
      {point && result && (
        <div aria-live="polite" className="space-y-2 rounded-[10px] border border-line bg-bg p-3.5 text-sm">
          {odds.data?.young && <p className="inline-flex rounded-full border border-line px-2.5 py-0.5 text-xs text-muted">Young token · odds less certain</p>}
          <p className="num flex flex-wrap gap-x-2 text-base">
            <span>Chance <span className="text-ink">{Math.round(point.chance * 100)}%</span></span><span aria-hidden className="text-muted">·</span>
            <span>Win <span className="text-accent">{point.multiplier.toFixed(2)}×</span></span>
          </p>
          <p>If hit by <span className="num">{deadline ? clock(deadline) : "–"}</span> → <span className="num text-up">+{sol(result.payout - result.atRisk)} SOL</span></p>
          <p>If miss → keep <span className="num">{sol(result.miss)} SOL</span></p>
        </div>
      )}
      <p className="text-xs text-muted">
        Hits when the 5-minute average price reaches the target, from 15 minutes after you call until the deadline. Paid automatically.
        If the token collapses, Down wins. If price data goes missing, you get your stake back.
        {odds.data?.young && " This token has less than a day of price history, so its odds come from other young tokens, with more edge, and one win pays at most 0.25% of the vault."}
      </p>
      {holding && <p className="text-sm">Your boost: <span className="num text-accent">{holding.free > 0n ? times(holding.multiplier) : "none"}</span>
        {holding.low === 0n ? <span className="text-muted"> · hold $WIG for 24h</span> : holding.free === 0n && <span className="text-muted"> · your $WIG is in use by other calls</span>}</p>}
      <div className={sheet ? "sticky bottom-0 bg-panel py-2" : ""}>
        {publicKey ? (
          <button onClick={submit} disabled={!point || !stake || !result || result.atRisk === 0n || tooMuch || tooBig || send.isPending}
            className="btn min-h-13 w-full bg-accent font-head text-lg font-bold text-bg hover:bg-accent/90">
            {send.isPending ? "Confirming…" : `Call ${pick.side === "up" ? "Up" : "Down"} on $${symbol}`}
          </button>
        ) : (
          <SignInButton className="min-h-13 w-full text-lg" />
        )}
      </div>
      {send.isSuccess && placed && <Notice>Call placed at {placed.multiplier.toFixed(2)}×. Follow it in My calls.</Notice>}
      {send.isError && <Notice error>{send.error.message}</Notice>}
    </section>
  );
}
