import { WEEK } from "./report";
import { treasuryStatus, type TreasuryLog } from "./treasury";
import { timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage } from "node:http";
import { PublicKey } from "@solana/web3.js";
import { DEADLINE_HOURS, PRICE_SCALE } from "@wig/client";
import type { Chain } from "./chain";
import type { Keeper } from "./keeper";
import type { OddsStore } from "./odds-store";
import { RULES } from "./odds";
import type { CallRequest } from "./quotes";
import type { FundingFlags } from "./screen";
import { toPublic, type TokenStore } from "./tokens";

const MAX_BODY = 2_000;
export class BadRequest extends Error {}

export const key = (v: unknown): PublicKey => {
  try {
    return new PublicKey(String(v));
  } catch {
    throw new BadRequest("That isn't a Solana address.");
  }
};

export async function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  let text = "";
  for await (const chunk of req) if ((text += chunk).length > MAX_BODY) throw new BadRequest("Request too large");
  try {
    return JSON.parse(text);
  } catch {
    throw new BadRequest("Bad JSON");
  }
}

/** A call request from the app. `target` is a USD price; `stake` is lamports. */
export function readCall(b: Record<string, unknown>): CallRequest {
  const risk = Number(b.risk), hours = Number(b.hours), target = Number(b.target);
  if (b.side !== "up" && b.side !== "down") throw new BadRequest("Pick Up or Down.");
  if (!DEADLINE_HOURS.includes(hours as (typeof DEADLINE_HOURS)[number])) throw new BadRequest("Pick one of the listed deadlines.");
  if (!(target > 0) || !Number.isFinite(target) || target * PRICE_SCALE >= 2 ** 63) throw new BadRequest("Bad target price.");
  if (!Number.isInteger(risk) || risk < 5 || risk > 100 || risk % 5) throw new BadRequest("Risk must be 5 to 100, in steps of 5.");
  if (!/^[1-9]\d{0,18}$/.test(String(b.stake))) throw new BadRequest("Bad stake.");
  return { user: key(b.user), mint: key(b.mint), side: b.side, hours, target, stake: BigInt(String(b.stake)), risk };
}

const sol = (v: { toString(): string } | bigint) => Number(v.toString()) / 1e9;

/**
 * GET /tokens: what the keeper knows about each token.
 * GET /flagged: tokens left out of the listing because their market cap can't be trusted, for review.
 * GET /check?mint=: whether a token can be called, and if not, why.
 * GET /odds?mint=: the target slider for each side and deadline.
 * POST /quote: a transaction placing one call on signed terms, for the caller to sign.
 * POST /price: the odds a call would get, unsigned: for practice calls.
 * GET /vault: the vault's balance, open liability, all-time results and edge.
 * GET /leaderboard?days=: wallets by profit, with hit rates.
 * GET /calls?user=: a wallet's settled calls, including ones closed on chain.
 * GET /analytics?days=: settled calls by deadline.
 * GET /flags: wallets first funded by the same wallet, for review.
 * GET /treasury: the vault's and the boost pot's balances and free balances, and every admin deposit and withdrawal.
 * GET /report: the weekly report (P&L by direction and by token age), as Markdown. Written once a week.
 * GET /health: 200 while the API runs. The only route open without `token`.
 *
 * With `token` set, every other request needs `authorization: Bearer <token>`: the app sends it from its server.
 */
