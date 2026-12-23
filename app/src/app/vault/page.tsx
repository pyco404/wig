"use client";
import { Empty, Page } from "@/components/ui";
import { TreasuryActivity } from "@/components/treasury-activity";
import { useTreasury, useVault } from "@/lib/chain";
import type { PnlRow, Vault } from "@/lib/types";

const solText = (n: number, digits = 2) => `${n.toLocaleString("en-US", { maximumFractionDigits: digits })} SOL`;
const pctText = (n: number | null) => (n === null ? "–" : `${(n * 100).toLocaleString("en-US", { maximumFractionDigits: 1 })}%`);

const signed = (n: number | null) => (n === null ? "–" : `${n > 0 ? "+" : ""}${pctText(n)}`);
const NAMES: Record<string, string> = {
  up: "Up", down: "Down", "1-24h": "Launches, 1–24h old", "1-15d": "Launches, 1–15 days old", "15d+": "Over 15 days old", majors: "Majors", unknown: "Age unknown",
};

/** Vault P&L by direction and by token age, this week next to all time. */
function Pnl({ pnl }: { pnl: NonNullable<Vault["pnl"]> }) {
  const rows = (pick: (p: NonNullable<Vault["pnl"]>["all"]) => PnlRow[]) => pick(pnl.all).map((all) => ({ all, week: pick(pnl.week).find((w) => w.name === all.name) }));
  const groups = [{ label: "By direction", rows: rows((p) => p.bySide) }, { label: "By token age when called", rows: rows((p) => p.byAge) }];
  if (!pnl.all.bySide.length) return <p className="text-muted">No settled calls yet.</p>;
  return (
    <table className="num w-full text-left">
      <thead className="text-xs text-muted">
        <tr><th scope="col" className="py-1 font-normal">Calls on</th><th scope="col" className="py-1 text-right font-normal">Last 7 days</th><th scope="col" className="py-1 text-right font-normal">All time</th></tr>
      </thead>
      {groups.map((g) => (
        <tbody key={g.label} className="border-t border-line">
          <tr><th scope="rowgroup" colSpan={3} className="pt-2 pb-1 text-xs font-medium text-muted">{g.label}</th></tr>
          {g.rows.map(({ all, week }) => (
            <tr key={all.name}>
              <th scope="row" className="py-1 font-normal">{NAMES[all.name] ?? all.name}</th>
              <td className="py-1 text-right">{signed(week?.pnl ?? null)} <span className="text-xs text-muted">· {(week?.calls ?? 0).toLocaleString("en-US")}</span></td>
              <td className="py-1 text-right">{signed(all.pnl)} <span className="text-xs text-muted">· {all.calls.toLocaleString("en-US")}</span></td>
            </tr>
          ))}
        </tbody>
      ))}
    </table>
  );
}

export default function VaultPage() {
  const { data: v, isError } = useVault();
  const { data: treasury } = useTreasury();
  return (
    <Page title="Vault" intro="Every call is made against the vault: it pays hits and keeps what's at risk on misses. Its limits keep any one call, token or day from draining it. Only the admin funds it or withdraws from it, and every move is listed below.">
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
          {v.pnl && <section aria-labelledby="pnl" className="panel space-y-2 p-4 text-sm">
            <h2 id="pnl" className="text-lg font-bold">Vault P&amp;L</h2>
            <p className="text-muted">Vault profit over the SOL at risk, on calls that hit or missed, with the number of calls. A week is a small sample: a few hits on long odds swing it.</p>
            <Pnl pnl={v.pnl} />
          </section>}
          <section aria-labelledby="limits" className="panel p-4 text-sm">
            <h2 id="limits" className="text-lg font-bold">Limits</h2>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-muted">
              <li>One call pays at most {v.limits.maxPayoutPct}% of the vault, and at most {v.limits.maxMultiplier}× what&apos;s at risk.</li>
              <li>Open calls on one token can pay at most {v.limits.maxTokenOpenPct}% of the vault, and one token at most {v.limits.maxTokenDailyPct}% a day.</li>
              <li>All open calls together can pay at most {v.limits.maxTotalOpenPct}% of the vault.</li>
              <li>A call pays at most a quarter of what it would cost to push the price to its target.</li>
              <li>On a token with less than a day of price history, one call pays at most {v.limits.youngPayoutPct}% of the vault, with 10% more edge.</li>
            </ul>
            <p className="num mt-3 text-xs text-muted">Deposited {solText(v.deposited)} · withdrawn {solText(v.withdrawn)}{v.swept > 0 && ` · sent to boost by earlier versions ${solText(v.swept)}`}</p>
          </section>
        </>
      )}
      <TreasuryActivity treasury={treasury} />
    </Page>
  );
}
