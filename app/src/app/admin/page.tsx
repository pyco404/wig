"use client";
import { useQuery } from "@tanstack/react-query";
import { PublicKey } from "@solana/web3.js";
import { findWigAccount, wigAccountFor } from "@wig/client";
import { useId, useState } from "react";
import { SignInButton } from "@/components/sign-in-button";
import { explorer, TreasuryActivity } from "@/components/treasury-activity";
import { Empty, Page } from "@/components/ui";
import { useBalance, useProgram, useSend, useTreasury } from "@/lib/chain";
import { parseUnits, short, sol, units } from "@/lib/format";
import { useSession } from "@/lib/session";
import type { Treasury } from "@/lib/types";

type Action = "fundVault" | "withdrawVault" | "fundBoost" | "withdrawBoost";
const ACTIONS: { id: Action; title: string; note: string }[] = [
  { id: "fundVault", title: "Fund vault", note: "SOL from this wallet into the vault." },
  { id: "withdrawVault", title: "Withdraw from vault", note: "SOL to any address, up to the free balance: the vault keeps what every open call could pay." },
  { id: "fundBoost", title: "Fund boost", note: "$WIG from this wallet into the boost pot. The next epoch to close is funded from it." },
  { id: "withdrawBoost", title: "Withdraw from boost", note: "$WIG to any address, up to what isn't promised to winners who haven't claimed yet." },
];

const pubkey = (text: string) => { try { return new PublicKey(text.trim()); } catch { return null; } };

/** Treasury moves for the admin: funding and withdrawing, from the vault (SOL) and the boost pot ($WIG). */
export default function AdminPage() {
  const { publicKey } = useSession();
  const { data: t, isError } = useTreasury();
  const isAdmin = !!publicKey && !!t && publicKey.toBase58() === t.admin;
  return (
    <Page title="Treasury admin" intro="Fund or withdraw from the vault and the boost pot. Every action needs the admin wallet's signature and is logged on-chain in Treasury activity.">
      {!t ? (
        <section className="panel"><Empty>{isError ? "Couldn't reach the keeper. Retrying." : "Loading…"}</Empty></section>
      ) : !isAdmin ? (
        <section className="panel space-y-3 p-4 text-sm">
          <p>Only the admin wallet, <span className="num">{short(t.admin)}</span>, can move the treasury.{publicKey && <> You&apos;re signed in as <span className="num">{short(publicKey.toBase58())}</span>.</>}</p>
          {!publicKey && <SignInButton />}
        </section>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {ACTIONS.map((a) => <ActionForm key={a.id} action={a} treasury={t} admin={publicKey} />)}
        </div>
      )}
      <TreasuryActivity treasury={t} />
    </Page>
  );
}

function ActionForm({ action, treasury: t, admin }: { action: (typeof ACTIONS)[number]; treasury: Treasury; admin: PublicKey }) {
  const { connection, ix } = useProgram();
  const send = useSend();
  const id = useId();
  const [amountText, setAmountText] = useState("");
  const [toText, setToText] = useState("");
  const [done, setDone] = useState<string | null>(null);
  const boost = action.id === "fundBoost" || action.id === "withdrawBoost";
  const withdraw = action.id === "withdrawVault" || action.id === "withdrawBoost";
  const decimals = boost ? t.boost.wigDecimals : 9;
  const asset = boost ? "$WIG" : "SOL";
  const mint = new PublicKey(t.boost.wigMint), tokenProgram = new PublicKey(t.boost.tokenProgram);
  const show = (raw: bigint) => (boost ? units(raw, decimals) : sol(raw, 4));

  const solBalance = useBalance().data;
  const wigBalance = useQuery({
    queryKey: ["balance", "wig", admin.toBase58()], enabled: boost,
    queryFn: async () => (await findWigAccount(connection, mint, admin))?.amount ?? 0n,
  }).data;
  // What this action may move at most: the free balance for a withdrawal, the wallet's balance for funding.
  const most = withdraw ? BigInt(boost ? t.boost.free : t.vault.free) : boost ? wigBalance : solBalance;
  const amount = parseUnits(amountText, decimals);
  const to = withdraw ? pubkey(toText) : admin;
  const problem = !amountText ? null : amount === null ? `Enter an amount with at most ${decimals} decimals.`
    : most !== undefined && amount > most ? (withdraw ? `Only ${show(most)} ${asset} is free.` : `This wallet has ${show(most)} ${asset}.`)
    : withdraw && toText && !to ? "That isn't a Solana address." : null;
  const ready = amount !== null && !problem && to !== null && (!withdraw || !!toText);

  const submit = () => {
    if (!ready) return;
    const summary = `${action.title}: ${show(amount)} ${asset}${withdraw ? ` to ${to.toBase58()}` : ""}`;
    if (!window.confirm(`${summary}\n\nSign with the admin wallet?`)) return;
    setDone(null);
    const ixs = action.id === "fundVault" ? [ix.deposit(admin, amount)]
      : action.id === "withdrawVault" ? [ix.withdraw(admin, amount, to)]
      : action.id === "fundBoost" ? [ix.fundBoost(admin, amount, mint, tokenProgram)]
      : [Promise.resolve(wigAccountFor(admin, to, mint, tokenProgram)), ix.withdrawBoost(admin, amount, to, mint, tokenProgram)];
    send.mutate(ixs, { onSuccess: (sig) => { setDone(sig); setAmountText(""); } });
  };

  return (
    <section aria-labelledby={id} className="panel space-y-3 p-4 text-sm">
      <h2 id={id} className="text-lg font-bold">{action.title}</h2>
      <p className="text-muted">{action.note}</p>
      <p className="num text-xs text-muted">
        {withdraw ? `Free: ${show(BigInt(boost ? t.boost.free : t.vault.free))} ${asset}` : most === undefined ? "Wallet: …" : `Wallet: ${show(most)} ${asset}`}
        {withdraw && !boost && ` · open liability ${sol(BigInt(t.vault.openLiability), 4)} SOL`}
        {withdraw && boost && ` · promised to winners ${units(BigInt(t.boost.promised), decimals)} $WIG`}
      </p>
      <label className="block">
        <span className="mb-1 block text-xs text-muted">Amount ({asset})</span>
        <span className="flex gap-2">
          <input inputMode="decimal" value={amountText} onChange={(e) => setAmountText(e.target.value)} placeholder="0"
            className="num min-h-11 w-full rounded-[10px] border border-line bg-bg px-3" />
          {withdraw && <button type="button" onClick={() => setAmountText(show(BigInt(boost ? t.boost.free : t.vault.free)).replaceAll(",", ""))} className="btn shrink-0 border border-line px-3 text-xs hover:border-muted">Max</button>}
        </span>
      </label>
      {withdraw && (
        <label className="block">
          <span className="mb-1 block text-xs text-muted">To address</span>
          <input value={toText} onChange={(e) => setToText(e.target.value)} spellCheck={false} placeholder="Solana address"
            className="num min-h-11 w-full rounded-[10px] border border-line bg-bg px-3 text-xs" />
        </label>
      )}
      {problem && <p role="alert" className="text-down">{problem}</p>}
      {send.error && <p role="alert" className="text-down">{send.error.message}</p>}
      {done && <p role="status">Done. <a href={explorer("tx", done)} target="_blank" rel="noreferrer" className="underline">View the transaction</a></p>}
      <button onClick={submit} disabled={!ready || send.isPending} className="btn min-h-11 w-full bg-accent font-bold text-bg disabled:opacity-50">
        {send.isPending ? "Waiting for the wallet…" : action.title}
      </button>
    </section>
  );
}
