"use client";
import { WalletReadyState } from "@solana/wallet-adapter-base";
import { useWallet } from "@solana/wallet-adapter-react";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useSession } from "@/lib/session";
import { Notice } from "./ui";

const GET_WALLETS = [["Phantom", "https://phantom.com"], ["Solflare", "https://solflare.com"], ["Backpack", "https://backpack.app"], ["Jupiter", "https://jup.ag/mobile"]] as const;
const XMark = () => <svg viewBox="0 0 24 24" className="size-4" fill="currentColor" aria-hidden><path d="M18.9 2h3.4l-7.4 8.5L23.6 22h-6.8l-5.3-7-6.1 7H2l7.9-9.1L1.6 2h7l4.8 6.4zm-1.2 18h1.9L7.6 3.9h-2z" /></svg>;
const GoogleMark = () => (
  <svg viewBox="0 0 48 48" className="size-4" aria-hidden>
    <path fill="#EA4335" d="M24 9.5c3.5 0 6.7 1.2 9.2 3.6l6.9-6.9C35.9 2.4 30.5 0 24 0 14.6 0 6.5 5.4 2.6 13.2l8 6.2C12.4 13.7 17.7 9.5 24 9.5z" />
    <path fill="#4285F4" d="M47 24.6c0-1.6-.1-3.1-.4-4.6H24v9h12.9c-.6 3-2.3 5.5-4.8 7.2l7.7 6C44.4 38 47 31.8 47 24.6z" />
    <path fill="#FBBC05" d="M10.5 28.6a14.5 14.5 0 0 1 0-9.2l-8-6.2a24 24 0 0 0 0 21.6z" />
    <path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.7-6c-2.2 1.5-4.9 2.3-8.2 2.3-6.3 0-11.6-4.2-13.5-9.9l-8 6.2C6.5 42.6 14.6 48 24 48z" />
  </svg>
);
const friendly = (e: unknown) => {
  const text = e instanceof Error ? e.message : String(e);
  return /invalid.*code|code.*(invalid|incorrect|expired)/i.test(text) ? "That code didn't work. Check it, or send a new one." : text || "Sign-in failed. Try again.";
};

export function SignInDialog({ onClose }: { onClose: () => void }) {
  const { embedded, embeddedAvailable } = useSession();
  const { wallets, select, connecting, connect, wallet } = useWallet();
  const dialog = useRef<HTMLDialogElement>(null);
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [step, setStep] = useState<"start" | "code">("start");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => { dialog.current?.showModal(); }, []);

  const run = async (job: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    await job().catch((e) => setError(friendly(e)));
    setBusy(false);
  };
  const sendCode = (e?: FormEvent) => {
    e?.preventDefault();
    void run(async () => { await embedded!.sendCode(email.trim()); setCode(""); setStep("code"); });
  };
  const submitCode = (e: FormEvent) => {
    e.preventDefault();
    void run(() => embedded!.loginWithCode(code.trim()));
  };
  const found = wallets.filter((w) => w.readyState === WalletReadyState.Installed || w.readyState === WalletReadyState.Loadable);
  const off = !embedded?.ready || busy;
  const social = (provider: "twitter" | "google", label: string, icon: ReactNode) => (
    <button onClick={() => run(() => embedded!.loginWith(provider))} disabled={off} className="btn w-full gap-2.5 border border-line hover:border-muted">{icon}{label}</button>
  );

  return (
    <dialog ref={dialog} onClose={onClose} onClick={(e) => e.target === e.currentTarget && dialog.current?.close()} aria-labelledby="sign-in-title"
      className="panel m-auto w-[min(420px,calc(100vw-2rem))] p-0 text-ink backdrop:bg-black/70">
      <div className="space-y-4 p-5">
        <div className="flex items-center justify-between">
          <h2 id="sign-in-title" className="text-xl font-bold">{step === "code" ? "Check your email" : "Sign in"}</h2>
          <button onClick={() => dialog.current?.close()} aria-label="Close" className="btn -mr-3 text-muted hover:text-ink">✕</button>
        </div>
        {step === "code" ? (
          <form onSubmit={submitCode} className="space-y-3">
            <label htmlFor="code" className="block text-sm text-muted">Enter the code we sent to <span className="text-ink">{email}</span></label>
            <input id="code" autoFocus inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)}
              className="num min-h-12 w-full rounded-[10px] border border-line bg-bg px-3 text-lg outline-none focus:border-accent" />
            <button disabled={busy || !code.trim()} className="btn w-full bg-accent font-semibold text-bg">{busy ? "Signing in…" : "Sign in"}</button>
            <div className="flex justify-between">
              <button type="button" onClick={() => { setStep("start"); setError(""); }} className="btn px-0 text-sm text-muted hover:text-ink">Back</button>
              <button type="button" onClick={() => sendCode()} disabled={busy} className="btn px-0 text-sm text-accent">Send a new code</button>
            </div>
          </form>
        ) : (
          <>
            {embeddedAvailable ? (
              <div className="space-y-2.5">
                {social("twitter", "Continue with X", <XMark />)}
                {social("google", "Continue with Google", <GoogleMark />)}
                <form onSubmit={sendCode} className="flex gap-2">
                  <label htmlFor="email" className="sr-only">Email</label>
                  <input id="email" type="email" required autoComplete="email" placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)}
                    className="min-h-11 w-full min-w-0 rounded-[10px] border border-line bg-bg px-3 outline-none focus:border-accent" />
                  <button disabled={off || !email.trim()} className="btn shrink-0 bg-accent font-semibold text-bg">Email me a code</button>
                </form>
                <p className="text-xs text-muted">We create a Solana wallet for you. You can export its key at any time.</p>
              </div>
            ) : <p className="text-sm text-muted">X, Google and email sign-in aren&apos;t set up on this site yet. Use a wallet below.</p>}
            <div className="flex items-center gap-3 text-xs text-muted before:h-px before:flex-1 before:bg-line after:h-px after:flex-1 after:bg-line">{embeddedAvailable ? "or use your own wallet" : "your wallet"}</div>
            {found.length ? (
              <ul className="space-y-2">{found.map(({ adapter }) => (
                <li key={adapter.name}>
                  {/* Selecting connects. A wallet that's already selected was declined once, so ask it again. */}
                  <button onClick={() => (wallet?.adapter.name === adapter.name ? run(connect) : select(adapter.name))} disabled={connecting}
                    className="btn w-full justify-start gap-3 border border-line hover:border-muted">
                    {/* eslint-disable-next-line @next/next/no-img-element -- data URI from the wallet */}
                    <img src={adapter.icon} alt="" className="size-5 rounded" />{adapter.name}
                  </button>
                </li>
              ))}</ul>
            ) : (
              <p className="text-sm text-muted">No wallet found in this browser. Get {GET_WALLETS.map(([name, url], i) => (
                <span key={name}>{i > 0 && (i === GET_WALLETS.length - 1 ? " or " : ", ")}<a href={url} target="_blank" rel="noreferrer" className="text-accent underline underline-offset-4">{name}</a></span>
              ))}.</p>
            )}
          </>
        )}
        {error && <Notice error>{error}</Notice>}
      </div>
    </dialog>
  );
}
