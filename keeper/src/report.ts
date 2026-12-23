// The weekly report: how the vault did on the last 7 days of settled calls, by direction and by token age, with
// calibration (shown chance against what happened). Built by the keeper once a week and served at GET /report.
import type { OddsStore, PnlRow } from "./odds-store";

export const WEEK = 7 * 86400;

const pct = (x: number | null) => (x === null ? "–" : `${x >= 0 && x !== 0 ? "+" : ""}${(100 * x).toFixed(1)}%`);
const chance = (x: number | null) => (x === null ? "–" : `${(100 * x).toFixed(1)}%`);
const sol = (x: number) => x.toFixed(3);
const AGE_NAMES: Record<string, string> = { "1-24h": "1–24h (young)", "1-15d": "1–15 days", "15d+": "over 15 days", majors: "majors", unknown: "age unknown" };

function table(label: string, rows: PnlRow[], name: (r: PnlRow) => string) {
  if (!rows.length) return [`No settled calls.`, ""];
  return [
    `| ${label} | calls | shown | hit | at risk (SOL) | vault profit (SOL) | vault P&L |`,
    "|---|---|---|---|---|---|---|",
    ...rows.map((r) => `| ${name(r)} | ${r.calls} | ${chance(r.shown)} | ${chance(r.calls ? r.hits / r.calls : null)} | ${sol(r.atRisk)} | ${sol(r.profit)} | ${pct(r.pnl)} |`),
    "",
  ];
}

/** The report for the 7 days up to `now`, in Markdown. */
export function weeklyReport(odds: OddsStore, now: number): string {
  const { bySide, byAge } = odds.pnl(now - WEEK);
  const all = bySide.reduce((a, r) => ({ calls: a.calls + r.calls, atRisk: a.atRisk + r.atRisk, profit: a.profit + r.profit }), { calls: 0, atRisk: 0, profit: 0 });
  const day = (t: number) => new Date(t * 1000).toISOString().slice(0, 16).replace("T", " ");
  const negative = bySide.filter((r) => r.pnl !== null && r.pnl < 0).map((r) => (r.name === "up" ? "Up" : "Down"));
  return [
    `# Vault report, ${day(now - WEEK)} to ${day(now)} UTC`,
    "",
    `${all.calls} calls settled as a hit or a miss, ${sol(all.atRisk)} SOL at risk, vault profit ${sol(all.profit)} SOL (${pct(all.atRisk > 0 ? all.profit / all.atRisk : null)}). ` +
      "Vault P&L is the at-risk SOL kept from misses, less what hits won on top of their own, over all the at-risk SOL. Refunds and voids are left out.",
    "",
    ...(negative.length ? [`**${negative.join(" and ")} lost the vault money this week.**`, ""] : []),
    "## By direction",
    "",
    ...table("direction", bySide, (r) => (r.name === "up" ? "Up" : "Down")),
    "## By token age when called",
    "",
    ...table("age", byAge, (r) => AGE_NAMES[r.name] ?? r.name),
    "One week is a small sample: a few lucky hits on long odds swing these numbers. Read them next to the calibration columns, and over several weeks.",
    "",
  ].join("\n");
}
