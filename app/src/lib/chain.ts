"use client";
import { useConnection } from "@solana/wallet-adapter-react";
import { PublicKey, Transaction, type TransactionInstruction } from "@solana/web3.js";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  confirm, findWigAccount, getProgram, idl, instructions, moveFactor, multiplierOf, pda, positionFilters, PRICE_SCALE, tokenAmount, variant, wigValue,
  type EpochAccount, type PositionAccount, type RoundAccount, type SideName, type StatusName,
} from "@wig/client";
import { useEffect, useMemo, useState } from "react";
import { useSession } from "./session";
import { expiriesOf } from "./game";
import type { Epoch, Position, Round, Token } from "./types";

type BNish = { toString(): string };
const big = (v: BNish) => BigInt(v.toString());
const n = (v: BNish) => Number(v.toString());

const toRound = (key: PublicKey, a: RoundAccount): Round => ({
  key: key.toBase58(), mint: a.mint.toBase58(), duration: n(a.duration), id: n(a.id),
  status: variant<StatusName>(a.status), openTs: n(a.openTs), lockTs: n(a.lockTs), endTs: n(a.endTs),
  settledTs: n(a.settledTs), startPrice: n(a.startPrice) / PRICE_SCALE, endPrice: n(a.endPrice) / PRICE_SCALE,
  atRisk: { up: big(a.upAtRisk), down: big(a.downAtRisk) }, count: { up: a.upCount, down: a.downCount }, weight: { up: big(a.upWeight), down: big(a.downWeight) },
  owed: big(a.owed), boostEpoch: a.boostEpoch ? n(a.boostEpoch) : null, winFeeBps: a.winFeeBps,
  maxMoveBps: a.maxMoveBps, factor: moveFactor(big(a.startPrice), big(a.endPrice), a.maxMoveBps),
});
const toPosition = (key: PublicKey, a: PositionAccount): Position => ({
  key: key.toBase58(), round: a.round.toBase58(), user: a.user.toBase58(), side: variant<SideName>(a.side),
  stake: big(a.stake), atRisk: big(a.atRisk), eligible: big(a.eligible), released: a.capacityReleased, multiplier: a.multiplierPct, risk: a.risk, claimed: a.claimed,
  payout: big(a.payout), boostEpoch: a.boostEpoch ? n(a.boostEpoch) : null, boostClaimed: a.boostClaimed,
  boostPaid: big(a.boostPaid), placedTs: n(a.placedTs),
});
const toEpoch = (a: EpochAccount): Epoch => ({
  id: n(a.id), endTs: n(a.endTs), totalWin: big(a.totalWin), totalWeight: big(a.totalWeight), pot: big(a.pot), funded: a.funded,
  expired: a.expired, claimDeadline: n(a.claimDeadline),
});

export function useProgram() {
  const { connection } = useConnection();
  return useMemo(() => {
    const program = getProgram(connection);
    return { connection, program, ix: instructions(program) };
  }, [connection]);
}

export function useRounds() {
  const { program } = useProgram();
  return useQuery({
    queryKey: ["rounds"],
    queryFn: async () => (await program.account.round.all()).map((r) => toRound(r.publicKey, r.account)),
    refetchInterval: 10_000,
  });
}

/** All positions, or only those of one round or one wallet. Pass null to wait. */
export function usePositions(by: { round: string } | { user: string } | "all" | null) {
  const { program } = useProgram();
  return useQuery({
    queryKey: ["positions", by],
    enabled: by !== null,
    queryFn: async () => {
      const filters =
        by === "all" || by === null ? []
        : "round" in by ? [positionFilters.round(new PublicKey(by.round))]
        : [positionFilters.user(new PublicKey(by.user))];
      // Only current-size accounts: one from an earlier version would fail the whole list.
      return (await program.account.position.all([...filters, { dataSize: program.account.position.size }])).map((p) => toPosition(p.publicKey, p.account));
    },
    refetchInterval: by === "all" ? 60_000 : 10_000,
  });
}

