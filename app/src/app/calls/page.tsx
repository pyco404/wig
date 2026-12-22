"use client";
import { useMemo, useState } from "react";
import { CallRow } from "@/components/call-row";
import { SignInButton } from "@/components/sign-in-button";
import { Empty, Page } from "@/components/ui";
import { useBoost, useCalls, useTokens } from "@/lib/chain";
import { sol } from "@/lib/format";
import { profit } from "@/lib/game";
import { useSession } from "@/lib/session";

export default function CallsPage() {
  const { publicKey } = useSession();
  const calls = useCalls(publicKey?.toBase58() ?? null);
  const boost = useBoost().data;
  const { data: tokens } = useTokens(useMemo(() => (calls.data ?? []).map((c) => c.mint), [calls.data]));
  const [tab, setTab] = useState<"open" | "done">("open");
  const rows = (calls.data ?? []).filter((c) => (tab === "open") === (c.status === "open"));
  const settled = (calls.data ?? []).filter((c) => c.status === "hit" || c.status === "miss");
  const net = settled.reduce((sum, c) => sum + (profit(c) ?? 0n), 0n);
  return (
    <Page title="My calls" intro="Every call you've made. Hits and misses are paid to your wallet automatically. Boost on a hit is paid in $WIG once its epoch's pot is funded: claim it here within 7 days.">
      {publicKey && settled.length > 0 && (
        <p className="num text-sm text-muted">
          <span className={net < 0n ? "text-down" : "text-up"}>{net > 0n ? "+" : ""}{sol(net)} SOL</span> over {settled.length} settled call{settled.length === 1 ? "" : "s"} ·{" "}
          {Math.round((settled.filter((c) => c.status === "hit").length / settled.length) * 100)}% hit
        </p>
      )}
      <div role="group" aria-label="Calls to show" className="flex gap-2">
        {(["open", "done"] as const).map((t) => (
          <button key={t} onClick={() => setTab(t)} aria-pressed={tab === t}
            className={`btn text-sm ${tab === t ? "border border-accent text-accent" : "border border-line text-muted hover:text-ink"}`}>
            {t === "open" ? "Open" : "Finished"}
          </button>
        ))}
      </div>
      <section className="panel px-4">
        {!publicKey ? (
          <div className="flex flex-col items-center py-8"><Empty>Sign in to see your calls.</Empty><SignInButton /></div>
        ) : rows.length ? (
          <ul>{rows.map((c) => <CallRow key={c.key} c={c} token={tokens?.get(c.mint)} epoch={boost?.epochs.find((e) => e.id === c.boostEpoch)} />)}</ul>
        ) : (
          <Empty>{calls.isError ? "Couldn't load your calls. Retrying." : calls.isPending ? "Loading…" : tab === "open" ? "No open calls. Pick a token and call your shot." : "Nothing has finished yet."}</Empty>
        )}
      </section>
    </Page>
  );
}
