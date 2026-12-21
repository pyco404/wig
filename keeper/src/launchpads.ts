export type Launchpad = { name: string; slug: string; icon: string; url: string };

const pad = (name: string, slug: string, url: string): Launchpad => ({ name, slug, icon: `/launchpads/${slug}.png`, url });

const PUMP = pad("pump.fun", "pumpfun", "https://pump.fun");
const STONKFUN = pad("StonkFun", "stonkfun", "https://www.stonkfun.xyz");
const LETSBONK = pad("LetsBonk", "letsbonk", "https://letsbonk.fun");
const ETCHY = pad("Etchy", "etchy", "https://etchy.fun");
const MOONSHOT = pad("Moonshot", "moonshot", "https://moonshot.com");
const BELIEVE = pad("Believe", "believe", "https://believe.app");
const LAUNCHLAB_PAD = pad("Raydium LaunchLab", "launchlab", "https://raydium.io/launchpad");
const DBC_PAD = pad("Meteora DBC", "meteora-dbc", "https://www.meteora.ag");
export const OTHER = pad("Other", "other", "");

export const PUMP_PROGRAM = "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P";
export const LAUNCHLAB_PROGRAM = "LanMV9sAd7wArD4vJFi2qDdfnVhFxYSUg6eADduJ3uj";
export const DBC_PROGRAM = "dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN";
export const ETCHY_PROGRAM = "EtchyCPrSYXREi3j2GpLuKH5vwL3pE2XYopH9UMsjVdb";

/** Launch platforms by the program that made the token. */
export const PROGRAMS: Record<string, Launchpad> = {
  [PUMP_PROGRAM]: PUMP,
  pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA: pad("PumpSwap", "pumpswap", "https://swap.pump.fun"),
  [LAUNCHLAB_PROGRAM]: LAUNCHLAB_PAD,
  [DBC_PROGRAM]: DBC_PAD,
  // Creates coins on pump.fun's program, on the user's behalf.
  [ETCHY_PROGRAM]: ETCHY,
  // Moonshot's own curve, before it moved to Meteora.
  MoonCVVNZFSYkqNXP6bxHLPL6QQJiMagDL3qcqUQTrG: MOONSHOT,
};

/**
 * Platforms that share LaunchLab or Meteora DBC, by the wallet their config pays fees to. A config's name is
 * free text that anyone can copy; the wallet isn't worth copying.
 */
export const FEE_WALLETS: Record<string, Launchpad> = {
  "5CEbueQnq1Ym2uSSx2xXds3jQAqT1BDnkA59RZobSPAG": STONKFUN,
  YvWXoyyRpD5fPVZHZV6SY8NS1nuTFmyewxudD3mwuE3: LETSBONK,
  "3ZesBXR33cL6pYiuRxE7mH3khLN3kQVxtbMrQxsnLi28": LETSBONK,
  CwvyvNt9DrvcVjtaPCmkdhsquoNshxFRta7HyzJxSVEw: ETCHY,
  "5wkyL2FLEcyUUgc3UeGntHTAfWfzDrVuxMnaMm7792Gk": MOONSHOT,
};

/** Jupiter's own labels. Used when the chain only says "a Meteora DBC token": Believe has no config of its own. */
const LABELS: Record<string, Launchpad> = {
  "pump.fun": PUMP, stonkfun: STONKFUN, "letsbonk.fun": LETSBONK, etchy: ETCHY, moonshot: MOONSHOT, believe: BELIEVE,
  "raydium-launchlab": LAUNCHLAB_PAD, "met-dbc": DBC_PAD,
};
/**
 * Shared programs worth searching for a token's curve, going by its label. An unlabelled token is searched for
 * in both while it's new; an old one that nobody has labelled came from somewhere else.
 */
export function likelyPrograms(label: string | undefined, isNew: boolean): string[] {
  const pad = label && LABELS[label.toLowerCase()];
  if (!pad) return isNew ? [LAUNCHLAB_PROGRAM, DBC_PROGRAM] : [];
  if (pad === PUMP) return [];
  if (pad === STONKFUN || pad === LETSBONK || pad === LAUNCHLAB_PAD) return [LAUNCHLAB_PROGRAM];
  return [DBC_PROGRAM];
}

/** Anyone can grind an address ending, so this is the last resort. */
const SUFFIXES: [string, Launchpad][] = [["pump", PUMP], ["bonk", LETSBONK], ["ETCH", ETCHY], ["moon", MOONSHOT]];

export type Evidence = {
  /** The program that owns the token's curve, or its first pool. */
  program?: string | null;
  /** Where that curve's platform collects fees. */
  feeWallet?: string | null;
  label?: string | null;
};
export type Verdict = { launchpad: Launchpad; via: "program" | "label" | "suffix" | "none" };

export function identify(mint: string, e: Evidence): Verdict {
  const platform = e.feeWallet ? FEE_WALLETS[e.feeWallet] : undefined;
  if (platform) return { launchpad: platform, via: "program" };
  const program = e.program ? PROGRAMS[e.program] : undefined;
  const label = e.label ? LABELS[e.label.toLowerCase()] : undefined;
  const shared = e.program === LAUNCHLAB_PROGRAM || e.program === DBC_PROGRAM;
  if (program && !(shared && label && label !== program)) return { launchpad: program, via: "program" };
  if (label) return { launchpad: label, via: "label" };
  const suffix = SUFFIXES.find(([end]) => mint.endsWith(end))?.[1];
  return suffix ? { launchpad: suffix, via: "suffix" } : { launchpad: OTHER, via: "none" };
}

const ALL = [...Object.values(PROGRAMS), ...Object.values(FEE_WALLETS), BELIEVE, OTHER];
export const bySlug = (slug: string): Launchpad => ALL.find((l) => l.slug === slug) ?? OTHER;
