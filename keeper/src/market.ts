import type { config as Config } from "./config";
import { curveUsd, decodeCurve, findCurves, reserveUsd } from "./curves";
import { allPools, doubtful, type Pair, poolPrices, pools } from "./dexscreener";
import { type Feed, vet } from "./feed";
import { type JupiterToken, popularTokens, searchTokens, usdPrices, WSOL } from "./jupiter";
import { ETCHY_PROGRAM, identify, likelyPrograms, PROGRAMS, PUMP_PROGRAM } from "./launchpads";
import { type Category, isLiquid, isStable, shortlist } from "./listing";
import { MAJORS, pythPrices } from "./majors";
import { accounts, createdThrough, mintInfo } from "./mainnet";
import type { TokenRow, TokenStore } from "./tokens";

/** What the keeper needs to know about tokens. Local end-to-end runs replace it with fixed answers. */
export type Market = {
  prices(mints: string[]): Promise<Feed>;
  /** Always listed, whatever the filters and price checks say today. */
  majors: string[];
  /** Mints that pass each listing filter, busiest first. */
  candidates(): Promise<{ new: string[]; established: string[] }>;
  /** Looks up launchpads and quote assets of `live` tokens that aren't known yet. */
  learn(live: string[]): Promise<void>;
  /** Measures the USD liquidity of known tokens again. */
  measure(mints: string[]): Promise<void>;
  /** Whether a token someone asked for may be listed. */
  check(mint: string): Promise<Check>;
};

export type Check = { ok: true; token: TokenRow } | { ok: false; reason: string };

/** The deepest pool. A pool holds about as much value in the token as in the quote asset, so its liquidity is twice the quote side. */
export function deepestPool(pairs: Pair[], usd: Map<string, number>): { pool: string; usd: number } | null {
  return pairs.reduce<{ pool: string; usd: number } | null>((best, p) => {
    const value = 2 * (p.liquidity?.quote ?? 0) * (usd.get(p.quoteToken.address) ?? 0);
    return value > (best?.usd ?? 0) ? { pool: p.pairAddress, usd: value } : best;
  }, null);
}

export class LiveMarket implements Market {
  majors = Object.keys(MAJORS);
  private symbols = new Map<string, string>([[WSOL, "SOL"]]);
  /** The pool to price from, for tokens whose top pool on DexScreener isn't their deepest. */
  private priceFrom = new Map<string, string>();
  constructor(private store: TokenStore, private cfg: typeof Config) {}

  async prices(mints: string[]): Promise<Feed> {
    const known = this.store.all();
    const onCurve = mints.filter((m) => known.get(m)?.curve);
    const quotes = onCurve.map((m) => known.get(m)!.quoteMint!);
    const chosen = mints.filter((m) => this.priceFrom.has(m));
    const [jupiter, pairs, direct, pyth] = await Promise.all([
      usdPrices([...new Set([WSOL, ...mints, ...quotes])]), pools(mints.filter((m) => !this.priceFrom.has(m))),
      poolPrices(chosen.map((m) => this.priceFrom.get(m)!)),
      // Jupiter backs Pyth up, so losing Pyth isn't an error.
      pythPrices(mints).catch(() => new Map<string, number>()),
    ]);
    const solUsd = jupiter.get(WSOL);
    if (!solUsd) throw new Error("No SOL price");
    const pool = new Map([...pairs].map(([m, p]) => [m, Number(p[0].priceUsd)]));
    for (const m of chosen) {
      const usd = direct.get(this.priceFrom.get(m)!);
      if (usd) pool.set(m, usd);
    }
    const missing = onCurve.filter((m) => !jupiter.has(m) || !pool.has(m));
    const curves = await this.curvePrices(missing, known, jupiter);
    return { solUsd, ...vet(mints, { pyth, jupiter, pools: pool, curves }, this.cfg.maxDeviation) };
  }

  private async curvePrices(mints: string[], known: Map<string, TokenRow>, usd: Map<string, number>): Promise<Map<string, number>> {
    const out = new Map<string, number>();
    if (!mints.length) return out;
    const rows = mints.map((m) => known.get(m)!);
    const [states, info] = await Promise.all([accounts(rows.map((r) => r.curve!)), mintInfo(rows.flatMap((r) => [r.mint, r.quoteMint!]))]);
    states.forEach((a, i) => {
      const { mint, quoteMint } = rows[i];
      const curve = a && decodeCurve(a);
      const [token, quote, quoteUsd] = [info.get(mint), info.get(quoteMint!), usd.get(quoteMint!)];
      if (curve?.active && token && quote && quoteUsd) out.set(mint, curveUsd(curve, token, quote, quoteUsd));
    });
    return out;
  }

