import { createServer, type IncomingMessage } from "node:http";
import { PublicKey } from "@solana/web3.js";
import { EXPIRIES, type SideName } from "@wig/client";
import type { Keeper, OpenRequest } from "./keeper";
import { toPublic, type TokenStore } from "./tokens";
import type { VolumeStore } from "./volume";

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

export function readOpen(b: Record<string, unknown>): OpenRequest {
  const duration = Number(b.duration);
  if (!Object.values(EXPIRIES).some((e) => e.includes(duration))) throw new BadRequest("Pick one of the listed expiries.");
  return { mint: key(b.mint), user: key(b.user), duration, ...readCall(b), holds: b.holds === true };
}

export function readCall(b: Record<string, unknown>): { side: SideName; stake: bigint; risk: number } {
  const risk = Number(b.risk);
  if (b.side !== "up" && b.side !== "down") throw new BadRequest("Pick Up or Down.");
  if (!Number.isInteger(risk) || risk < 5 || risk > 100 || risk % 5) throw new BadRequest("Risk must be 5 to 100, in steps of 5.");
  if (!/^[1-9]\d{0,18}$/.test(String(b.stake))) throw new BadRequest("Bad stake.");
  return { side: b.side, stake: BigInt(String(b.stake)), risk };
}

/** Same answer for a minute, and concurrent requests share one lookup. */
function remember<T>(load: (key: string) => Promise<T>, ttl = 60_000) {
  const seen = new Map<string, { at: number; value: Promise<T> }>();
  return (k: string): Promise<T> => {
    const hit = seen.get(k);
    if (hit && Date.now() - hit.at < ttl) return hit.value;
    if (seen.size > 1000) seen.clear();
    const value = load(k);
    seen.set(k, { at: Date.now(), value });
    value.catch(() => seen.delete(k));
    return value;
  };
}

/**
 * GET /tokens: category, launchpad, quote asset and liquidity of every token the keeper knows.
 * GET /check?mint=: whether a round may be opened for a token, and if not, why.
 * GET /analytics?days=: volume per expiry, over all time without `days`.
 * POST /open: a transaction for the first caller to sign, which opens a round and places their call.
 */
export function serveApi(store: TokenStore, volume: VolumeStore, keeper: Pick<Keeper, "check" | "openRound">, port: number, host: string) {
  const check = remember((mint) => keeper.check(mint));
  return createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://keeper");
    const reply = (status: number, value: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(value));
    };
    try {
      if (req.method === "GET" && url.pathname === "/tokens") return reply(200, [...store.all().values()].map(toPublic));
      if (req.method === "GET" && url.pathname === "/check") {
        const v = await check(key(url.searchParams.get("mint")).toBase58());
        return reply(200, v.ok ? { ok: true, token: toPublic(v.token) } : v);
      }
      if (req.method === "GET" && url.pathname === "/analytics") {
        const days = Number(url.searchParams.get("days") ?? 0);
        if (!(days >= 0)) throw new BadRequest("Bad number of days.");
        return reply(200, volume.report(days ? Math.floor(Date.now() / 1000 - days * 86400) : 0));
      }
      if (req.method === "POST" && url.pathname === "/open") {
        const opened = await keeper.openRound(readOpen(await readBody(req)));
        return reply("error" in opened ? 409 : 200, opened);
      }
      reply(404, { error: "Not found" });
    } catch (e) {
      if (!(e instanceof BadRequest)) console.log(`${new Date().toISOString()} FAILED ${url.pathname}: ${(e as Error).message}`);
      reply(e instanceof BadRequest ? 400 : 502, { error: e instanceof BadRequest ? e.message : "Couldn't check that right now. Try again." });
    }
  }).listen(port, host);
}
