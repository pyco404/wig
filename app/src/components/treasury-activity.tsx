"use client";
import { short, sol, units } from "@/lib/format";
import type { Treasury, TreasuryMove } from "@/lib/types";
import { Empty } from "./ui";

const CLUSTER = process.env.NEXT_PUBLIC_CLUSTER === "localnet" ? "custom&customUrl=http%3A%2F%2F127.0.0.1%3A8899" : "devnet";
export const explorer = (kind: "tx" | "address", id: string) => `https://explorer.solana.com/${kind}/${id}?cluster=${CLUSTER}`;

const LABEL: Record<TreasuryMove["action"], string> = {
  fundVault: "Vault funded", withdrawVault: "Withdrawn from vault", fundBoost: "Boost funded", withdrawBoost: "Withdrawn from boost",
};
const when = (ts: number) => new Date(ts * 1000).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" });

/** Every admin deposit and withdrawal, newest first, each linked to its transaction. Public. */
export function TreasuryActivity({ treasury }: { treasury: Treasury | undefined }) {
  const amount = (m: TreasuryMove) => {
    const boost = m.action === "fundBoost" || m.action === "withdrawBoost";
    return boost ? `${units(BigInt(m.amount), treasury!.boost.wigDecimals)} $WIG` : `${sol(BigInt(m.amount), 4)} SOL`;
  };
  return (
    <section aria-labelledby="treasury" className="panel space-y-2 p-4 text-sm">
      <h2 id="treasury" className="text-lg font-bold">Treasury activity</h2>
      <p className="text-muted">
        Every time the admin funds or withdraws from the vault or the boost pot, the program logs it on-chain. Withdrawals can only take the free
        balance: the vault keeps enough to pay every open call, and the pot keeps the $WIG promised to winners.
      </p>
      {treasury && (
        <p className="num">
          Vault free {sol(BigInt(treasury.vault.free))} of {sol(BigInt(treasury.vault.capital))} SOL · Boost pot free {units(BigInt(treasury.boost.free), treasury.boost.wigDecimals)} of{" "}
          {units(BigInt(treasury.boost.wig), treasury.boost.wigDecimals)} $WIG
        </p>
      )}
      {!treasury ? <Empty>Loading…</Empty> : !treasury.moves.length ? <Empty>No deposits or withdrawals yet.</Empty> : (
        <ul className="divide-y divide-line">
          {treasury.moves.map((m) => (
            <li key={`${m.signature}-${m.action}-${m.amount}`} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2">
              <span>
                <span className="font-medium">{LABEL[m.action]}</span>{" "}
                <span className="num">{amount(m)}</span>
                <span className="text-muted">
                  {" "}{m.action.startsWith("withdraw") ? "to" : "from"}{" "}
                  <a href={explorer("address", m.counterparty)} target="_blank" rel="noreferrer" className="num underline decoration-line underline-offset-2 hover:text-ink">{short(m.counterparty)}</a>
                </span>
              </span>
              <a href={explorer("tx", m.signature)} target="_blank" rel="noreferrer" className="text-xs text-muted underline decoration-line underline-offset-2 hover:text-ink">{when(m.ts)}</a>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