  /** Launchpad, quote asset and USD liquidity of each token. The launchpad is only looked up once. */
  async survey(tokens: (Pick<JupiterToken, "id" | "launchpad"> & Partial<Pick<JupiterToken, "firstPool">>)[], category: Category): Promise<TokenRow[]> {
    const mints = tokens.map((t) => t.id);
    const known = this.store.all();
    const unknown = mints.filter((m) => !known.has(m));
    const labels = new Map(tokens.map((t) => [t.id, t.launchpad]));
    const top = await pools(mints);
    const unsure = [...top].filter(([, [p]]) => doubtful(p)).map(([m]) => m);
    const pairs = new Map([...top, ...await allPools(unsure)]);
    const found = await findCurves(unknown, (m) => likelyPrograms(labels.get(m), category === "new"));

    // Curves that were still trading last time, read again for their reserves.
    const trading = mints.filter((m) => known.get(m)?.curve);
    const states = await accounts(trading.map((m) => known.get(m)!.curve!));
    const curves = new Map([...found].map(([m, f]) => [m, f.curve]));
    trading.forEach((m, i) => {
      const curve = states[i] && decodeCurve(states[i]);
      if (curve) curves.set(m, curve);
    });

    const oldest = new Map(unknown.filter((m) => !found.has(m) && pairs.has(m))
      .map((m) => [m, [...pairs.get(m)!].sort((a, b) => (a.pairCreatedAt ?? Infinity) - (b.pairCreatedAt ?? Infinity))[0].pairAddress]));
    const owners = await accounts([...oldest.values()]);
    const firstPool = new Map([...oldest.keys()].map((m, i) => [m, owners[i]?.owner]));

    const quoteOf = (m: string) => known.get(m)?.quoteMint ?? found.get(m)?.quote ?? pairs.get(m)?.[0].quoteToken.address ?? null;
    const quotes = [...new Set([...mints.map(quoteOf).filter((q) => q !== null), ...[...pairs.values()].flat().map((p) => p.quoteToken.address)])];
    const [usd, info] = await Promise.all([usdPrices(quotes), mintInfo(mints.map(quoteOf).filter((q) => q !== null))]);
    await this.learnSymbols(quotes.filter((q) => mints.some((m) => quoteOf(m) === q)));

    // Etchy also launches through pump.fun's program, which leaves its mark only in the creating transaction.
    const programOf = (m: string) => found.get(m)?.program ?? firstPool.get(m);
    const etchy = new Map(await Promise.all(unknown.filter((m) => m.endsWith("ETCH") && programOf(m) === PUMP_PROGRAM)
      .map(async (m) => [m, await createdThrough(m, ETCHY_PROGRAM).catch(() => null)] as const)));

    const rows: TokenRow[] = [];
    for (const t of tokens) {
      const old = known.get(t.id);
      const quoteMint = quoteOf(t.id);
      const curve = curves.get(t.id);
      const deepest = deepestPool(pairs.get(t.id) ?? [], usd);
      if (deepest && deepest.pool !== top.get(t.id)![0].pairAddress) this.priceFrom.set(t.id, deepest.pool);
      else this.priceFrom.delete(t.id);
      const [quoteUsd, quote] = [usd.get(quoteMint ?? ""), info.get(quoteMint ?? "")];
      let verdict = old?.launchpad && { launchpad: { slug: old.launchpad }, via: old.via };
      if (!verdict) {
        const program = etchy.get(t.id) ? ETCHY_PROGRAM : programOf(t.id);
        // Too much history to reach the creating transaction: only the address ending is left to go by.
        verdict = etchy.get(t.id) === null ? identify(t.id, {})
          : identify(t.id, { program: program && PROGRAMS[program] ? program : null, feeWallet: found.get(t.id)?.feeWallet, label: t.launchpad });
      }
      const row: TokenRow = {
        mint: t.id, category, launchpad: verdict.launchpad.slug, via: verdict.via, quoteMint,
        quoteSymbol: (quoteMint && this.symbols.get(quoteMint)) ?? old?.quoteSymbol ?? null,
        curve: curve?.active ? (old?.curve ?? found.get(t.id)!.address) : null,
        liquidityUsd: curve?.active
          ? quote && quoteUsd ? 2 * reserveUsd(curve, quote, quoteUsd) : null
          : deepest?.usd ?? null,
        listed: old?.listed ?? false,
        created: createdOf(t, pairs.get(t.id)) ?? old?.created ?? null,
      };
      this.store.put(row);
      rows.push(row);
    }
    return rows;
  }

