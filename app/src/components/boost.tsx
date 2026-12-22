"use client";
import { pda, wigValue } from "@wig/client";
import { SignInButton } from "@/components/sign-in-button";
import { Empty, Wig } from "@/components/ui";
import { useBoost, useHolding, useNow } from "@/lib/chain";
import { sol, span, units } from "@/lib/format";
import { times } from "@/lib/game";
import { useSession } from "@/lib/session";

/** The $WIG boost part of the wallet page. */
export function Boost() {
  const { publicKey } = useSession();
  const { data: boost, isError } = useBoost();
  const holding = useHolding().data;
  const now = useNow();
  const held = holding && (Number((holding.low * 1_000_000n) / holding.supply) / 10_000).toLocaleString("en-US", { maximumFractionDigits: 4 });
  const stats: [string, string, string][] | undefined = boost && [
    ["Boost pot", `${units(boost.pot, boost.wigDecimals, true)} $WIG`, `~${sol(wigValue(boost.pot, boost.wigPriceRaw, boost.wigDecimals))} SOL. Goes to the current epoch when it closes`],
    [`Epoch ${boost.epoch.id} closes in`, now ? span(boost.epoch.endTs - now) : "–", "A new epoch starts every 24 hours"],
    ["Won this epoch", `${sol(boost.epoch.totalWin)} SOL`, "Paid to every hit so far"],
    ["Your boost", publicKey ? (holding ? (holding.low > 0n ? times(holding.multiplier) : "None yet") : "–") : "Not signed in",
      !holding ? "Sign in to see yours" : holding.low > 0n ? `You hold ${held}% of all $WIG. ${sol(holding.used)} of ${sol(holding.value)} SOL of it in use` : "Hold $WIG for 24 hours to get one"],
  ];
  return (
    <section id="boost" aria-labelledby="boost-title" className="scroll-mt-4 space-y-4 pt-4">
      <h2 id="boost-title" className="text-2xl font-bold">$WIG Boost</h2>
      <p className="max-w-[65ch] text-muted">60% of $WIG creator fees, and half of what the vault holds above its reserve each week, buy $WIG for the boost pot. Every day it&apos;s shared among hits by callers who hold $WIG, by how much SOL they won. Nothing is locked.</p>
      {stats ? (
        <dl className="grid gap-4 grid-cols-1 sm:grid-cols-2 lg:grid-cols-4">
          {stats.map(([label, value, note]) => (
            <div key={label} className="panel p-4"><dt className="text-sm text-muted">{label}</dt><dd className="num mt-1 text-2xl">{value}</dd><dd className="mt-1 text-xs text-muted">{note}</dd></div>
          ))}
        </dl>
      ) : <section className="panel"><Empty>{isError ? "Couldn't load the boost vault. Retrying." : "Loading…"}</Empty></section>}
      <section aria-labelledby="holding-title" className="panel space-y-3 p-5">
        <h3 id="holding-title" className="text-lg font-bold">Your $WIG</h3>
        {!publicKey ? <SignInButton /> : (
          <dl className="grid gap-4 text-sm sm:grid-cols-2">
            <div><dt className="text-muted">In your wallet now</dt><dd className="num mt-1 text-lg">{holding && boost ? units(holding.wallet, boost.wigDecimals) : "–"}</dd></div>
            <div><dt className="text-muted">Counts for boost (24h low)</dt><dd className="num mt-1 text-lg">{holding && boost ? units(holding.low, boost.wigDecimals) : "–"}</dd></div>
          </dl>
        )}
        <p className="max-w-[65ch] text-sm text-muted">Boost counts the lowest $WIG balance your wallet had over the last 24 hours, checked about once an hour. $WIG you buy today starts counting tomorrow. You can sell whenever you like.</p>
        {boost && (
          <dl aria-label="Boost multipliers" className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {[{ minBps: 0, multiplierPct: 100 }, ...boost.tiers].map((t, i) => {
              const mine = !!holding && holding.low > 0n && holding.multiplier === t.multiplierPct;
              return (
                <div key={i} className={`rounded-[10px] border bg-bg p-3 ${mine ? "border-accent" : "border-line"}`}>
                  <dd className="num text-lg">{times(t.multiplierPct)}{mine && <span className="ml-2 font-sans text-xs text-accent">you</span>}</dd>
                  <dt className="text-xs text-muted">{t.minBps ? `${t.minBps / 100}% of all $WIG` : `under ${boost.tiers[0].minBps / 100}%`}</dt>
                </div>
              );
            })}
          </dl>
        )}
      </section>
      <section className="panel space-y-3 p-5">
        <h3 className="text-lg font-bold">How your share is worked out</h3>
        <p className="num rounded-[10px] border border-line bg-bg p-3 text-sm">your boost = your weight ÷ all winners' weight × pot</p>
        <ul className="max-w-[70ch] list-disc space-y-2 pl-5 text-sm text-muted">
          <li>Your weight is what a hit paid, at-risk times its multiplier, times your boost multiplier. It counts up to the value of your 24h low.</li>
          <li>Your $WIG counts once: each open call sets aside up to its at-risk, and each win up to what it won, until its boost is claimed or expires. Calls that miss, refund or void give theirs back when they settle.</li>
          <li>The more of all $WIG you hold, the higher your multiplier, up to 2x.</li>
          <li>Losing calls and refunds get no boost.</li>
          <li>Your 24h low is checked when you call and again when you claim. The lower value counts.</li>
          <li>Boost on a win is worth up to {boost ? boost.ratioBps / 100 : "–"}% of that win. Anything above goes to the next pot.</li>
          <li>One wallet can receive up to {boost ? sol(boost.cap) : "–"} SOL worth of boost per epoch.</li>
          <li>Boost is paid in $WIG to your wallet.</li>
          <li>A hit counts in the epoch it settles in. Boost on one hit is at most half of what it paid.</li>
          <li>You have 7 days to claim once an epoch is funded. What&apos;s left goes back into the pot.</li>
        </ul>
        <p className="text-sm text-muted">Boost pot account: <span className="num break-all text-ink">{pda.boostWig().toBase58()}</span></p>
      </section>
      {boost && boost.epochs.some((e) => e.funded) && (
        <section className="panel overflow-x-auto p-5">
          <h3 className="mb-2 text-lg font-bold">Past epochs</h3>
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted"><tr className="[&>th]:py-2 [&>th]:font-normal [&>th:not(:first-child)]:pl-4"><th>Epoch</th><th className="text-right">Pot</th><th className="text-right">Won</th><th className="text-right">Claims</th></tr></thead>
            <tbody className="num">{boost.epochs.filter((e) => e.funded).map((e) => (
              <tr key={e.id} className="border-t border-line [&>td]:py-3 [&>td]:whitespace-nowrap [&>td:not(:first-child)]:pl-4"><td>{e.id}</td><td className="text-right"><Wig raw={e.pot} compact /></td><td className="text-right">{sol(e.totalWin)} SOL</td>
                <td className="text-right text-muted">{now > e.claimDeadline ? "Ended" : `${span(e.claimDeadline - now)} left`}</td></tr>
            ))}</tbody>
          </table>
        </section>
      )}
    </section>
  );
}
