import { type Connection, PublicKey } from "@solana/web3.js";
import { atRiskOf, callFilters, durationLabel, getProgram, MULTIPLIER_ONE, PRICE_SCALE, variant, type CallStatusName, type SideName } from "@wig/client";
import type { Market } from "../market";
import { judge } from "../settle";
import type { SampleStore } from "../twap";
import type { Notifier } from "./notify";
import type { AccountStore, PracticeCall } from "./store";

const log = (msg: string) => console.log(`${new Date().toISOString()} ${msg}`);
const sol = (v: bigint) => (Number(v) / 1e9).toLocaleString("en-US", { maximumFractionDigits: 4 });

export type ServiceOptions = { sampleSeconds: number };
/** The keeper's odds for a call: what practice calls are priced at. */
export type PriceCall = (c: { mint: string; side: SideName; hours: number; target: number }) => Promise<{ entry: number; chance: number; multiplier: number } | { error: string }>;

/** What a practice call pays: like a real one, from the same price rules. */
export function practicePayout(c: Pick<PracticeCall, "stake" | "atRisk" | "multiplierBps">, status: "hit" | "miss" | "refunded"): bigint {
  if (status === "refunded") return c.stake;
  if (status === "miss") return c.stake - c.atRisk;
  return c.stake - c.atRisk + (c.atRisk * BigInt(c.multiplierBps)) / BigInt(MULTIPLIER_ONE);
}

/** Practice calls and notifications when real calls end. Reads the chain, never writes to it. */
export class AccountService {
  private program;
  constructor(private connection: Connection, private store: AccountStore, private samples: SampleStore, private market: Pick<Market, "prices">,
    private notifier: Notifier, private symbols: (mints: string[]) => Promise<Map<string, string>>, private priceCall: PriceCall, private opts: ServiceOptions) {
    this.program = getProgram(connection);
  }
  private now = () => Math.floor(Date.now() / 1000);

  async place(wallet: string, o: { mint: string; side: SideName; hours: number; target: number; stake: bigint; risk: number }): Promise<string | null> {
    const priced = await this.priceCall(o);
    if ("error" in priced) return priced.error;
    const atRisk = atRiskOf(o.stake, o.risk);
    if (atRisk === 0n) return "That stake is too small.";
    const now = this.now();
    return this.store.placePractice({
      wallet, mint: o.mint, side: o.side, entry: priced.entry, target: o.target, placedTs: now, deadlineTs: now + o.hours * 3600,
      stake: o.stake, atRisk, risk: o.risk, multiplierBps: Math.floor(priced.multiplier * MULTIPLIER_ONE), chanceBps: Math.round(priced.chance * 10_000),
    });
  }

  /** Prices for open practice calls, as often as the keeper samples real ones. */
  async sample() {
    const now = this.now();
    const mints = [...new Set(this.store.openPractice().map((c) => c.mint))];
    if (!mints.length) return;
    const feed = await this.market.prices(mints);
    for (const [mint, price] of feed.agreed) this.samples.add(mint, now, price);
    for (const r of feed.rejected) if (r.price && r.price.usd > 0 && r.reference && r.reference > 0) this.samples.dispute(r.mint, now, Math.max(r.price.usd, r.reference));
  }

  async settlePractice() {
    const now = this.now();
    for (const c of this.store.openPractice()) {
      const samples = this.samples.range(c.mint, c.placedTs - 300, Math.min(now, c.deadlineTs));
      const v = judge({ side: c.side, entry: c.entry, target: c.target, placedTs: c.placedTs, deadlineTs: c.deadlineTs }, samples, this.samples.evidence(c.mint, c.placedTs, now), now, {
        twapWindow: 300, sampleSeconds: this.opts.sampleSeconds, minHitDelay: 900, maxGap: 600, deadAfter: 60,
      });
      if (v.kind === "wait") continue;
      const status = v.kind === "refund" ? "refunded" : v.kind;
      const payout = practicePayout(c, status);
      if (!this.store.finishPractice(c.id, status, payout, v.kind === "hit" ? v.at : null)) continue;
      const name = `$${(await this.symbols([c.mint])).get(c.mint) ?? c.mint.slice(0, 6)}`;
      const net = payout - c.stake;
      await this.notifier.send(c.wallet, {
        title: status === "hit" ? `Practice: ${name} hit your target` : status === "miss" ? `Practice: ${name} missed your target` : `Practice: ${name} was refunded`,
        body: status === "refunded" ? "Your virtual stake is back." : `${net >= 0n ? "+" : "-"}${sol(net < 0n ? -net : net)} virtual SOL. Ready for real?`,
        path: "/calls?practice",
      });
    }
    this.samples.prune(now - 2 * 86400);
  }

  /** Tells callers how their calls ended. Calls settled before the service first ran are skipped. */
  async notifyCalls() {
    const listening = this.store.listening();
    const since = Number(this.store.setting("notify_calls_since", () => String(this.now())));
    for (const user of listening) {
      const calls = await this.program.account.call.all([callFilters.user(new PublicKey(user))]);
      for (const { publicKey, account: c } of calls) {
        const status = variant<CallStatusName>(c.status);
        if (status === "open" || c.settledTs.toNumber() < since || !this.store.firstNotice(publicKey.toBase58(), this.now())) continue;
        const mint = c.mint.toBase58();
        const name = `$${(await this.symbols([mint])).get(mint) ?? mint.slice(0, 6)}`;
        const way = "up" in c.side ? "up to" : "down to";
        const target = `$${(Number(c.targetPrice.toString()) / PRICE_SCALE).toPrecision(4)}`;
        const paid = BigInt(c.paid.toString()), stake = BigInt(c.stake.toString());
        const deadline = durationLabel(c.deadlineTs.toNumber() - c.placedTs.toNumber());
        await this.notifier.send(user, status === "hit"
          ? { title: `${name} hit your target`, body: `It went ${way} ${target}. +${sol(paid - stake)} SOL is in your wallet.`, path: "/calls" }
          : status === "miss" ? { title: `${name} missed your target`, body: `It didn't get ${way} ${target} within ${deadline}. ${sol(paid)} SOL of your stake came back.`, path: "/calls" }
          : status === "void" ? { title: `Your ${name} call was voided`, body: `You traded ${name} while the call was open, so your ${sol(stake)} SOL stake came back.`, path: "/calls" }
          : { title: `Your ${name} call was refunded`, body: `Its price data went missing, so your ${sol(stake)} SOL stake came back.`, path: "/calls" });
      }
    }
  }

  private async every(seconds: number, name: string, job: () => Promise<unknown>) {
    for (;;) {
      await job().catch((e) => log(`FAILED ${name}: ${(e as Error).message.split("\n")[0]}`));
      await new Promise((r) => setTimeout(r, seconds * 1000));
    }
  }
  run() {
    const s = this.opts.sampleSeconds;
    return Promise.all([
      this.every(s, "practice prices", () => this.sample()),
      this.every(s, "practice results", () => this.settlePractice()),
      this.every(60, "notifications", () => this.notifyCalls()),
    ]);
  }
}
