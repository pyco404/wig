// Practice accounts, notifications when calls end, and referrals. Has no key and never sends transactions, so it runs
// apart from the keeper.
import { randomBytes } from "node:crypto";
import { Connection } from "@solana/web3.js";
import { config } from "../config";
import { pacedFetch } from "../http";
import { searchTokens } from "../jupiter";
import { LiveMarket } from "../market";
import { TokenStore } from "../tokens";
import { SampleStore } from "../twap";
import { Auth } from "./auth";
import { Notifier } from "./notify";
import { serveAccounts } from "./server";
import { AccountService, type PriceCall } from "./service";
import { AccountStore } from "./store";

const { accounts } = config;
const connection = new Connection(config.rpcUrl, { commitment: "confirmed", fetch: pacedFetch(config.rpcPerSecond) as typeof fetch, disableRetryOnRateLimit: true });
const store = new AccountStore(accounts.dbPath);
const auth = new Auth(store.setting("session_key", () => randomBytes(32).toString("hex")), new URL(accounts.site).host);
const notifier = new Notifier(store, { site: accounts.site, contact: accounts.contact, emailKey: accounts.emailKey, emailFrom: accounts.emailFrom });
const names = new Map<string, string>();
const symbols = async (mints: string[]) => {
  const unknown = mints.filter((m) => !names.has(m));
  if (unknown.length) for (const t of await searchTokens(unknown).catch(() => [])) names.set(t.id, t.symbol);
  return names;
};
// Practice calls get the keeper's odds.
const keeperApi = `http://${config.apiHost}:${config.apiPort}`;
const priceCall: PriceCall = async (c) => {
  const res = await fetch(`${keeperApi}/price`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(c) });
  return res.json() as ReturnType<PriceCall>;
};
const service = new AccountService(connection, store, new SampleStore(accounts.dbPath), new LiveMarket(new TokenStore(config.dbPath), config), notifier, symbols, priceCall, config);
serveAccounts({ store, auth, service, notifier }, accounts.port, accounts.host);
console.log(`Accounts service on ${accounts.host}:${accounts.port}, email ${notifier.canEmail ? "on" : "off"}`);
await service.run();
