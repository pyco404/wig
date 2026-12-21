"use client";
import { pda, wigValue } from "@wig/client";
import { SignInButton } from "@/components/sign-in-button";
import { Empty, Wig } from "@/components/ui";
import { useBoost, useHolding, useNow } from "@/lib/chain";
import { sol, span, units } from "@/lib/format";
import { useSession } from "@/lib/session";

/** The $WIG boost part of the wallet page. */
export function Boost() {
  const { publicKey } = useSession();
  const { data: boost, isError } = useBoost();
  const holding = useHolding().data;
  const now = useNow();
  const stats: [string, string, string][] | undefined = boost && [
    ["Boost pot", `${units(boost.pot, boost.wigDecimals, true)} $WIG`, `~${sol(wigValue(boost.pot, boost.wigPriceRaw, boost.wigDecimals))} SOL. Goes to the current epoch when it closes`],
    [`Epoch ${boost.epoch.id} closes in`, now ? span(boost.epoch.endTs - now) : "–", "A new epoch starts every 24 hours"],
    ["At risk this epoch", `${sol(boost.epoch.totalAtRisk)} SOL`, "Winners and losers, in rounds settled so far"],
    ["Your boost capacity", publicKey ? (holding ? `${sol(holding.free)} SOL` : "–") : "Not signed in",
      holding ? `${sol(holding.used)} of ${sol(holding.value)} SOL in use by open calls` : "Sign in to see yours"],
  ];
  return (
    <section id="boost" aria-labelledby="boost-title" className="scroll-mt-4 space-y-4 pt-4">
      <h2 id="boost-title" className="text-2xl font-bold">$WIG Boost</h2>
      <p className="max-w-[65ch] text-muted">60% of $WIG creator fees buy $WIG for the boost pot. Every day it&apos;s shared with people whose calls were right and who hold $WIG. Nothing is locked.</p>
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
      </section>
      <section className="panel space-y-3 p-5">
        <h3 className="text-lg font-bold">How your share is worked out</h3>
        <p className="num rounded-[10px] border border-line bg-bg p-3 text-sm">your boost = eligible at-risk ÷ all at-risk in the epoch × pot</p>
        <ul className="max-w-[70ch] list-disc space-y-2 pl-5 text-sm text-muted">
          <li>Eligible at-risk is the smaller of what you put at risk and the value of your 24h low that no other open call is using.</li>
          <li>An open call keeps its share of your $WIG in use until its round settles or is cancelled.</li>
          <li>Your 24h low is checked when you call and again when you claim. The lower value counts.</li>
          <li>One wallet can receive up to {boost ? sol(boost.cap) : "–"} SOL worth of boost per epoch.</li>
          <li>Boost is paid in $WIG to your wallet.</li>
          <li>A call counts in the epoch its round settles in.</li>
          <li>You have 7 days to claim once an epoch is funded. What&apos;s left goes back into the pot.</li>
        </ul>
        <p className="text-sm text-muted">Boost pot account: <span className="num break-all text-ink">{pda.boostWig().toBase58()}</span></p>
      </section>
      {boost && boost.epochs.some((e) => e.funded) && (
        <section className="panel overflow-x-auto p-5">
          <h3 className="mb-2 text-lg font-bold">Past epochs</h3>
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted"><tr className="[&>th]:py-2 [&>th]:font-normal [&>th:not(:first-child)]:pl-4"><th>Epoch</th><th className="text-right">Pot</th><th className="text-right">At risk</th><th className="text-right">Claims</th></tr></thead>
            <tbody className="num">{boost.epochs.filter((e) => e.funded).map((e) => (
              <tr key={e.id} className="border-t border-line [&>td]:py-3 [&>td]:whitespace-nowrap [&>td:not(:first-child)]:pl-4"><td>{e.id}</td><td className="text-right"><Wig raw={e.pot} compact /></td><td className="text-right">{sol(e.totalAtRisk)} SOL</td>
                <td className="text-right text-muted">{now > e.claimDeadline ? "Ended" : `${span(e.claimDeadline - now)} left`}</td></tr>
            ))}</tbody>
          </table>
        </section>
      )}
    </section>
  );
}