  private async learnSymbols(quotes: string[]) {
    const unknown = quotes.filter((q) => !this.symbols.has(q));
    if (unknown.length) for (const t of await searchTokens(unknown)) this.symbols.set(t.id, t.symbol);
  }

  async candidates() {
    const { minLiquidityUsd, establishedLiquidityUsd } = this.cfg;
    const { fresh, established, flagged } = shortlist(await popularTokens(), Date.now() / 1000, this.cfg);
    const added = this.store.flag(flagged.map(({ token: t, reason }) => ({
      mint: t.id, symbol: t.symbol, reason, mcapUsd: t.mcap ?? t.fdv ?? null, liquidityUsd: t.liquidity ?? null,
    })), Math.floor(Date.now() / 1000));
    for (const { token: t, reason } of flagged.filter((f) => added.includes(f.token.id))) {
      console.log(`${new Date().toISOString()} flagged $${t.symbol} ${t.id}: ${reason}. Left out of the listing; GET /flagged lists them.`);
    }
    // In batches that are saved as they finish, because looking up a launchpad takes several requests.
    const deep = async (tokens: JupiterToken[], category: Category, least: number) => {
      const out: string[] = [];
      for (let i = 0; i < tokens.length; i += 25) {
        const rows = await this.survey(tokens.slice(i, i + 25), category);
        out.push(...rows.filter((r) => isLiquid(r, least)).map((r) => r.mint));
      }
      return out;
    };
    return { new: await deep(fresh, "new", minLiquidityUsd), established: await deep(established, "established", establishedLiquidityUsd) };
  }

  async learn(live: string[]) {
    const known = this.store.all();
    for (const mint of this.majors.filter((m) => known.get(m)?.category !== "majors")) {
      this.store.put({ mint, category: "majors", launchpad: null, via: "none", quoteMint: null, quoteSymbol: null, curve: null, liquidityUsd: null, listed: true });
    }
    const unknown = live.filter((m) => !known.has(m) && !MAJORS[m]);
    if (unknown.length) await this.survey(await searchTokens(unknown), "new");
  }

  async measure(mints: string[]) {
    const known = this.store.all();
    for (const category of ["new", "established"] as const) {
      const rows = mints.filter((m) => known.get(m)?.category === category).map((id) => ({ id }));
      if (rows.length) await this.survey(rows, category);
    }
  }

  async check(mint: string): Promise<Check> {
    const no = (reason: string): Check => ({ ok: false, reason });
    const old = this.store.all().get(mint);
    if (old?.category === "majors") return { ok: true, token: old };
    const [token] = await searchTokens([mint]);
    const info = (await mintInfo([mint])).get(mint);
    if (!token || !info) return no("No token with this mint trades on Solana.");
    if (isStable(token)) return no("This is a stablecoin, so its price doesn't go anywhere.");
    if (info.canMint) return no("Its creator can still mint more of it.");
    if (info.canFreeze) return no("Its creator can freeze wallets that hold it.");
    const age = token.firstPool ? Date.now() - Date.parse(token.firstPool.createdAt) : 0;
    const [row] = await this.survey([token], age > this.cfg.maxAgeDays * 86_400_000 ? "established" : "new");
    const least = `$${this.cfg.minLiquidityUsd.toLocaleString("en-US")}`;
    if (row.liquidityUsd === null) return no("Couldn't find a pool with a known price for this token.");
    if (!isLiquid(row, this.cfg.minLiquidityUsd)) return no(`It has $${Math.round(row.liquidityUsd).toLocaleString("en-US")} of liquidity. Listing needs at least ${least}.`);
    const { agreed, rejected } = await this.prices([mint]);
    if (agreed.has(mint)) return { ok: true, token: row };
    const [bad] = rejected;
    return no(bad.price && bad.reference ? "Its price sources disagree by more than 10%. Try again later." : "Fewer than two sources have a price for it.");
  }
}

/** When a token's first pool was made, in seconds: Jupiter's figure, or the oldest pair DexScreener knows. */
function createdOf(t: Partial<Pick<JupiterToken, "firstPool">>, pairs: { pairCreatedAt?: number }[] = []): number | null {
  if (t.firstPool) return Math.floor(Date.parse(t.firstPool.createdAt) / 1000);
  const oldest = Math.min(...pairs.map((p) => p.pairCreatedAt ?? Infinity));
  return Number.isFinite(oldest) ? Math.floor(oldest / 1000) : null;
}
