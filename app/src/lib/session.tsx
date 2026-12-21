"use client";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { PublicKey, type Transaction } from "@solana/web3.js";
import dynamic from "next/dynamic";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { SignInDialog } from "@/components/sign-in";

/** An app-created wallet, controlled by an X, Google or email login. */
export type Embedded = {
  /** False while a saved login is being restored. */
  ready: boolean;
  /** Logged in, whether or not the wallet exists yet. */
  loggedIn: boolean;
  address: string | null;
  /** Shown to the user: their email or @handle. */
  label: string | null;
  error: string | null;
  retry(): void;
  sendCode(email: string): Promise<void>;
  loginWithCode(code: string): Promise<void>;
  /** Leaves the page for the provider's login. */
  loginWith(provider: "twitter" | "google"): Promise<void>;
  sign(transaction: Uint8Array): Promise<Uint8Array>;
  /** Opens a screen that shows the private key. Null if there's no such screen. */
  exportKey: (() => Promise<void>) | null;
  logout(): Promise<void>;
};
export type EmbeddedProps = { onChange(state: Embedded): void };

export const PRIVY_APP_ID = process.env.NEXT_PUBLIC_PRIVY_APP_ID || null;
const LOCAL = process.env.NEXT_PUBLIC_CLUSTER === "localnet";
// Loaded beside the app instead of around it, so the page never waits for it.
const EmbeddedWallet = PRIVY_APP_ID
  ? dynamic(() => import("./embedded-privy"), { ssr: false })
  : LOCAL ? dynamic(() => import("./embedded-local"), { ssr: false }) : null;

type Session = {
  kind: "embedded" | "external" | null;
  publicKey: PublicKey | null;
  busy: boolean;
  /** Null when this deployment has no Privy app. */
  embedded: Embedded | null;
  embeddedAvailable: boolean;
  openSignIn(): void;
  signOut(): Promise<void>;
  send(tx: Transaction): Promise<string>;
};
const Context = createContext<Session | null>(null);

export function useSession(): Session {
  const s = useContext(Context);
  if (!s) throw new Error("useSession needs SessionProvider");
  return s;
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const { connection } = useConnection();
  const wallet = useWallet();
  const { disconnect, connected, sendTransaction } = wallet;
  const [embedded, setEmbedded] = useState<Embedded | null>(null);
  const [open, setOpen] = useState(false);
  const loggedIn = embedded?.loggedIn ?? false;
  const address = embedded?.address ?? null;

  // One session at a time: a login takes over from a connected wallet.
  useEffect(() => {
    if (loggedIn && connected) disconnect().catch(() => {});
  }, [loggedIn, connected, disconnect]);

  const externalKey = wallet.publicKey?.toBase58() ?? null;
  const key = loggedIn ? address : externalKey;
  const publicKey = useMemo(() => (key ? new PublicKey(key) : null), [key]);
  // Otherwise signing out would bring the dialog back.
  useEffect(() => { if (key) setOpen(false); }, [key]);
  const kind = !publicKey ? null : loggedIn ? "embedded" : "external";

  const send = useCallback(async (tx: Transaction) => {
    if (kind !== "embedded") return sendTransaction(tx, connection);
    const signed = await embedded!.sign(tx.serialize({ requireAllSignatures: false }));
    return connection.sendRawTransaction(signed);
  }, [kind, embedded, connection, sendTransaction]);

  const value: Session = {
    kind, publicKey, send, embedded,
    busy: wallet.connecting || (loggedIn && !address && !embedded?.error),
    embeddedAvailable: EmbeddedWallet !== null,
    openSignIn: useCallback(() => setOpen(true), []),
    signOut: () => (loggedIn ? embedded!.logout() : disconnect()),
  };
  return (
    <Context.Provider value={value}>
      {children}
      {EmbeddedWallet && <EmbeddedWallet onChange={setEmbedded} />}
      {open && !key && <SignInDialog onClose={() => setOpen(false)} />}
    </Context.Provider>
  );
}
