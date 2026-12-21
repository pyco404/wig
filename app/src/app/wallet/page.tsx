"use client";
import { createAssociatedTokenAccountIdempotentInstruction, createTransferCheckedInstruction } from "@solana/spl-token";
import { useConnection } from "@solana/wallet-adapter-react";
import { PublicKey, SystemProgram, type TransactionInstruction } from "@solana/web3.js";
import { wigAta } from "@wig/client";
import { QRCodeSVG } from "qrcode.react";
import { useState } from "react";
import { Boost } from "@/components/boost";
import { SignInButton } from "@/components/sign-in-button";
import { Empty, Notice, Page } from "@/components/ui";
import { useBalance, useBoost, useHolding, useSend } from "@/lib/chain";
import { parseSol, parseUnits, sol, units } from "@/lib/format";
import { useSession } from "@/lib/session";

/** One signature. */
const FEE = 5_000n;
/** An account can hold nothing, or at least this. */
const RENT_MINIMUM = 890_880n;
const CLUSTER = process.env.NEXT_PUBLIC_CLUSTER || "devnet";

const parseKey = (text: string) => {
  try { return new PublicKey(text.trim()); } catch { return null; }
};
/** Every digit, so Max means the whole balance. */
const exact = (raw: bigint, decimals: number) => {
  const s = raw.toString().padStart(decimals + 1, "0");
  return `${s.slice(0, -decimals)}.${s.slice(-decimals)}`.replace(/\.?0+$/, "");
};

function Deposit({ address }: { address: string }) {
  const [copied, setCopied] = useState<"yes" | "failed" | null>(null);
  const copy = () => navigator.clipboard.writeText(address).then(() => "yes" as const, () => "failed" as const).then((r) => {
    setCopied(r);
    setTimeout(() => setCopied(null), 2500);
  });
  return (
    <div className="flex flex-col items-center gap-5 sm:flex-row sm:items-start">
      <div className="shrink-0 rounded-[10px] bg-white p-3"><QRCodeSVG value={address} size={176} title="Your wallet address as a QR code" /></div>
      <div className="w-full min-w-0 space-y-3">
        <p className="text-sm text-muted">Send SOL or $WIG on Solana to this address{CLUSTER === "mainnet" ? "" : <>. This site runs on <strong className="text-ink">{CLUSTER}</strong>, so mainnet funds won&apos;t show up here</>}.</p>
        <p data-testid="address" className="num rounded-[10px] border border-line bg-bg p-3 text-sm break-all">{address}</p>
        <button onClick={copy} className="btn w-full bg-accent font-semibold text-bg sm:w-auto">{copied === "yes" ? "Copied" : "Copy address"}</button>
        {copied === "failed" && <Notice error>Your browser blocked copying. Select the address instead.</Notice>}
      </div>
    </div>
  );
}

function Withdraw({ me }: { me: PublicKey }) {
  const { connection } = useConnection();
  const balance = useBalance().data;
  const decimals = useBoost().data?.wigDecimals ?? 6;
  const wig = useHolding().data;
  const send = useSend();
  const [asset, setAsset] = useState<"SOL" | "$WIG">("SOL");
  const [to, setTo] = useState("");
  const [text, setText] = useState("");
  const [checking, setChecking] = useState(false);
  const [problem, setProblem] = useState("");
  const [done, setDone] = useState("");

  const isSol = asset === "SOL";
  const places = isSol ? 9 : decimals;
  const available = isSol ? (balance !== undefined && balance > FEE ? balance - FEE : 0n) : wig?.wallet ?? 0n;
  const amount = isSol ? parseSol(text) : parseUnits(text, decimals);
  const target = parseKey(to);
  const left = available - (amount ?? 0n);
  const amountError = text === "" ? ""
    : amount === null ? "Enter an amount above 0."
    : amount > available ? "That's more than you can withdraw."
    : isSol && left > 0n && left < RENT_MINIMUM ? "Withdraw everything with Max, or leave at least 0.0009 SOL." : "";
  const toError = to === "" ? "" : !target ? "That isn't a Solana address." : target.equals(me) ? "That's this wallet's own address." : "";
  const ready = amount && target && !amountError && !toError && !send.isPending && !checking;

  const submit = async () => {
    if (!ready) return;
    setProblem(""); setDone(""); send.reset(); setChecking(true);
    try {
      const info = await connection.getAccountInfo(target);
      // SOL or tokens sent to a mint, token account or program can't be recovered.
      if (info && !info.owner.equals(SystemProgram.programId)) return setProblem("That address belongs to a token or program, not a wallet. Check it again.");
      if (isSol && !info && amount < RENT_MINIMUM) return setProblem("That wallet is new, so it needs at least 0.0009 SOL.");
    } catch {
      return setProblem("Couldn't check that address. Try again.");
    } finally {
      setChecking(false);
    }
    const ixs: TransactionInstruction[] = [];
    if (isSol) ixs.push(SystemProgram.transfer({ fromPubkey: me, toPubkey: target, lamports: amount }));
    else {
      const { mint, tokenProgram } = wig!;
      const dest = wigAta(mint, target, tokenProgram);
      ixs.push(createAssociatedTokenAccountIdempotentInstruction(me, dest, target, mint, tokenProgram),
        createTransferCheckedInstruction(wigAta(mint, me, tokenProgram), mint, dest, me, amount, decimals, [], tokenProgram));
    }
    send.mutate(ixs.map((ix) => Promise.resolve(ix)), { onSuccess: () => { setDone(`Sent ${text} ${asset}.`); setText(""); } });
  };

  return (
    <div className="max-w-xl space-y-4">
      <div role="group" aria-label="What to withdraw" className="grid grid-cols-2 gap-2">
        {(["SOL", "$WIG"] as const).map((a) => (
          <button key={a} onClick={() => { setAsset(a); setText(""); setDone(""); setProblem(""); send.reset(); }} aria-pressed={asset === a}
            className={`btn border ${asset === a ? "border-accent text-accent" : "border-line text-muted hover:text-ink"}`}>{a}</button>
        ))}
      </div>
      <div>
        <label htmlFor="to" className="mb-1.5 block text-sm text-muted">To</label>
        <input id="to" autoComplete="off" spellCheck={false} placeholder="Solana address" value={to} onChange={(e) => { setTo(e.target.value); setProblem(""); }}
          aria-invalid={!!toError} aria-describedby="to-error" className="num min-h-12 w-full rounded-[10px] border border-line bg-bg px-3 outline-none focus:border-accent" />
        <p id="to-error" className="mt-1 text-xs text-down empty:hidden">{toError}</p>
      </div>
      <div>
        <div className="mb-1.5 flex justify-between text-sm">
          <label htmlFor="amount" className="text-muted">Amount</label>
          <span className="num text-xs text-muted">{isSol ? sol(available) : units(available, decimals)} {asset} available</span>
        </div>
        <div className="flex items-center rounded-[10px] border border-line bg-bg focus-within:border-accent">
          <input id="amount" inputMode="decimal" autoComplete="off" placeholder="0" value={text} onChange={(e) => setText(e.target.value)}
            aria-invalid={!!amountError} aria-describedby="amount-error" className="num min-h-12 w-full min-w-0 bg-transparent px-3 text-lg outline-none" />
          <button onClick={() => setText(exact(available, places))} disabled={available === 0n} className="btn shrink-0 text-sm text-accent">Max</button>
        </div>
        <p id="amount-error" className="mt-1 text-xs text-down empty:hidden">{amountError}</p>
      </div>
      <button onClick={submit} disabled={!ready} className="btn min-h-13 w-full bg-accent font-head text-lg font-bold text-bg hover:bg-accent/90">
        {checking || send.isPending ? "Sending…" : `Withdraw ${asset}`}
      </button>
      {(problem || send.isError) && <Notice error>{problem || send.error?.message}</Notice>}
      {done && <Notice>{done}</Notice>}
    </div>
  );
}

