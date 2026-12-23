"use client";
import { useConnection } from "@solana/wallet-adapter-react";
import { PublicKey, Transaction, type TransactionInstruction } from "@solana/web3.js";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  callFilters, confirm, findWigAccount, getProgram, idl, instructions, multiplierOf, pda, PRICE_SCALE, tokenAmount, variant, wigValue,
  type CallAccount, type CallStatusName, type EpochAccount, type SideName,
} from "@wig/client";
import { useEffect, useMemo, useState } from "react";
import { useSession } from "./session";
import type { Call, Epoch, Leader, Odds, Token, Treasury, Vault } from "./types";

type BNish = { toString(): string };
const big = (v: BNish) => BigInt(v.toString());
const n = (v: BNish) => Number(v.toString());

const toCall = (key: PublicKey, a: CallAccount): Call => ({
  key: key.toBase58(), user: a.user.toBase58(), mint: a.mint.toBase58(), side: variant<SideName>(a.side), status: variant<CallStatusName>(a.status),
  entry: n(a.entryPrice) / PRICE_SCALE, target: n(a.targetPrice) / PRICE_SCALE, placedTs: n(a.placedTs), deadlineTs: n(a.deadlineTs),
  settledTs: n(a.settledTs), hitTs: n(a.hitTs) || null, stake: big(a.stake), atRisk: big(a.atRisk), risk: a.risk, multiplier: a.multiplierBps / 10_000,
  chance: a.chanceBps / 10_000, payout: big(a.payout), paid: big(a.paid), eligible: big(a.eligible), released: a.capacityReleased,
  boostMultiplier: a.multiplierPct, boostEpoch: a.boostEpoch ? n(a.boostEpoch) : null, boostClaimed: a.boostClaimed, boostPaid: big(a.boostPaid), onChain: true,
});
/** A settled call from the keeper's log, kept after its account is closed. */
type Logged = { call: string; user: string; mint: string; side: SideName; entry: number; target: number; placedTs: number; deadlineTs: number;
  chanceBps: number; multiplierBps: number; status: CallStatusName; hitTs: number | null; settledTs: number; paid: string; stake: string; atRisk: string; payout: string };
const fromLog = (l: Logged): Call => ({
  key: l.call, user: l.user, mint: l.mint, side: l.side, status: l.status, entry: l.entry, target: l.target, placedTs: l.placedTs, deadlineTs: l.deadlineTs,
  settledTs: l.settledTs, hitTs: l.hitTs, stake: BigInt(l.stake), atRisk: BigInt(l.atRisk), risk: Number(BigInt(l.atRisk) * 100n / (BigInt(l.stake) || 1n)),
  multiplier: l.multiplierBps / 10_000, chance: l.chanceBps / 10_000, payout: BigInt(l.payout), paid: BigInt(l.paid), eligible: 0n, released: true,
  boostMultiplier: 100, boostEpoch: null, boostClaimed: false, boostPaid: 0n, onChain: false,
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

/** A wallet's calls: those on chain, and finished ones the keeper logged after closing them. Newest first. */
export function useCalls(user: string | null) {
  const { program } = useProgram();
  return useQuery({
    queryKey: ["calls", user],
    enabled: !!user,
    queryFn: async () => {
      const [rows, logged] = await Promise.all([
        program.account.call.all([callFilters.user(new PublicKey(user!))]),
        keeper<Logged[]>(`calls?user=${user}`).catch(() => [] as Logged[]),
      ]);
      const calls = new Map(rows.map((r) => [r.publicKey.toBase58(), toCall(r.publicKey, r.account)]));
      for (const l of logged) if (!calls.has(l.call)) calls.set(l.call, fromLog(l));
      return [...calls.values()].sort((a, b) => b.placedTs - a.placedTs);
    },
    refetchInterval: 10_000,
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

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) throw new Error(((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? `HTTP ${res.status}`);
  return res.json();
}
/** The keeper's API, through this site. */
export const keeper = <T>(path: string, init?: RequestInit) => api<T>(`/api/keeper/${path}`, init);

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

/** The tokens the keeper prices, as listed for calling. */
export function useListed() {
  return useQuery({
    queryKey: ["listed"],
    queryFn: async () => (await keeper<{ mint: string; listed: boolean }[]>("tokens")).filter((t) => t.listed).map((t) => t.mint),
    refetchInterval: 60_000,
  });
}

/** Everything the token list needs. Tokens below the liquidity floor are left out. */
export function useTokenList() {
  const listed = useListed();
  const mints = useMemo(() => listed.data ?? [], [listed.data]);
  const { data: tokens, isLoading } = useTokens(mints);
  return {
    tokens, mints: useMemo(() => mints.filter((m) => tokens?.get(m)?.liquid !== false), [mints, tokens]),
    loading: listed.isPending || isLoading, failed: listed.isError,
  };
}

/** The target slider for a token. Refreshed often, as the price moves. */
export function useOdds(mint: string | null) {
  return useQuery({
    queryKey: ["odds", mint],
    enabled: !!mint,
    queryFn: () => keeper<Odds>(`odds?mint=${mint}`),
    refetchInterval: 15_000,
    retry: (count, e) => count < 6 && /history|Try again/i.test((e as Error).message),
    retryDelay: 10_000,
  });
}

/** The treasury's balances and every admin deposit and withdrawal, from the keeper. Public. */
export const useTreasury = () => useQuery({ queryKey: ["treasury"], queryFn: () => keeper<Treasury>("treasury"), refetchInterval: 30_000 });
export const useVault = () => useQuery({ queryKey: ["vault"], queryFn: () => keeper<Vault>("vault"), refetchInterval: 30_000 });
export const useLeaderboard = (days: number) =>
  useQuery({ queryKey: ["leaderboard", days], queryFn: () => keeper<Leader[]>(`leaderboard?days=${days}`), refetchInterval: 60_000 });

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
  if (/block height exceeded|expired/i.test(text)) return "The network was too slow and the transaction expired. Try again.";
  return text.split("\n")[0] || "The transaction failed.";
}

/** Simulates, sends and confirms a transaction, then refreshes on-chain data. Takes instructions, or a transaction built elsewhere. */
export function useSend() {
  const { connection } = useConnection();
  const { publicKey, send } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (what: Promise<TransactionInstruction>[] | (() => Promise<{ tx: Transaction; lastValidBlockHeight: number }>)) => {
      if (!publicKey) throw new Error("Sign in first.");
      let logs: string[] = [];
      try {
        let tx: Transaction, lastValidBlockHeight: number;
        if (typeof what === "function") ({ tx, lastValidBlockHeight } = await what());
        else {
          const latest = await connection.getLatestBlockhash("confirmed");
          lastValidBlockHeight = latest.lastValidBlockHeight;
          tx = new Transaction({ feePayer: publicKey, blockhash: latest.blockhash, lastValidBlockHeight }).add(...(await Promise.all(what)));
        }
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
      Promise.all(["calls", "boost", "holding", "balance", "vault", "odds", "treasury"].map((k) => client.invalidateQueries({ queryKey: [k] }))),
  });
}
