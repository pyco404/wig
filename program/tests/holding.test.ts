import { describe, expect, it } from "vitest";
import { pda } from "@wig/client";
import { Env, wig } from "./env";

const M = 1_000_000; // 1M WIG is worth 1 SOL in these tests

describe("holdings", () => {
  it("only the keeper can post or close them", async () => {
    const e = await Env.create();
    const u = e.wallet();
    await e.fails("Unauthorized", u, e.ix.setHolding(u.publicKey, u.publicKey, wig(5 * M)));
    await e.fails("Unauthorized", e.admin, e.ix.setHolding(e.admin.publicKey, u.publicKey, wig(5 * M)));
    await e.hold(u, 0);
    await e.fails("Unauthorized", u, e.ix.closeHolding(u.publicKey, u.publicKey));
  });

  it("a new post replaces the amount, and closing returns the rent to the keeper", async () => {
    const e = await Env.create();
    const u = e.wallet();
    await e.hold(u, 1 * M);
    await e.hold(u, 0.5 * M);
    expect(e.holding(u).amount.toString()).toBe(wig(0.5 * M).toString());
    const before = e.balance(e.keeper.publicKey);
    await e.send(e.keeper, e.ix.closeHolding(e.keeper.publicKey, u.publicKey));
    expect(e.balance(e.keeper.publicKey)).toBeGreaterThan(before);
    expect(e.exists(pda.holding(u.publicKey))).toBe(false);
  });

  it("eight new ones fit in one keeper transaction", async () => {
    const e = await Env.create();
    const users = Array.from({ length: 8 }, () => e.wallet());
    const res = await e.send(e.keeper, ...users.map((u) => e.ix.setHolding(e.keeper.publicKey, u.publicKey, wig(1))));
    expect(Number(res.computeUnitsConsumed())).toBeLessThan(180_000);
  });
});
