"use client";
import { ConnectionProvider, WalletProvider } from "@solana/wallet-adapter-react";
import { UnsafeBurnerWalletAdapter } from "@solana/wallet-adapter-unsafe-burner";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useMemo, useState, type ReactNode } from "react";
import { SessionProvider } from "@/lib/session";
import { TokenPickProvider } from "@/lib/token-pick";

const RPC = process.env.NEXT_PUBLIC_RPC_URL || "https://api.devnet.solana.com";

const CONNECTION = {
  commitment: "confirmed" as const,
  // Without a limit a request that hangs, common on phones changing networks, would show as loading forever.
  fetch: ((url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(10_000) })) as typeof fetch,
};

export function Providers({ children }: { children: ReactNode }) {
  const [client] = useState(() => new QueryClient({ defaultOptions: { queries: { staleTime: 5_000, retry: 2 } } }));
  // Installed wallets register themselves. The burner keeps its key in memory and is for localnet only.
  const wallets = useMemo(
    () => (process.env.NEXT_PUBLIC_CLUSTER === "localnet" ? [new UnsafeBurnerWalletAdapter()] : []), []);
  return (
    <QueryClientProvider client={client}>
      <ConnectionProvider endpoint={RPC} config={CONNECTION}>
        <WalletProvider wallets={wallets} autoConnect>
          <SessionProvider><TokenPickProvider>{children}</TokenPickProvider></SessionProvider>
        </WalletProvider>
      </ConnectionProvider>
    </QueryClientProvider>
  );
}
