"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useBoost } from "@/lib/chain";
import { short, units } from "@/lib/format";
import { useSession } from "@/lib/session";
import { Wig } from "./ui";

const NAV = [["/", "Rounds"], ["/leaderboard", "Leaderboard"], ["/calls", "My calls"], ["/boost", "$WIG Boost"]] as const;

export function SignInButton({ className = "" }: { className?: string }) {
  const { publicKey, kind, busy, embedded, openSignIn, signOut } = useSession();
  const chip = `btn num border border-line bg-panel text-sm hover:border-muted ${className}`;
  if (publicKey) {
    const key = publicKey.toBase58();
    return kind === "embedded" ? (
      <Link href="/wallet" title={key} aria-label={`Wallet ${short(key)}`} className={chip}>{short(key)}</Link>
    ) : (
      <button onClick={() => signOut()} title={`${key} (click to sign out)`} aria-label={`Sign out ${short(key)}`} className={chip}>{short(key)}</button>
    );
  }
  if (embedded?.loggedIn && embedded.error) {
    return <button onClick={embedded.retry} title={embedded.error} className={chip}>Retry wallet setup</button>;
  }
  return (
    <button onClick={openSignIn} disabled={busy} className={`btn bg-accent font-semibold text-bg hover:bg-accent/90 ${className}`}>
      {busy ? "Signing in…" : "Sign in"}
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
          {/* eslint-disable-next-line @next/next/no-img-element -- a small static SVG */}
          <img src="/brand/logo-mark.svg" alt="wig.fun" width={36} height={28} className="h-7 w-auto shrink-0" />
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
          <SignInButton />
        </div>
      </div>
    </header>
  );
}
