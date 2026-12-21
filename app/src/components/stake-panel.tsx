"use client";
import { createAssociatedTokenAccountIdempotentInstruction } from "@solana/spl-token";
import { useWallet } from "@solana/wallet-adapter-react";
import { wigAta } from "@wig/client";
import { useState } from "react";
import { useBoost, useNow, useProgram, useSend, useStake } from "@/lib/chain";
import { parseUnits, span } from "@/lib/format";
import { ConnectButton } from "./header";
import { Notice } from "./ui";

export function StakePanel() {
  const { publicKey } = useWallet();
  const { ix } = useProgram();
  const decimals = useBoost().data?.wigDecimals ?? 6;
  const { data: stake, isError } = useStake();
  const now = useNow();
  const send = useSend();
  const [mode, setMode] = useState<"stake" | "unstake">("stake");
  const [text, setText] = useState("");
  const [done, setDone] = useState("");

  const wig = (raw: bigint) => (stake ? Number(raw) / Number(stake.unit) : 0).toLocaleString("en-US", { maximumFractionDigits: 2 });
  /** Every digit, so Max sends the exact balance. */
  const exact = (raw: bigint) => {
    const s = raw.toString().padStart(decimals + 1, "0");
    return `${s.slice(0, -decimals)}.${s.slice(-decimals)}`.replace(/\.?0+$/, "");
  };
  // The chain's clock can trail the browser's by a few seconds.
  const readyAt = (stake?.unlockTs ?? 0) + 5;
  const amount = parseUnits(text, decimals);
  const available = stake ? (mode === "stake" ? stake.wallet : stake.staked) : 0n;
  const tooMuch = amount !== null && amount > available;
  const run = (message: string, ixs: Parameters<typeof send.mutate>[0]) => {
    setDone("");
    send.mutate(ixs, { onSuccess: () => { setDone(message); setText(""); } });
  };
  const submit = () => {
    if (!publicKey || !stake || !amount) return;
    if (mode === "stake") run("Staked.", [ix.stakeWig(publicKey, stake.mint, stake.tokenProgram, amount)]);
    else run("Cooldown started. You can withdraw in 7 days.", [ix.requestUnstake(publicKey, amount)]);
  };
  const withdraw = () => {
    if (!publicKey || !stake) return;
    const ata = wigAta(stake.mint, publicKey, stake.tokenProgram);
    run("Withdrawn to your wallet.", [
      Promise.resolve(createAssociatedTokenAccountIdempotentInstruction(publicKey, ata, publicKey, stake.mint, stake.tokenProgram)),
      ix.withdrawWig(publicKey, stake.mint, stake.tokenProgram),
    ]);
  };

  return (
    <section aria-labelledby="stake-title" className="panel space-y-4 p-5">
      <h2 id="stake-title" className="text-lg font-bold">Stake $WIG</h2>
      {!publicKey ? (
        <div className="space-y-3"><p className="text-sm text-muted">Only staked $WIG earns boost. Unstaking takes 7 days.</p><ConnectButton /></div>
      ) : (
        <div className="grid gap-6 md:grid-cols-2">
          <div className="space-y-3">
            <div role="group" aria-label="Stake or unstake" className="grid grid-cols-2 gap-2">
              {(["stake", "unstake"] as const).map((m) => (
                <button key={m} onClick={() => { setMode(m); setText(""); setDone(""); send.reset(); }} aria-pressed={mode === m}
                  className={`btn capitalize ${mode === m ? "border border-accent text-accent" : "border border-line text-muted hover:text-ink"}`}>{m}</button>
              ))}
            </div>
            <label htmlFor="wig-amount" className="block text-sm text-muted">Amount to {mode}</label>
            <div className="flex items-center rounded-[10px] border border-line bg-bg focus-within:border-accent">
              <input id="wig-amount" inputMode="decimal" autoComplete="off" placeholder="0" value={text} onChange={(e) => setText(e.target.value)}
                aria-invalid={text !== "" && (amount === null || tooMuch)} aria-describedby="wig-error"
                className="num min-h-12 w-full bg-transparent px-3 text-lg outline-none" />
              <button onClick={() => setText(exact(available))} disabled={available === 0n} className="btn shrink-0 text-sm text-accent">Max</button>
            </div>
            <p id="wig-error" className="text-xs text-down empty:hidden">
              {text !== "" && amount === null ? "Enter an amount above 0." : tooMuch ? (mode === "stake" ? "That's more than your wallet holds." : "That's more than you've staked.") : ""}
            </p>
            <button onClick={submit} disabled={!amount || tooMuch || send.isPending} className="btn min-h-13 w-full bg-accent font-head text-lg font-bold text-bg hover:bg-accent/90">
              {send.isPending ? "Confirming…" : mode === "stake" ? "Stake $WIG" : "Start 7 day unstake"}
            </button>
            {mode === "unstake" && stake && stake.pending > 0n && (
              <p className="text-xs text-muted">Unstaking more restarts the 7 days for the {wig(stake.pending)} already in cooldown.</p>
            )}
            {send.isError && <Notice error>{send.error.message}</Notice>}
            {done && <Notice>{done}</Notice>}
          </div>
          <div className="space-y-3">
            <dl className="divide-y divide-line text-sm [&>div]:flex [&>div]:justify-between [&>div]:py-3 [&_dd]:font-mono [&_dt]:text-muted">
              <div><dt>In wallet</dt><dd>{stake ? wig(stake.wallet) : "–"}</dd></div>
              <div><dt>Staked</dt><dd>{stake ? wig(stake.staked) : "–"}</dd></div>
              <div><dt>In cooldown</dt><dd>{stake ? wig(stake.pending) : "–"}</dd></div>
            </dl>
            {stake && stake.pending > 0n && now > 0 && (now >= readyAt ? (
              <button onClick={withdraw} disabled={send.isPending} className="btn w-full border border-accent font-semibold text-accent">Withdraw {wig(stake.pending)} $WIG</button>
            ) : (
              <p className="text-sm text-muted">Ready to withdraw in <span className="num text-ink">{span(readyAt - now)}</span></p>
            ))}
            {isError && <Notice error>Couldn&apos;t load your stake. Retrying.</Notice>}
          </div>
        </div>
      )}
    </section>
  );
}
