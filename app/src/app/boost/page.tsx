"use client";
import { useWallet } from "@solana/wallet-adapter-react";
import { pda, wigValue } from "@wig/client";
import { StakePanel } from "@/components/stake-panel";
import { Empty, Page, Wig } from "@/components/ui";
import { useBoost, useNow, useStake } from "@/lib/chain";
import { sol, span, units } from "@/lib/format";

export default function BoostPage() {
  const { publicKey } = useWallet();
  const { data: boost, isError } = useBoost();
  const stake = useStake().data;
  const now = useNow();
  const stats: [string, string, string][] | undefined = boost && [
    ["Boost pot", `${units(boost.pot, boost.wigDecimals, true)} $WIG`, `~${sol(wigValue(boost.pot, boost.wigPriceRaw, boost.wigDecimals))} SOL. Goes to the current epoch when it closes`],
    [`Epoch ${boost.epoch.id} closes in`, now ? span(boost.epoch.endTs - now) : "–", "A new epoch starts every 24 hours"],
    ["At risk this epoch", `${sol(boost.epoch.totalAtRisk)} SOL`, "Winners and losers, in rounds settled so far"],
    ["Your boost capacity", publicKey ? (stake ? `${sol(stake.free)} SOL` : "–") : "Not connected",
      stake ? `${sol(stake.used)} of ${sol(stake.value)} SOL in use by open calls` : "Connect to see yours"],
  ];
  return (
    <Page title="$WIG Boost" intro="60% of $WIG creator fees buy $WIG for the boost pot. Every day it's shared with people whose calls were right and who stake $WIG.">
      {stats ? (
        <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {stats.map(([label, value, note]) => (
            <div key={label} className="panel p-4"><dt className="text-sm text-muted">{label}</dt><dd className="num mt-1 text-2xl">{value}</dd><dd className="mt-1 text-xs text-muted">{note}</dd></div>
          ))}
        </dl>
      ) : <section className="panel"><Empty>{isError ? "Couldn't load the boost vault. Retrying." : "Loading…"}</Empty></section>}
      <StakePanel />
      <section className="panel space-y-3 p-5">
        <h2 className="text-lg font-bold">How your share is worked out</h2>
        <p className="num rounded-[10px] border border-line bg-bg p-3 text-sm">your boost = eligible at-risk ÷ all at-risk in the epoch × pot</p>
        <ul className="max-w-[70ch] list-disc space-y-2 pl-5 text-sm text-muted">
          <li>Eligible at-risk is the smaller of what you put at risk and the value of your staked $WIG that no other open call is using.</li>
          <li>An open call keeps its share of your stake in use until its round settles or is cancelled.</li>
          <li>Your stake is checked when you call and again when you claim. The lower value counts.</li>
          <li>One wallet can receive up to {boost ? sol(boost.cap) : "–"} SOL worth of boost per epoch.</li>
          <li>Boost is paid in $WIG and staked for you. Unstaking it takes the usual 7 days.</li>
          <li>A call counts in the epoch its round settles in.</li>
          <li>You have 7 days to claim once an epoch is funded. What&apos;s left goes back into the pot.</li>
        </ul>
        <p className="text-sm text-muted">Boost pot account: <span className="num break-all text-ink">{pda.boostWig().toBase58()}</span></p>
      </section>
      {boost && boost.epochs.some((e) => e.funded) && (
        <section className="panel overflow-x-auto p-5">
          <h2 className="mb-2 text-lg font-bold">Past epochs</h2>
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted"><tr className="[&>th]:py-2 [&>th]:font-normal"><th>Epoch</th><th className="text-right">Pot</th><th className="text-right">At risk</th><th className="text-right">Claims</th></tr></thead>
            <tbody className="num">{boost.epochs.filter((e) => e.funded).map((e) => (
              <tr key={e.id} className="border-t border-line [&>td]:py-3"><td>{e.id}</td><td className="text-right"><Wig raw={e.pot} compact /></td><td className="text-right">{sol(e.totalAtRisk)} SOL</td>
                <td className="text-right text-muted">{now > e.claimDeadline ? "Ended" : `${span(e.claimDeadline - now)} left`}</td></tr>
            ))}</tbody>
          </table>
        </section>
      )}
    </Page>
  );
}
