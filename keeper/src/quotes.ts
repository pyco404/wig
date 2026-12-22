// The odds the app shows, and the signed quotes calls are placed with.
import { createPrivateKey, randomBytes, sign } from "node:crypto";
import { PublicKey, type Keypair } from "@solana/web3.js";
import { encodeQuote, MULTIPLIER_ONE, PRICE_SCALE, type Quote, type SideName } from "@wig/client";
import { type PriceHistory, returns } from "./history";
import { DEADLINES, type Dir, moves, pumpCost, quote, RULES, sigmaOf, type Table, type Tier, zOf, zRange, youngSigma } from "./odds";

/** What the vault can still take on, in lamports. Mirrors the limits place_call checks. */
export type Room = {
  capital: bigint; open: bigint; tokenOpen: bigint; paidToday: bigint;
  params: { maxPayoutBps: number; maxTokenOpenBps: number; maxTotalOpenBps: number; maxTokenDailyBps: number; maxMultiplierBps: number; paused: boolean };
};

const share = (v: bigint, bps: number) => (v * BigInt(bps)) / 10_000n;
const max0 = (v: bigint) => (v > 0n ? v : 0n);

/** The largest payout one more call on this token could have, before the pump-cost limit. */
export function payoutRoom(r: Room): bigint {
  const p = r.params;
  return [
    share(r.capital, p.maxPayoutBps),
    share(r.capital, p.maxTokenOpenBps) - r.tokenOpen,
    share(r.capital, p.maxTokenDailyBps) - r.paidToday - r.tokenOpen,
    share(r.capital, p.maxTotalOpenBps) - r.open,
  ].map(max0).reduce((a, b) => (a < b ? a : b));
}

/** The most one more call on this market can pay out: young tokens are held to a smaller share of the vault. */
export function callRoom(m: Pick<Market, "tier">, r: Room): bigint {
  const room = payoutRoom(r);
  if (m.tier !== "young") return room;
  const young = share(r.capital, RULES.youngPayoutBps);
  return young < room ? young : room;
}

/** The payout cap from what moving the price to the target would cost: a quarter of it. Majors: none. */
export function pumpLimit(quoteReserveSol: number | null, entry: number, target: number): bigint {
  if (quoteReserveSol === null) return 2n ** 63n;
  return BigInt(Math.floor((pumpCost(quoteReserveSol, entry, target) * 1e9) / 4));
}

/** A token's state for pricing calls. */
export type Market = {
  mint: string; tier: Tier; major: boolean;
  /** USD: the 1-minute TWAP, how far it moves (hourly σ of 5-minute returns), and the majors' 72h log change. */
  entry: number; sigma: number; drift: number;
  /** The quote side of its deepest pool, in SOL, for the pump-cost limit. Null for majors. */
  quoteReserveSol: number | null;
};

export type Refusal = { error: string };

/** Hourly σ, 24h movement and 72h drift from 5-minute bars, or why there's too little history. */
export function measure(history: PriceHistory, mint: string, major: boolean, entry: number, now: number): { sigma: number; drift: number } | Refusal {
  const back = major ? RULES.driftHours * 12 + 1 : 288;
  const { prices } = history.bars(mint, now, back);
  const day = prices.subarray(prices.length - 288);
  const recent = returns(day.subarray(day.length - RULES.sigmaBars - 1));
  if (recent.length < RULES.sigmaBars * 0.8 || day.filter(Number.isFinite).length < 288 * 0.8) return { error: "We don't have enough price history for this token yet. Try again in a few minutes." };
  if (!moves(day.filter(Number.isFinite))) return { error: "This token's price barely moves, so there's nothing to call." };
  const sigma = sigmaOf(recent);
  if (!(sigma >= RULES.minSigma)) return { error: "This token's price barely moves, so there's nothing to call." };
  if (!major) return { sigma, drift: 0 };
  const then = prices[0];
  if (!(then > 0)) return { error: "We don't have 3 days of price history for this token yet." };
  return { sigma, drift: Math.log(entry / then) };
}

/** Hourly σ for a token whose history began at `born`, less than a day ago, from every bar since. */
export function measureYoung(history: PriceHistory, mint: string, born: number, now: number): { sigma: number; drift: number } | Refusal {
  const count = Math.floor((now - born) / 300);
  const { prices } = history.bars(mint, now, count);
  if (prices.filter(Number.isFinite).length < count * 0.9) return { error: "Loading this token's price history. Try again in a minute." };
  const sigma = youngSigma(prices.map((p) => (Number.isFinite(p) ? p : 0)));
  if (sigma === null) return { error: "This token's price barely moves, so there's nothing to call." };
  return { sigma, drift: 0 };
}

const way = (d: Dir) => (d === "up" ? 1 : -1);

/** The target price `z` σ√T away net of trend: the inverse of zOf. */
export function targetAt(m: Market, dir: Dir, hours: number, z: number) {
  const lean = (way(dir) * RULES.driftWeight * m.drift * hours) / RULES.driftHours;
  return m.entry * Math.exp(way(dir) * (z * m.sigma * Math.sqrt(hours) + lean));
}

/**
 * The closest and furthest target offered, as distance net of trend. The closest has to be 0.5σ√T from the entry both
 * net and raw: when the trend runs away from the target, a target right next to the price would otherwise count as far.
 */
export function targetRange(table: Table, m: Market, dir: Dir, hours: number): [number, number] | null {
  const range = zRange(table, m.tier, dir, hours, m.sigma);
  if (!range) return null;
  const scale = m.sigma * Math.sqrt(hours);
  const lean = (way(dir) * RULES.driftWeight * m.drift * hours) / RULES.driftHours;
  const lo = Math.max(range[0], (RULES.minZ * scale - lean) / scale);
  return lo <= range[1] ? [lo, range[1]] : null;
}

