import { type Connection, PublicKey } from "@solana/web3.js";
import { atRiskOf, durationLabel, getProgram, lossOf, moveFactor, positionFilters, type PositionAccount, type RoundAccount, variant, winFee, winOf, type SideName, type StatusName } from "@wig/client";
import type { Market } from "../market";
import { sampling, type SampleStore, twap } from "../twap";
import type { Notifier } from "./notify";
import { fromPrices, fromRound, type Outcome } from "./practice";
import type { AccountStore, PracticeCall } from "./store";

const log = (msg: string) => console.log(`${new Date().toISOString()} ${msg}`);
const sol = (v: bigint) => (Number(v) / 1e9).toLocaleString("en-US", { maximumFractionDigits: 4 });
/** Practice prices need this long after the end to be complete. */
const GRACE = 30;
/** How long to wait for the keeper to settle the real round. After this the prices decide. */
const SETTLE_WAIT = 600;

export type ServiceOptions = { twapWindow: number; sampleSeconds: number };

/** What a finished round meant for one caller, in lamports won or lost. */
export function result(r: RoundAccount, p: PositionAccount): { kind: "won" | "lost" | "refunded"; amount: bigint } {
  const status = variant<StatusName>(r.status);
  if (status !== "upWon" && status !== "downWon") return { kind: "refunded", amount: BigInt(p.stake.toString()) };
  const [up, down, atRisk] = [r.upAtRisk, r.downAtRisk, p.atRisk].map((v) => BigInt(v.toString()));
  const factor = moveFactor(BigInt(r.startPrice.toString()), BigInt(r.endPrice.toString()), r.maxMoveBps);
  if (variant<SideName>(p.side) !== (status === "upWon" ? "up" : "down")) return { kind: "lost", amount: lossOf(atRisk, factor) };
  const winnings = status === "upWon" ? winOf(atRisk, up, down, factor) : winOf(atRisk, down, up, factor);
  return { kind: "won", amount: winnings - winFee(winnings, r.winFeeBps) };
}

/** Practice calls and round-end notifications. Reads the chain, never writes to it. */
export class AccountService {
  private program;
  constructor(private connection: Connection, private store: AccountStore, private samples: SampleStore, private market: Pick<Market, "prices">,
    private notifier: Notifier, private symbols: (mints: string[]) => Promise<Map<string, string>>, private opts: ServiceOptions) {
    this.program = getProgram(connection);
  }
  private now = () => Math.floor(Date.now() / 1000);

  async place(wallet: string, o: { round: string; side: SideName; stake: bigint; risk: number }): Promise<string | null> {
    const r = await this.program.account.round.fetchNullable(new PublicKey(o.round));
    const now = this.now();
    if (!r) return "That round doesn't exist any more.";
    if (variant(r.status) !== "open" || now >= r.lockTs.toNumber()) return "Calls for this round have closed.";
    const atRisk = atRiskOf(o.stake, o.risk);
    if (atRisk === 0n) return "That stake is too small.";
    return this.store.placePractice({
      wallet, round: o.round, mint: r.mint.toBase58(), duration: r.duration.toNumber(), roundId: r.id.toNumber(), side: o.side, stake: o.stake, atRisk,
      risk: o.risk, maxMoveBps: r.maxMoveBps, lockTs: r.lockTs.toNumber(), endTs: r.endTs.toNumber(), placedTs: now,
    });
  }

  /** Records prices around the start and end of practice rounds, in case the real round doesn't run. */
  async sample() {
    const now = this.now();
    const s = this.opts.sampleSeconds;
    const due = this.store.openPractice().filter((c) => [c.lockTs, c.endTs].some((t) => now >= t - sampling(c.duration, this.opts).window - s && now <= t + s));
    const mints = [...new Set(due.map((c) => c.mint))];
    if (!mints.length) return;
    for (const [mint, price] of (await this.market.prices(mints)).agreed) this.samples.add(mint, now, price);
  }

  private price(c: PracticeCall, at: number) {
    const { window, every } = sampling(c.duration, this.opts);
    return twap(this.samples.range(c.mint, at - window, at), at, window, every);
  }

  async settlePractice() {
    const now = this.now();
    const ended = this.store.openPractice().filter((c) => now >= c.endTs + GRACE);
    if (!ended.length) return;
    const keys = [...new Set(ended.map((c) => c.round))];
    const rounds = new Map<string, RoundAccount | null>();
    for (let i = 0; i < keys.length; i += 100) {
      const batch = keys.slice(i, i + 100);
      (await this.program.account.round.fetchMultiple(batch)).forEach((r, j) => rounds.set(batch[j], r as RoundAccount | null));
    }
    for (const c of ended) {
      const r = rounds.get(c.round);
      if (r && variant(r.status) === "locked" && now < c.endTs + SETTLE_WAIT) continue;
      const outcome: Outcome = (r && fromRound(c, r)) ?? fromPrices(c, this.price(c, c.lockTs), this.price(c, c.endTs));
      if (!this.store.finishPractice(c.id, outcome.status, outcome.payout, outcome.basis)) continue;
      const name = `$${(await this.symbols([c.mint])).get(c.mint) ?? c.mint.slice(0, 6)}`;
      const net = outcome.payout - c.stake;
      await this.notifier.send(c.wallet, {
        title: outcome.status === "won" ? `Practice: you called ${name} right` : outcome.status === "lost" ? `Practice: ${name} went the other way` : `Practice: ${name} was refunded`,
        body: outcome.status === "refunded" ? "Your virtual stake is back." : `${net > 0n ? "+" : "-"}${sol(net < 0n ? -net : net)} virtual SOL. Ready for real?`,
        path: "/calls?practice",
      });
    }
  }

  /** Tells callers how their round ended. Rounds that ended before the service first ran are skipped. */
  async notifyRounds() {
    const listening = this.store.listening();
    const since = Number(this.store.setting("notify_since", () => String(this.now())));
    if (!listening.size) return;
    const rounds = (await this.program.account.round.all()).filter(({ account: r }) =>
      !["open", "locked"].includes(variant(r.status)) && r.settledTs.toNumber() >= since && r.upCount + r.downCount > 0);
    for (const { publicKey, account: r } of rounds) {
      const key = publicKey.toBase58();
      if (!this.store.firstNotice(key, this.now())) continue;
      const positions = (await this.program.account.position.all([positionFilters.round(publicKey)])).map((p) => p.account as PositionAccount);
      for (const p of positions.filter((x) => listening.has(x.user.toBase58()))) {
        const mint = r.mint.toBase58();
        const name = `$${(await this.symbols([mint])).get(mint) ?? mint.slice(0, 6)} ${durationLabel(r.duration.toNumber())}`;
        const { kind, amount } = result(r as RoundAccount, p);
        const [user, call] = [p.user.toBase58(), variant<SideName>(p.side) === "up" ? "Up" : "Down"];
        await this.notifier.send(user, kind === "won"
          ? { title: `You called ${name} right`, body: `${call} won. +${sol(amount)} SOL is ready to claim.`, path: "/calls" }
          : kind === "lost" ? { title: `${name} went the other way`, body: `You called ${call} and lost ${sol(amount)} SOL.${amount < BigInt(p.stake.toString()) ? " The rest of your stake is ready to claim." : ""}`, path: "/calls" }
          : { title: `${name} was refunded`, body: `Your ${sol(amount)} SOL stake is ready to claim.`, path: "/calls" });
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
      this.every(Math.min(30, 3 * s), "notifications", () => this.notifyRounds()),
    ]);
  }
}
