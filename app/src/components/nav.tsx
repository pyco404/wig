"use client";
import { LogIn, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { wigValue } from "@wig/client";
import { useBalance, useBoost } from "@/lib/chain";
import { short, sol, toSol, units } from "@/lib/format";
import { NAV, SEARCH, SIDEBAR_KEY } from "@/lib/nav";
import { useSession } from "@/lib/session";
import { useTokenPick } from "@/lib/token-pick";
import { SignInButton } from "./sign-in-button";

/** Name of a rail icon, on hover or keyboard focus. The desktop sidebar has visible labels instead. */
const Tip = ({ children }: { children: ReactNode }) => (
  <span aria-hidden className="pointer-events-none absolute top-1/2 left-full z-50 ml-3 hidden -translate-y-1/2 rounded-lg border border-line bg-panel px-2.5 py-1.5 text-sm whitespace-nowrap text-ink shadow-lg group-hover:block group-focus-visible:block side:!hidden">{children}</span>
);

/** The page of all tokens belongs to Call. */
const isCurrent = (path: string, href: string) => path === href || (path === "/tokens" && href === "/");

/** True while an on-screen keyboard covers part of the page. */
export function useKeyboard() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const view = window.visualViewport;
    if (!view || !matchMedia("(pointer: coarse)").matches) return;
    let [width, tallest] = [0, 0];
    const check = () => {
      if (window.innerWidth !== width) [width, tallest] = [window.innerWidth, 0];
      const height = view.height * view.scale;
      tallest = Math.max(tallest, height, window.innerHeight);
      const el = document.activeElement;
      const typing = el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && !["range", "checkbox", "radio", "button"].includes(el.type));
      setOpen(typing && height < tallest - 150);
    };
    check();
    view.addEventListener("resize", check);
    document.addEventListener("focusin", check);
    document.addEventListener("focusout", check);
    return () => {
      view.removeEventListener("resize", check);
      document.removeEventListener("focusin", check);
      document.removeEventListener("focusout", check);
    };
  }, []);
  return open;
}

/** Below 768px. CSS also hides it while a dialog is open. */
function MobileBar() {
  const path = usePathname();
  const { openSearch } = useTokenPick();
  const keyboard = useKeyboard();
  if (keyboard) return null;
  return (
    <div className="mobile-bar pointer-events-none fixed inset-x-0 z-40 flex gap-3 px-4 md:hidden">
      <nav aria-label="Main" className="glass pointer-events-auto grid h-16 flex-1 grid-cols-5 rounded-full px-1">
        {NAV.map(({ id, label, icon: Icon, href, active: filled }) => {
          const active = isCurrent(path, href);
          return (
            <Link key={id} href={href} aria-label={label} aria-current={active ? "page" : undefined}
              className={`grid min-w-12 place-items-center rounded-full ${active ? "text-ink" : "text-[#8A8E98]"}`}>
              {active ? filled : <Icon size={28} strokeWidth={2} aria-hidden />}
            </Link>
          );
        })}
      </nav>
      <button onClick={openSearch} aria-label="Search tokens" className="glass pointer-events-auto grid size-16 shrink-0 place-items-center rounded-full text-[#8A8E98]">
        <SEARCH.icon size={28} strokeWidth={2} aria-hidden />
      </button>
    </div>
  );
}

const item = "group relative flex h-12 w-12 items-center justify-center gap-3 rounded-xl side:w-full side:justify-start side:px-3";