export function useBoost() {
  const { connection, program } = useProgram();
  return useQuery({
    queryKey: ["boost"],
    queryFn: async () => {
      const [config, vault, wigInfo] = await Promise.all([
        program.account.config.fetch(pda.config()), program.account.boostVault.fetch(pda.boostVault()),
        connection.getAccountInfo(pda.boostWig()),
      ]);
      const current = n(vault.currentEpoch);
      const ids = Array.from({ length: 10 }, (_, i) => current - i).filter((id) => id >= 0);
      const epochs = (await program.account.boostEpoch.fetchMultiple(ids.map((id) => pda.epoch(id)))).flatMap((e) =>
        e ? [toEpoch(e)] : []);
      const free = (wigInfo ? tokenAmount(wigInfo.data) : 0n) - big(vault.reserved);
      return {
        /** Raw $WIG not yet promised to an epoch. */
        pot: free > 0n ? free : 0n,
        epoch: epochs[0],
        epochs,
        wigMint: config.wigMint.toBase58(),
        wigPriceRaw: big(config.wigPrice),
        wigDecimals: config.wigDecimals,
        /** Most boost one wallet can receive per epoch, by value in lamports. */
        cap: big(config.maxBoostPerEpoch),
        /** Most boost on one win, in basis points of it. */
        ratioBps: config.maxBoostRatioBps,
        /** Multipliers by share of all $WIG held, lowest first. */
        tiers: config.boostTiers,
      };
    },
    refetchInterval: 15_000,
  });
}

/** The signed-in wallet's $WIG: its balance now, its 24h low, and what that means for boost. */
export function useHolding() {
  const { publicKey } = useSession();
  const { connection, program } = useProgram();
  const boost = useBoost().data;
  return useQuery({
    queryKey: ["holding", publicKey?.toBase58(), boost?.wigMint, boost?.wigPriceRaw.toString()],
    enabled: !!publicKey && !!boost,
    queryFn: async () => {
      const mint = new PublicKey(boost!.wigMint);
      const [held, holding, mintInfo, claims] = await Promise.all([
        findWigAccount(connection, mint, publicKey!),
        program.account.holding.fetchNullable(pda.holding(publicKey!)),
        connection.getAccountInfo(mint),
        program.account.boostClaim.all([{ memcmp: { offset: 8, bytes: publicKey!.toBase58() } }]),
      ]);
      const low = holding ? big(holding.amount) : 0n;
      // Not Buffer's own reader: the browser's Buffer has none for 64 bits.
      const { buffer, byteOffset } = mintInfo!.data;
      const supply = new DataView(buffer, byteOffset).getBigUint64(36, true);
      const value = wigValue(low, boost!.wigPriceRaw, boost!.wigDecimals);
      const used = holding ? big(holding.capacityUsed) : 0n;
      return {
        mint,
        tokenProgram: mintInfo!.owner,
        /** Whether the keeper has posted a holding account for this wallet. */
        exists: holding !== null,
        /** Raw $WIG in the wallet now. */
        wallet: held?.amount ?? 0n,
        /** Raw $WIG that counts: the lowest balance over the last 24 hours. */
        low,
        /** Lamports. */
        value,
        /** Lamports of it reserved by open calls and by wins whose boost is still to come, and what's left. */
        used,
        free: value > used ? value - used : 0n,
        /** Raw units of all $WIG there is. */
        supply,
        /** Boost multiplier in percent. */
        multiplier: multiplierOf(boost!.tiers, low, supply),
        /** Lamport value of boost already received, by epoch. */
        received: new Map(claims.map((c) => [n(c.account.epoch), big(c.account.claimed)])),
      };
    },
    refetchInterval: 10_000,
  });
}

export function useBalance() {
  const { publicKey } = useSession();
  const { connection } = useProgram();
  return useQuery({
    queryKey: ["balance", publicKey?.toBase58()],
    enabled: !!publicKey,
    queryFn: async () => BigInt(await connection.getBalance(publicKey!)),
    refetchInterval: 15_000,
  });
}

async function api<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? `HTTP ${res.status}`);
  return res.json();
}