export default function WalletPage() {
  const { kind, publicKey, embedded, busy, signOut } = useSession();
  const [tab, setTab] = useState<"Deposit" | "Withdraw">("Deposit");
  const [exportError, setExportError] = useState("");
  const balance = useBalance().data;
  return (
    <Page title="Wallet" intro={kind === "embedded" ? "The Solana wallet that came with your login. Only you can use it." : "Your balance, deposits, withdrawals and $WIG boost."}>
      {!publicKey ? (
        <section className="panel flex flex-col items-center py-8"><Empty>{busy ? "Setting up your wallet…" : "Sign in to see your wallet. X, Google and email logins come with one."}</Empty>{!busy && <SignInButton />}</section>
      ) : kind === "external" ? (
        <section className="panel flex flex-wrap items-center justify-between gap-4 p-5">
          <div className="min-w-0">
            <p className="num text-2xl">{balance === undefined ? "–" : sol(balance)} SOL</p>
            <p data-testid="address" className="num mt-1 text-xs break-all text-muted">{publicKey.toBase58()}</p>
            <p className="mt-2 text-sm text-muted">This is your own wallet. Deposit and withdraw from its app.</p>
          </div>
          <button onClick={() => signOut()} className="btn border border-line hover:border-muted">Sign out</button>
        </section>
      ) : (
        <>
          <section className="panel p-5">
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
              <div role="group" aria-label="Wallet screens" className="flex gap-2">
                {(["Deposit", "Withdraw"] as const).map((t) => (
                  <button key={t} onClick={() => setTab(t)} aria-pressed={tab === t} className={`btn ${tab === t ? "bg-accent font-semibold text-bg" : "border border-line text-muted hover:text-ink"}`}>{t}</button>
                ))}
              </div>
              <p className="num text-lg">{balance === undefined ? "–" : sol(balance)} SOL</p>
            </div>
            {tab === "Deposit" ? <Deposit address={publicKey.toBase58()} /> : <Withdraw me={publicKey} />}
          </section>
          <section className="panel space-y-3 p-5">
            <h2 className="text-lg font-bold">Your key and login</h2>
            <p className="max-w-[65ch] text-sm text-muted">Signed in as <span className="text-ink">{embedded?.label ?? "you"}</span>. Export the private key to use this wallet in Phantom or another app. Anyone who sees the key can take everything in the wallet.</p>
            <div className="flex flex-wrap gap-2">
              <button onClick={() => { setExportError(""); embedded?.exportKey?.().catch((e: Error) => setExportError(e.message)); }} disabled={!embedded?.exportKey} className="btn border border-line hover:border-muted">Export private key</button>
              <button onClick={() => signOut()} className="btn border border-line hover:border-muted">Sign out</button>
            </div>
            {exportError && <Notice error>{exportError}</Notice>}
          </section>
        </>
      )}
      <Boost />
    </Page>
  );
}