function BoostPot() {
  const boost = useBoost().data;
  const value = boost ? `${toSol(wigValue(boost.pot, boost.wigPriceRaw, boost.wigDecimals)).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} SOL` : "–";
  const wig = boost ? `${units(boost.pot, boost.wigDecimals, true)} $WIG` : "";
  // An empty pot (or one not loaded yet) is a note, not a button: there's nothing to win yet.
  if (!boost || boost.pot === 0n) {
    return <Link href="/wallet#boost" className="hidden rounded-lg px-3 py-1 text-xs text-muted hover:text-ink short:hidden side:block">Boost starts at $WIG launch</Link>;
  }
  return (
    <Link href="/wallet#boost" aria-label={`Boost pot ${value}`} title={wig || undefined}
      className="group relative flex h-12 w-12 items-center justify-center rounded-xl hover:bg-[#1C1E24] short:hidden side:h-11 side:w-full side:rounded-full side:bg-accent side:px-4 side:text-sm side:font-semibold side:text-bg side:hover:bg-accent/90">
      <span aria-hidden className="size-3 rounded-full bg-accent side:hidden" />
      <span className="hidden side:inline">Boost pot <span className="num">{value}</span></span>
      <Tip>Boost pot <span className="num text-accent">{value}</span></Tip>
    </Link>
  );
}

function Account() {
  const { publicKey, openSignIn, busy } = useSession();
  const balance = useBalance().data;
  if (!publicKey) {
    return (
      <>
        <button onClick={openSignIn} disabled={busy} aria-label="Sign in" className={`${item} bg-accent text-bg disabled:opacity-50 side:hidden`}><LogIn size={22} aria-hidden /><Tip>Sign in</Tip></button>
        <SignInButton className={`${COMPACT} hidden w-full side:inline-flex`} />
      </>
    );
  }
  const key = publicKey.toBase58();
  const hue = publicKey.toBytes()[0] * 1.41;
  return (
    <Link href="/wallet" aria-label={`Your wallet ${short(key)}`} title={key} className={`${item} hover:bg-[#1C1E24] side:h-14`}>
      <span aria-hidden className="size-9 shrink-0 rounded-full" style={{ background: `linear-gradient(135deg, hsl(${hue} 70% 60%), hsl(${hue + 70} 65% 40%))` }} />
      <span className="num hidden min-w-0 text-sm side:block"><span className="block truncate">{short(key)}</span><span className="block text-xs text-muted">{balance === undefined ? "–" : sol(balance)} SOL</span></span>
      <Tip>{short(key)} · {balance === undefined ? "–" : sol(balance)} SOL</Tip>
    </Link>
  );
}

/** Drawn 36px tall, with an invisible edge that keeps the tap area at 44px. */
const COMPACT = "relative min-h-9 px-3.5 text-sm before:absolute before:inset-x-0 before:-inset-y-1";

/** Height comes from `className`. The browser tab uses the same logo. Raise `v` here and in layout.tsx when the file changes. */
const Logo = ({ className }: { className: string }) => (
  // eslint-disable-next-line @next/next/no-img-element -- a small static SVG
  <img src="/brand/wig-logo.svg?v=2" alt="" width={200} height={200} className={`w-auto shrink-0 ${className}`} />
);

/** True while the 240px sidebar shows: the `side` variant in globals.css, read in script. */
const sideShown = () => {
  const saved = document.documentElement.dataset.sidebar;
  return saved === "wide" ? matchMedia("(width >= 48rem)").matches : saved !== "rail" && matchMedia("(width >= 96rem)").matches;
};

function SidebarToggle() {
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const check = () => setWide(sideShown());
    check();
    const queries = [matchMedia("(width >= 48rem)"), matchMedia("(width >= 96rem)")];
    queries.forEach((q) => q.addEventListener("change", check));
    return () => queries.forEach((q) => q.removeEventListener("change", check));
  }, []);
  const flip = () => {
    const next = sideShown() ? "rail" : "wide";
    document.documentElement.dataset.sidebar = next;
    try { localStorage.setItem(SIDEBAR_KEY, next); } catch { /* private mode: it lasts until reload */ }
    setWide(next === "wide");
  };
  const label = wide ? "Collapse sidebar" : "Expand sidebar";
  return (
    <button onClick={flip} aria-label={label} aria-expanded={wide} className={`${item} text-[#8A8E98] hover:bg-[#1C1E24] hover:text-ink short:hidden side:h-10`}>
      <PanelLeftOpen size={22} aria-hidden className="shrink-0 side:hidden" />
      <PanelLeftClose size={22} aria-hidden className="hidden shrink-0 side:block" />
      <span className="hidden text-sm side:inline">Collapse</span>
      <Tip>{label}</Tip>
    </button>
  );
}