export type CurvePoint = { target: number; chance: number; multiplier: number; maxPayout: string };
export type Odds = {
  mint: string; tier: Tier; entry: number; sigma: number; at: number;
  /** Less than a day of price history: odds from the pooled young-token bucket, which are less certain. */
  young: boolean;
  /** For each side and deadline in hours: the slider's points, closest target first. Empty when nothing can be offered. */
  curves: Record<SideName, Record<number, CurvePoint[]>>;
};

/** The slider for every side and deadline: `steps` targets spread evenly over each range. */
export function oddsFor(table: Table, m: Market, room: bigint, now: number, steps = 24): Odds {
  const curves = { up: {}, down: {} } as Odds["curves"];
  for (const dir of ["up", "down"] as const) {
    for (const hours of DEADLINES) {
      const range = targetRange(table, m, dir, hours);
      curves[dir][hours] = [];
      if (!range) continue;
      for (let i = 0; i < steps; i++) {
        const z = range[0] + ((range[1] - range[0]) * i) / (steps - 1);
        const target = targetAt(m, dir, hours, z);
        const q = quote(table, m.tier, dir, hours, Math.min(z, range[1]), m.sigma);
        if (!q) continue;
        const limit = pumpLimit(m.quoteReserveSol, m.entry, target);
        curves[dir][hours].push({ target, chance: q.chance, multiplier: Math.floor(q.multiplier * 100) / 100, maxPayout: (limit < room ? limit : room).toString() });
      }
    }
  }
  return { mint: m.mint, tier: m.tier, entry: m.entry, sigma: m.sigma, at: now, young: m.tier === "young", curves };
}

export type CallRequest = { user: PublicKey; mint: PublicKey; side: SideName; hours: number; target: number; stake: bigint; risk: number };

/** What a quote was priced from, for the log. */
export type Priced = { quote: Quote; z: number; chance: number; multiplier: number; thin: boolean };

/** The quote for one call, or why it can't be made. Doesn't screen the caller. */
export function priceCall(table: Table, m: Market, r: CallRequest, room: Room, now: number, ttl: number): Priced | Refusal {
  if (room.params.paused) return { error: "Calls are paused right now." };
  if (!DEADLINES.includes(r.hours as (typeof DEADLINES)[number])) return { error: "Pick one of the listed deadlines." };
  const range = targetRange(table, m, r.side, r.hours);
  if (!range) return { error: "No targets can be offered on this token for that deadline right now." };
  if (r.side === "up" ? r.target <= m.entry : r.target >= m.entry) return { error: `An ${r.side === "up" ? "Up call's target is above" : "Down call's target is below"} the price.` };
  const z = zOf(m.entry, r.target, m.sigma, r.hours, m.drift);
  // A little slack, as the price may have moved since the slider was drawn.
  if (z < range[0] - 1e-6) return { error: "That target is too close now: the price has moved. Pick it again." };
  if (z > range[1] + 1e-6) return { error: "That target is too far now: the price has moved. Pick it again." };
  const q = quote(table, m.tier, r.side, r.hours, Math.min(Math.max(z, range[0]), range[1]), m.sigma);
  if (!q) return { error: "No odds for that target right now." };
  const multiplierBps = Math.min(Math.floor(q.multiplier * MULTIPLIER_ONE), room.params.maxMultiplierBps);
  const atRisk = (r.stake * BigInt(r.risk)) / 100n;
  const payout = (atRisk * BigInt(multiplierBps)) / BigInt(MULTIPLIER_ONE);
  const pump = pumpLimit(m.quoteReserveSol, m.entry, r.target);
  const most = callRoom(m, room);
  if (payout > most) return { error: `The vault can pay at most ${(Number(most) / 1e9).toFixed(3)} SOL on this call right now. Lower your stake or risk.` };
  if (payout > pump) return { error: `This token's pool is thin, so a win here can pay at most ${(Number(pump) / 1e9).toFixed(3)} SOL. Lower your stake or risk.` };
  const toChain = (usd: number) => BigInt(Math.round(usd * PRICE_SCALE));
  const quoteMsg: Quote = {
    user: r.user, mint: r.mint, side: r.side, entryPrice: toChain(m.entry), targetPrice: toChain(r.target), duration: r.hours * 3600,
    stake: r.stake, risk: r.risk, multiplierBps, chanceBps: Math.round(q.chance * 10_000),
    // The program holds the call to `maxPayout`, so the young-token cap is enforced on-chain too.
    maxPayout: m.tier === "young" && most < pump ? most : pump, expiresTs: now + ttl,
    nonce: randomBytes(8).readBigUInt64LE() >> 1n,
  };
  if (quoteMsg.entryPrice === 0n || quoteMsg.targetPrice === 0n || quoteMsg.targetPrice === quoteMsg.entryPrice) return { error: "This token's price is too small to call." };
  return { quote: quoteMsg, z, chance: q.chance, multiplier: multiplierBps / MULTIPLIER_ONE, thin: q.thin };
}

/** The keeper's Ed25519 signature over a quote. */
export function signQuote(signer: Keypair, q: Quote): { message: Buffer; signature: Buffer } {
  const message = encodeQuote(q);
  const key = createPrivateKey({
    key: Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), Buffer.from(signer.secretKey.subarray(0, 32))]),
    format: "der", type: "pkcs8",
  });
  return { message, signature: sign(null, message, key) };
}

