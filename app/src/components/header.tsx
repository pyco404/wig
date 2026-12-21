"use client";
import { useWallet } from "@solana/wallet-adapter-react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useBoost } from "@/lib/chain";
import { short, units } from "@/lib/format";
import { Wig } from "./ui";

const NAV = [["/", "Rounds"], ["/leaderboard", "Leaderboard"], ["/calls", "My calls"], ["/boost", "$WIG Boost"]] as const;

export function ConnectButton({ className = "" }: { className?: string }) {
  const { publicKey, disconnect, connecting } = useWallet();
  const { setVisible } = useWalletModal();
  return publicKey ? (
    <button onClick={() => disconnect()} title={`${publicKey.toBase58()} (click to disconnect)`} aria-label={`Disconnect ${short(publicKey.toBase58())}`}
      className={`btn num border border-line bg-panel text-sm hover:border-muted ${className}`}>
      {short(publicKey.toBase58())}
    </button>
  ) : (
    <button onClick={() => setVisible(true)} disabled={connecting}
      className={`btn bg-accent font-semibold text-bg hover:bg-accent/90 ${className}`}>
      {connecting ? "Connecting…" : "Connect wallet"}
    </button>
  );
}

export function Header() {
  const path = usePathname();
  const boost = useBoost().data;
  return (
    <header className="border-b border-line">
      <div className="mx-auto flex max-w-[1500px] flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
        <Link href="/" className="flex min-h-11 items-center gap-2.5">
          <span className="size-3 rounded-full bg-accent" aria-hidden />
          <span className="font-head text-xl font-bold">wig.fun</span>
          <span className="hidden text-sm text-muted sm:inline">Where&apos;s It Going?</span>
        </Link>
        <nav aria-label="Main" className="order-last flex w-full gap-1 overflow-x-auto md:order-none md:w-auto">
          {NAV.map(([href, label]) => (
            <Link key={href} href={href} aria-current={path === href ? "page" : undefined}
              className={`flex min-h-11 items-center rounded-[10px] px-3 text-sm whitespace-nowrap ${path === href ? "bg-panel text-ink" : "text-muted hover:text-ink"}`}>
              {label}
            </Link>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-2 sm:gap-3">
          <Link href="/boost" className="flex min-h-11 items-center gap-1.5 rounded-full border border-line bg-panel px-3 text-sm whitespace-nowrap text-muted sm:px-4">
            <span className="hidden sm:inline">Boost pot</span><span className="sm:hidden">Pot</span> <span className="num text-accent">
              {!boost ? "–" : <><span className="hidden sm:inline"><Wig raw={boost.pot} compact /></span><span className="sm:hidden">{units(boost.pot, boost.wigDecimals, true)}</span></>}
            </span>
          </Link>
          <ConnectButton />
        </div>
      </div>
    </header>
  );
}
