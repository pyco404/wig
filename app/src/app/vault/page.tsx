"use client";
import { Empty, Page } from "@/components/ui";
import { useVault } from "@/lib/chain";

const solText = (n: number, digits = 2) => `${n.toLocaleString("en-US", { maximumFractionDigits: digits })} SOL`;
const pctText = (n: number | null) => (n === null ? "–" : `${(n * 100).toLocaleString("en-US", { maximumFractionDigits: 1 })}%`);

export default function VaultPage() {
  const { data: v, isError } = useVault();
  return (
    <Page title="Vault" intro="Every call is made against the vault: it pays hits and keeps what's at risk on misses. Its limits keep any one call, token or day from draining it. Each week half of what it holds above its reserve buys $WIG for the boost pot.">
      {!v ? (
        <section className="panel"><Empty>{isError ? "Couldn't reach the vault. Retrying." : "Loading…"}</Empty></section>
      ) : (
        <>
          {v.limits.paused && <p role="status" className="panel p-4 text-sm">New calls are paused. Open calls still settle and pay.</p>}
          <section aria-label="Vault" className="grid grid-cols-2 gap-3 md:grid-cols-4">
            {([
              ["Balance", solText(v.balance), `${solText(v.capital)} free to back calls`],
              ["Open liability", solText(v.openLiability), "Paid out if every open call hits"],
              ["All-time paid", solText(v.paid), `To ${v.hits.toLocaleString("en-US")} hit${v.hits === 1 ? "" : "s"}`],
              ["Edge", pctText(v.edge), `Vault profit over SOL at risk: ${v.profit >= 0 ? "+" : ""}${solText(v.profit)}`],
            ] as const).map(([name, value, note]) => (
              <div key={name} className="panel p-4">
                <p className="text-sm text-muted">{name}</p>
                <p className="num mt-1 text-2xl font-bold">{value}</p>
                <p className="mt-1 text-xs text-muted">{note}</p>
              </div>
            ))}
          </section>
          <section aria-labelledby="odds" className="panel space-y-2 p-4 text-sm">
            <h2 id="odds" className="text-lg font-bold">Are the odds fair?</h2>
            <p className="text-muted">The chance shown on each call comes from how often similar calls hit in the past, less a 10% edge. Over settled calls:</p>
            <p className="num">Chance shown {pctText(v.shownChance)} · actually hit {pctText(v.hitRate)} · {v.calibrated.toLocaleString("en-US")} calls</p>
            {v.young.calls > 0 && (
              <p className="num">Young tokens: chance shown {pctText(v.young.shownChance)} · actually hit {pctText(v.young.hitRate)} · {v.young.calls.toLocaleString("en-US")} calls</p>
            )}
          </section>
          <section aria-labelledby="limits" className="panel p-4 text-sm">
            <h2 id="limits" className="text-lg font-bold">Limits</h2>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-muted">
              <li>One call pays at most {v.limits.maxPayoutPct}% of the vault, and at most {v.limits.maxMultiplier}× what&apos;s at risk.</li>
              <li>Open calls on one token can pay at most {v.limits.maxTokenOpenPct}% of the vault, and one token at most {v.limits.maxTokenDailyPct}% a day.</li>
              <li>All open calls together can pay at most {v.limits.maxTotalOpenPct}% of the vault.</li>
              <li>A call pays at most a quarter of what it would cost to push the price to its target.</li>
              <li>On a token with less than a day of price history, one call pays at most {v.limits.youngPayoutPct}% of the vault, with 10% more edge.</li>
            </ul>
            <p className="num mt-3 text-xs text-muted">Deposited {solText(v.deposited)} · withdrawn {solText(v.withdrawn)} · sent to boost {solText(v.swept)}</p>
          </section>
        </>
      )}
    </Page>
  );
}
