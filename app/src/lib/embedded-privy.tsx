"use client";
import { PrivyProvider, useLoginWithEmail, useLoginWithOAuth, usePrivy } from "@privy-io/react-auth";
import { useCreateWallet, useExportWallet, useWallets } from "@privy-io/react-auth/solana";
import { createSolanaRpc, createSolanaRpcSubscriptions } from "@solana/kit";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PRIVY_APP_ID, type EmbeddedProps } from "./session";

const RPC = process.env.NEXT_PUBLIC_RPC_URL || "https://api.devnet.solana.com";
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Copies Privy's state out to the session. Privy's own modals still render from here. */
function Bridge({ onChange }: EmbeddedProps) {
  const { ready, authenticated, user, logout } = usePrivy();
  const { wallets, ready: walletsReady } = useWallets();
  const { createWallet } = useCreateWallet();
  const { exportWallet } = useExportWallet();
  const { sendCode, loginWithCode } = useLoginWithEmail();
  // Also finishes the login when X or Google sends the user back here.
  const { initOAuth } = useLoginWithOAuth();
  const [error, setError] = useState<string | null>(null);
  const creating = useRef(false);

  const account = user?.linkedAccounts.find((a) =>
    a.type === "wallet" && a.chainType === "solana" && (a.walletClientType === "privy" || a.walletClientType === "privy-v2"));
  const address = account && "address" in account ? account.address : null;
  const wallet = wallets.find((w) => w.address === address);

  // Privy's automatic wallet creation only covers its own login modal, so create the wallet here.
  const create = useCallback(async () => {
    if (creating.current) return;
    creating.current = true;
    setError(null);
    await createWallet().catch((e) => setError(`Couldn't create your wallet. ${message(e)}`));
    creating.current = false;
  }, [createWallet]);
  const needsWallet = ready && authenticated && !!user && !address;
  useEffect(() => {
    // Only on login: a failure waits for the user to retry.
    if (needsWallet) void create();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needsWallet]);

  const latest = useRef({ wallet, create, logout, sendCode, loginWithCode, initOAuth, exportWallet, address });
  latest.current = { wallet, create, logout, sendCode, loginWithCode, initOAuth, exportWallet, address };
  const actions = useMemo(() => ({
    retry: () => void latest.current.create(),
    sendCode: (email: string) => latest.current.sendCode({ email }),
    loginWithCode: (code: string) => latest.current.loginWithCode({ code }),
    loginWith: (provider: "twitter" | "google") => latest.current.initOAuth({ provider }),
    sign: async (transaction: Uint8Array) => {
      const w = latest.current.wallet;
      if (!w) throw new Error("Your wallet is still loading. Try again in a moment.");
      return (await w.signTransaction({ transaction, chain: "solana:devnet" })).signedTransaction;
    },
    exportKey: () => latest.current.exportWallet({ address: latest.current.address! }),
    logout: () => latest.current.logout(),
  }), []);

  const label = user?.twitter?.username ? `@${user.twitter.username}` : user?.google?.email ?? user?.email?.address ?? null;
  // The address counts as ready only once Privy can sign with it.
  const usable = walletsReady && wallet ? address : null;
  useEffect(() => {
    onChange({ ready, loggedIn: ready && authenticated, address: usable, label, error, ...actions });
  }, [onChange, ready, authenticated, usable, label, error, actions]);
  return null;
}

export default function EmbeddedPrivy(props: EmbeddedProps) {
  const [config] = useState(() => ({
    appearance: { theme: "#15171c" as const, accentColor: "#f2c94c" as const, walletChainType: "solana-only" as const },
    loginMethods: ["twitter", "google", "email"] as ("twitter" | "google" | "email")[],
    // Other wallets connect through wallet-adapter.
    externalWallets: { disableAllExternalWallets: true },
    embeddedWallets: { ethereum: { createOnLogin: "off" as const }, solana: { createOnLogin: "off" as const } },
    solana: { rpcs: { "solana:devnet": {
      rpc: createSolanaRpc(RPC), rpcSubscriptions: createSolanaRpcSubscriptions(RPC.replace(/^http/, "ws")),
    } } },
  }));
  return <PrivyProvider appId={PRIVY_APP_ID!} config={config}><Bridge {...props} /></PrivyProvider>;
}