/** From 768px: a 72px icon rail, which becomes a 240px sidebar with labels at 1536px or when the user opens it. */
function Sidebar() {
  const path = usePathname();
  const { openSearch, searching } = useTokenPick();
  const search = (className: string) => (
    <button onClick={openSearch} aria-label="Search tokens" aria-haspopup="dialog" aria-expanded={searching} className={`${item} text-[#8A8E98] hover:text-ink ${className}`}>
      <SEARCH.icon size={24} aria-hidden className="shrink-0" /><span className="hidden side:inline">{SEARCH.label}</span><Tip>{SEARCH.label}</Tip>
    </button>
  );
  return (
    <aside aria-label="Sidebar" className="fixed inset-y-0 left-0 z-40 hidden w-[72px] flex-col items-center border-r border-line bg-bg py-4 short:py-2 md:flex side:w-60 side:items-stretch side:px-3">
      <Link href="/" aria-label="wig.fun home" className="mb-5 shrink-0 rounded-xl short:mb-1 side:self-start side:px-3">
        <Logo className="h-10 side:h-11" />
      </Link>
      <nav aria-label="Main" className="flex flex-col gap-2 short:gap-0">
        {/* Search comes first on desktop and last on the rail. Two copies keep the tab order matching what's shown. */}
        {search("hidden side:flex")}
        {NAV.map(({ id, label, icon: Icon, href }) => {
          const active = isCurrent(path, href);
          return (
            <Link key={id} href={href} aria-label={label} aria-current={active ? "page" : undefined}
              className={`${item} ${active ? "bg-[#1C1E24] text-ink" : "text-[#8A8E98] hover:text-ink"}`}>
              <Icon size={24} aria-hidden className="shrink-0" /><span className="hidden font-medium side:inline">{label}</span><Tip>{label}</Tip>
            </Link>
          );
        })}
        {search("side:hidden")}
      </nav>
      <div className="mt-auto flex flex-col items-center gap-2 side:items-stretch side:gap-3"><BoostPot /><Account /><SidebarToggle /></div>
    </aside>
  );
}

/** Below 768px only. */
function PhoneBar() {
  const { publicKey } = useSession();
  const balance = useBalance().data;
  return (
    <header className="flex h-14 items-center justify-between border-b border-line px-4 md:hidden">
      {/* The drawing has 3px of empty space at its left, so this lines the tablet itself up with the cards. */}
      <Link href="/" aria-label="wig.fun home" className="-ml-[3px] flex h-11 min-w-11 items-center">
        <Logo className="h-9" />
      </Link>
      {publicKey ? (
        <Link href="/wallet" aria-label="Your balance" className="flex h-11 items-center">
          <span className="num flex h-9 items-center rounded-full border border-line bg-panel px-3.5 text-sm">{balance === undefined ? "–" : sol(balance)} SOL</span>
        </Link>
      ) : <SignInButton className={COMPACT} />}
    </header>
  );
}

/** 768 to 1279px only: page title and sign-in. */
function TabletBar() {
  const path = usePathname();
  return (
    <header className="hidden min-h-15 items-center justify-between border-b border-line px-4 py-2 md:flex xl:hidden">
      <p aria-hidden className="font-head text-lg font-bold">{NAV.find((n) => isCurrent(path, n.href))?.label ?? "wig.fun"}</p>
      <SignInButton className={COMPACT} />
    </header>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  return (
    <>
      <Sidebar />
      <div className="shell md:pl-[72px] side:pl-60"><PhoneBar /><TabletBar />{children}</div>
      <MobileBar />
    </>
  );
}