export function useTokens(mints: string[]) {
  const list = useMemo(() => [...new Set(mints)].sort().join(","), [mints]);
  return useQuery({
    queryKey: ["tokens", list],
    enabled: list !== "",
    queryFn: async () => {
      const all = list.split(",");
      const batches = Array.from({ length: Math.ceil(all.length / 100) }, (_, i) => all.slice(i * 100, i * 100 + 100).join(","));
      return new Map((await Promise.all(batches.map((b) => api<Token[]>(`/api/tokens?mints=${b}`)))).flat().map((t) => [t.mint, t]));
    },
    refetchInterval: 30_000,
    placeholderData: (old) => old,
  });
}

/** Tokens for the list: those with a running round of an expiry they offer, without the ones that fell below the liquidity floor. */
export const listable = (rounds: Round[], tokens?: Map<string, Token>) =>
  running(rounds.filter((r) => expiriesOf(tokens?.get(r.mint)).includes(r.duration))).filter((m) => tokens?.get(m)?.liquid !== false);
export const running = (rounds: Round[]) => [...new Set(rounds.filter((r) => r.status === "open" || r.status === "locked").map((r) => r.mint))];

/** Everything the token list needs, outside the Rounds page. */
export function useTokenList() {
  const { data, isPending, isError } = useRounds();
  const rounds = useMemo(() => data ?? [], [data]);
  const mints = useMemo(() => running(rounds), [rounds]);
  const { data: tokens, isLoading } = useTokens(mints);
  return { rounds, tokens, mints: useMemo(() => listable(rounds, tokens), [rounds, tokens]), loading: isPending || isLoading, failed: isError };
}

export function useChart(mint: string | null, duration: number) {
  return useQuery({
    queryKey: ["chart", mint, duration],
    enabled: !!mint,
    queryFn: () => api<{ t: number; p: number }[]>(`/api/chart?mint=${mint}&duration=${duration}`),
    refetchInterval: 60_000,
  });
}

/** Seconds since the epoch, ticking. Zero until mounted, so server and client markup match. */
export function useNow(): number {
  const [now, setNow] = useState(0);
  useEffect(() => {
    const tick = () => setNow(Math.floor(Date.now() / 1000));
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, []);
  return now;
}

function explain(e: unknown, logs: string[] = []): string {
  const text = [(e as Error)?.message ?? String(e), ...logs].join("\n");
  const code = /custom program error: 0x([0-9a-f]+)/i.exec(text)?.[1] ?? null;
  const known = code !== null && idl.errors.find((x) => x.code === parseInt(code, 16));
  if (known) return `${known.msg}.`;
  if (/\b429\b|rate limit/i.test(text)) return "The Solana network connection is busy. Wait a few seconds and try again.";
  if (/reject|denied|cancel/i.test(text)) return "You cancelled the transaction in your wallet.";
  if (/InsufficientFundsForRent|insufficient funds for rent/i.test(text)) return "That would leave too little SOL in the wallet. Leave at least 0.0009 SOL, or nothing.";
  if (/insufficient|debit an account/i.test(text)) return "Not enough SOL for this and the network fee.";
  if (/already in use/i.test(text)) return "You already have a call in this round.";
  if (/block height exceeded|expired/i.test(text)) return "The network was too slow and the transaction expired. Try again.";
  return text.split("\n")[0] || "The transaction failed.";
}

/** Builds, simulates, sends and confirms a transaction, then refreshes on-chain data. */
export function useSend() {
  const { connection } = useConnection();
  const { publicKey, send } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (ixs: Promise<TransactionInstruction>[]) => {
      if (!publicKey) throw new Error("Sign in first.");
      let logs: string[] = [];
      try {
        const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash("confirmed");
        const tx = new Transaction({ feePayer: publicKey, blockhash, lastValidBlockHeight }).add(...(await Promise.all(ixs)));
        // Simulating first turns program errors into a readable message before the wallet opens.
        const sim = await connection.simulateTransaction(tx);
        if (sim.value.err) {
          logs = sim.value.logs ?? [];
          throw new Error(JSON.stringify(sim.value.err));
        }
        const signature = await send(tx);
        await confirm(connection, signature, lastValidBlockHeight);
        return signature;
      } catch (e) {
        throw new Error(explain(e, logs));
      }
    },
    onSettled: () =>
      Promise.all(["rounds", "positions", "boost", "holding", "balance"].map((k) => client.invalidateQueries({ queryKey: [k] }))),
  });
}