export function serveApi(deps: { tokens: TokenStore; odds: OddsStore; funding: FundingFlags; chain: Chain; keeper: Pick<Keeper, "check" | "odds" | "quote" | "price" | "writeReport">; treasury?: TreasuryLog }, port: number, host: string, token: string | null = null) {
  const expected = token ? Buffer.from(`Bearer ${token}`) : null;
  const allowed = (req: IncomingMessage) => {
    if (!expected) return true;
    const got = Buffer.from(req.headers.authorization ?? "");
    return got.length === expected.length && timingSafeEqual(got, expected);
  };
  const { tokens, odds, funding, chain, keeper, treasury } = deps;
  const days = (url: URL) => {
    const d = Number(url.searchParams.get("days") ?? 0);
    if (!(d >= 0)) throw new BadRequest("Bad number of days.");
    return d ? Math.floor(Date.now() / 1000 - d * 86400) : 0;
  };
  return createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://keeper");
    const reply = (status: number, value: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(value));
    };
    try {
      const route = `${req.method} ${url.pathname}`;
      if (route === "GET /health") return reply(200, { ok: true });
      if (!allowed(req)) return reply(401, { error: "Unauthorized" });
      if (route === "GET /tokens") return reply(200, [...tokens.all().values()].map(toPublic));
      if (route === "GET /flagged") return reply(200, tokens.flagged());
      if (route === "GET /check") {
        const v = await keeper.check(key(url.searchParams.get("mint")).toBase58());
        return reply(200, v.ok ? { ok: true, token: toPublic(v.token) } : v);
      }
      if (route === "GET /odds") {
        const o = await keeper.odds(key(url.searchParams.get("mint")).toBase58());
        return reply("error" in o ? 409 : 200, o);
      }
      if (route === "POST /quote") {
        const q = await keeper.quote(readCall(await readBody(req)));
        return reply("error" in q ? 409 : 200, q);
      }
      if (route === "POST /price") {
        const b = await readBody(req);
        const { mint, side, hours, target } = readCall({ ...b, user: PublicKey.default.toBase58(), stake: "1", risk: 100 });
        const p = await keeper.price({ mint, side, hours, target });
        return reply("error" in p ? 409 : 200, p);
      }
      if (route === "GET /vault") {
        const { house, balance, capital } = await chain.vault();
        const kept = sol(house.totalKept), paid = sol(house.totalPaid), hitAtRisk = sol(house.totalHitAtRisk);
        const c = odds.calibration(), y = odds.calibration(true);
        const now = Math.floor(Date.now() / 1000);
        return reply(200, {
          balance: sol(balance), capital: sol(capital), openLiability: sol(house.openLiability), openStake: sol(house.openStake),
          calls: house.calls.toNumber(), hits: house.hits.toNumber(), kept, paid,
          // What the vault made, over the at-risk SOL it took on: at-risk kept from misses, less what hits won on top of theirs.
          profit: kept - (paid - hitAtRisk), edge: kept + hitAtRisk > 0 ? (kept - (paid - hitAtRisk)) / (kept + hitAtRisk) : null,
          swept: sol(house.totalSwept), deposited: sol(house.deposited), withdrawn: sol(house.withdrawn),
          shownChance: c.calls ? c.shown : null, hitRate: c.calls ? c.hits / c.calls : null, calibrated: c.calls,
          young: { calls: y.calls, shownChance: y.calls ? y.shown : null, hitRate: y.calls ? y.hits / y.calls : null },
          // Vault P&L by direction and by token age, over the last 7 days and all time.
          pnl: { week: odds.pnl(now - WEEK), all: odds.pnl(0) },
          limits: {
            maxPayoutPct: house.params.maxPayoutBps / 100, maxTokenOpenPct: house.params.maxTokenOpenBps / 100,
            maxTotalOpenPct: house.params.maxTotalOpenBps / 100, maxTokenDailyPct: house.params.maxTokenDailyBps / 100,
            maxMultiplier: house.params.maxMultiplierBps / 10_000, paused: house.params.paused, youngPayoutPct: RULES.youngPayoutBps / 100,
          },
        });
      }
      if (route === "GET /leaderboard") return reply(200, odds.leaderboard(days(url)));
      if (route === "GET /calls") return reply(200, odds.results(key(url.searchParams.get("user")).toBase58()));
      if (route === "GET /analytics") return reply(200, odds.analytics(days(url)));
      if (route === "GET /report") return reply(200, keeper.writeReport());
      if (route === "GET /treasury") {
        // Public: what the vault and the boost pot hold and may give up, and every admin move. Amounts as strings.
        const s = await treasuryStatus(chain);
        const str = (o: object) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === "bigint" ? String(v) : v]));
        return reply(200, { admin: s.admin, vault: str(s.vault), boost: str(s.boost), moves: (treasury?.list() ?? []).map(str) });
      }
      if (route === "GET /flags") return reply(200, funding.groups());
      reply(404, { error: "Not found" });
    } catch (e) {
      if (!(e instanceof BadRequest)) console.log(`${new Date().toISOString()} FAILED ${url.pathname}: ${(e as Error).message}`);
      reply(e instanceof BadRequest ? 400 : 502, { error: e instanceof BadRequest ? e.message : "Couldn't do that right now. Try again." });
    }
  }).listen(port, host);
}
