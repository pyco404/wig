"use client";
import { useState, type ReactNode } from "react";
import { wigValue, type SideName } from "@wig/client";
import { useBoost } from "@/lib/chain";
import { sol, units } from "@/lib/format";
import type { Launchpad, Token } from "@/lib/types";

export function Avatar({ token, size = 36 }: { token?: Token; size?: number }) {
  const [broken, setBroken] = useState<string | null>(null);
  const style = { width: size, height: size };
  return token?.icon && broken !== token.icon ? (
    // eslint-disable-next-line @next/next/no-img-element -- icons come from arbitrary hosts
    <img key={token.icon} src={token.icon} alt="" style={style} onError={() => setBroken(token.icon)} className="shrink-0 rounded-full bg-line object-cover" />
  ) : (
    <span aria-hidden style={style} className="grid shrink-0 place-items-center rounded-full bg-line font-head text-sm font-bold text-muted">
      {token?.symbol[0]?.toUpperCase() ?? "?"}
    </span>
  );
}

export const PadIcon = ({ pad }: { pad: Launchpad }) => (
  // eslint-disable-next-line @next/next/no-img-element -- a small static PNG
  <img src={pad.icon} alt="" width={16} height={16} className="size-4 shrink-0 rounded" />
);

export const SideTag = ({ side }: { side: SideName }) => (
  <span className="inline-flex items-center gap-1.5">
    <span aria-hidden className={`size-2 rounded-full ${side === "up" ? "bg-up" : "bg-down"}`} />
    {side === "up" ? "↑ Up" : "↓ Down"}
  </span>
);

/** Raw $WIG as "X $WIG (~Y SOL)", at the current on-chain price. */
export function Wig({ raw, plus = false, compact = false }: { raw: bigint; plus?: boolean; compact?: boolean }) {
  const boost = useBoost().data;
  if (!boost) return <>–</>;
  return (
    <span className="whitespace-nowrap">
      {plus && "+"}{units(raw, boost.wigDecimals, compact)} $WIG{" "}
      <span className="opacity-75">(~{sol(wigValue(raw, boost.wigPriceRaw, boost.wigDecimals))} SOL)</span>
    </span>
  );
}

/** Says where the win fee goes. Nothing for rounds without one. */
export const FeeNote = ({ bps, className = "" }: { bps: number | undefined; className?: string }) =>
  bps ? <p className={`text-xs text-muted ${className}`}>{bps / 100}% of winnings goes to the $WIG boost pot, already taken off above.</p> : null;

/** Status or error line under a form. */
export const Notice = ({ children, error }: { children: ReactNode; error?: boolean }) => (
  <p role={error ? "alert" : "status"} className="flex gap-2 text-sm">
    <span aria-hidden className={error ? "text-down" : "text-up"}>{error ? "✕" : "✓"}</span>
    <span>{children}</span>
  </p>
);

export const Empty = ({ children }: { children: ReactNode }) => (
  <p className="px-4 py-8 text-center text-sm text-muted">{children}</p>
);

export const Page = ({ title, intro, children }: { title: string; intro: string; children: ReactNode }) => (
  <main className="mx-auto max-w-[1100px] space-y-4 px-4 py-6">
    {/* The tablet top bar already shows the title. */}
    <h1 className="text-3xl font-bold md:max-xl:sr-only">{title}</h1>
    <p className="max-w-[65ch] text-muted">{intro}</p>
    {children}
  </main>
);
