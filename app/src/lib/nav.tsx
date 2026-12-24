import type { ReactNode } from "react";
import { Landmark, Layers, Search, Target, Trophy, Wallet, type LucideIcon } from "lucide-react";

/** `active`: the filled icon the mobile bar shows for the current page. */
export type NavItem = { id: string; label: string; icon: LucideIcon; href: string; active: ReactNode };

/** Lucide's Wallet is drawn with open lines, which can't be filled. */
const WalletFilled = () => (
  <svg width={28} height={28} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path fill="currentColor" d="M5 3h13a1 1 0 0 1 1 1v3h1a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z" />
    <path stroke="#121317" d="M5.5 7H19M22 12h-4a2 2 0 0 0 0 4h4" />
  </svg>
);

/** Shared by the mobile bar, the tablet rail and the desktop sidebar. */
export const NAV: NavItem[] = [
  { id: "call", label: "Call", icon: Target, href: "/", active: <Target size={28} aria-hidden strokeWidth={2.5} /> },
  { id: "calls", label: "My calls", icon: Layers, href: "/calls", active: <Layers size={28} aria-hidden className="[&>path:first-child]:fill-current" /> },
  { id: "leaderboard", label: "Leaderboard", icon: Trophy, href: "/leaderboard", active: <Trophy size={28} aria-hidden className="fill-current" /> },
  { id: "vault", label: "Vault", icon: Landmark, href: "/vault", active: <Landmark size={28} aria-hidden strokeWidth={2.5} /> },
  { id: "wallet", label: "Wallet", icon: Wallet, href: "/wallet", active: <WalletFilled /> },
];
/** Opens the token search instead of a page. */
export const SEARCH = { id: "search", label: "Search", icon: Search } as const;

/** localStorage key for the sidebar, "wide" or "rail". The script in layout.tsx puts it on <html data-sidebar> before the first paint. */
export const SIDEBAR_KEY = "wig.sidebar";
