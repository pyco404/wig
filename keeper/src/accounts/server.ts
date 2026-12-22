import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { BadRequest, key, readBody, readCall } from "../api";
import { type Auth, SESSION_MAX_AGE } from "./auth";
import { isPushEndpoint, type Notifier } from "./notify";
import type { AccountService } from "./service";
import type { AccountStore, PracticeCall } from "./store";

const COOKIE = "wig_session";
class Refused extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

const call = (c: PracticeCall) => ({
  id: c.id, mint: c.mint, side: c.side, entry: c.entry, target: c.target, placedTs: c.placedTs, deadlineTs: c.deadlineTs, stake: c.stake.toString(),
  atRisk: c.atRisk.toString(), risk: c.risk, multiplier: c.multiplierBps / 10_000, chance: c.chanceBps / 10_000, status: c.status,
  payout: c.payout.toString(), hitTs: c.hitTs,
});

type Deps = { store: AccountStore; auth: Auth; service: Pick<AccountService, "place">; notifier: Pick<Notifier, "canEmail" | "pushKey" | "confirmEmail"> };

/** Accounts API. The app forwards /api/accounts/* here. Sessions are cookies that scripts can't read. */
export function serveAccounts({ store, auth, service, notifier }: Deps, port: number, host: string) {
  const now = () => Math.floor(Date.now() / 1000);
  const me = (wallet: string) => {
    const u = store.user(wallet, now());
    const email = store.email(wallet);
    return {
      wallet, code: u.code, referrals: store.referrals(wallet), practice: { balance: u.practice.toString(), calls: store.practiceCalls(wallet).map(call) },
      email: email && { address: email.address, confirmed: email.confirmed }, push: store.pushFor(wallet).length,
    };
  };

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? "/", "http://accounts");
    const route = `${req.method} ${url.pathname}`;
    const reply = (status: number, value: unknown, headers: Record<string, string> = {}) => {
      res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store", ...headers });
      res.end(JSON.stringify(value));
    };
    const cookie = (value: string, age: number) =>
      ({ "set-cookie": `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${req.headers["x-forwarded-proto"] === "https" ? "; Secure" : ""}` });
    const go = (path: string) => { res.writeHead(303, { location: path }); res.end(); };

    if (route === "GET /config") return reply(200, { pushKey: notifier.pushKey, email: notifier.canEmail });
    // Links from emails. They change something on a GET, but only what the secret token in them allows.
    if (route === "GET /email/confirm") return go(store.confirmEmail(url.searchParams.get("token") ?? "") ? "/wallet?email=confirmed#notifications" : "/wallet?email=invalid#notifications");
    if (route === "GET /email/stop") return go(store.stopEmail(url.searchParams.get("token") ?? "") ? "/wallet?email=stopped#notifications" : "/wallet?email=invalid#notifications");

    // Other sites can't send JSON with the visitor's cookie, so this is also the cross-site check.
    if (req.method !== "GET" && !req.headers["content-type"]?.startsWith("application/json")) throw new Refused(415, "Send JSON");
    const body = req.method === "GET" ? {} : await readBody(req);
    if (route === "POST /session/start") return reply(200, auth.start(key(body.wallet).toBase58(), now()));
    if (route === "POST /session") {
      const wallet = key(body.wallet).toBase58();
      const session = auth.finish(wallet, String(body.nonce), Buffer.from(String(body.signature), "base64"), now());
      if (!session) throw new Refused(401, "That signature didn't match. Try again.");
      store.user(wallet, now(), typeof body.ref === "string" ? body.ref : null);
      return reply(200, me(wallet), cookie(session, SESSION_MAX_AGE));
    }
    if (route === "DELETE /session") return reply(200, {}, cookie("", 0));

    const session = /(?:^|;\s*)wig_session=([^;]+)/.exec(req.headers.cookie ?? "")?.[1];
    const wallet = auth.wallet(session, now());
    if (!wallet) throw new Refused(401, "Confirm your wallet first.");
    switch (route) {
      case "GET /me": return reply(200, me(wallet));
      case "POST /practice": {
        const { mint, side, hours, target, stake, risk } = readCall({ ...body, user: wallet });
        const problem = await service.place(wallet, { mint: mint.toBase58(), side, hours, target, stake, risk });
        return problem ? reply(409, { error: problem }) : reply(200, me(wallet));
      }
      case "POST /push": {
        const s = body.subscription as { endpoint?: string; keys?: { p256dh?: string; auth?: string } } | undefined;
        if (!s?.endpoint || !isPushEndpoint(s.endpoint) || !s.keys?.p256dh || !s.keys.auth) throw new BadRequest("This browser's notifications aren't supported.");
        store.addPush(wallet, s.endpoint, JSON.stringify({ endpoint: s.endpoint, keys: { p256dh: s.keys.p256dh, auth: s.keys.auth } }));
        return reply(200, me(wallet));
      }
      case "DELETE /push": store.dropPush(String(body.endpoint), wallet); return reply(200, me(wallet));
      case "POST /email": {
        const email = String(body.email ?? "").trim();
        if (!notifier.canEmail) throw new BadRequest("Email isn't set up on this site yet.");
        if (email.length > 254 || !/^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/.test(email)) throw new BadRequest("Enter an email address.");
        const token = store.setEmail(wallet, email, now());
        if (!token) throw new Refused(429, "Wait a minute before asking for another email.");
        await notifier.confirmEmail(email, token);
        return reply(200, me(wallet));
      }
      case "DELETE /email": store.dropEmail(wallet); return reply(200, me(wallet));
      default: throw new Refused(404, "Not found");
    }
  }

  return createServer((req, res) => {
    handle(req, res).catch((e) => {
      const status = e instanceof BadRequest ? 400 : e instanceof Refused ? e.status : 502;
      if (status === 502) console.log(`${new Date().toISOString()} FAILED ${req.url?.split("?")[0]}: ${(e as Error).message}`);
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: status === 502 ? "Something went wrong. Try again." : (e as Error).message }));
    });
  }).listen(port, host);
}
