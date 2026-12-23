"use client";
import { Suspense, useMemo, useState } from "react";
import { type Pick } from "@/components/call-panel";
import { CallRow } from "@/components/call-row";
import { CallSlip } from "@/components/call-slip";
import { TokenList } from "@/components/token-list";
import { TokenPanel } from "@/components/token-panel";
import { Empty } from "@/components/ui";
import { useCalls, useOdds, useTokenList, useTokens } from "@/lib/chain";
import { between } from "@/lib/game";
import { useSession } from "@/lib/session";
import { matching, useFilter } from "@/lib/tabs";
import { useTokenPick } from "@/lib/token-pick";

/** The tab comes from the URL, which isn't known while prerendering. */
export default function CallPage() {
  return <Suspense><Home /></Suspense>;
}

function Home() {
  const { publicKey } = useSession();
  const list = useTokenList();
  const { picked, pick: setPicked } = useTokenPick();
  const [filter, setFilter] = useFilter();
  const view = `${filter.tab}/${filter.launchpad ?? ""}`;
  // Until someone picks a token, show the list's first. Remembered, so a token joining the list can't swap it mid-call.
  const [first, setFirst] = useState<{ view: string; mint: string } | null>(null);
  if (!list.loading && (first?.view !== view || !list.mints.includes(first.mint))) {
    const mint = matching(list.mints, list.tokens, filter)[0] ?? list.mints[0];
    if (mint && (first?.mint !== mint || first.view !== view)) setFirst({ view, mint });
  }
  const mint = picked ?? first?.mint ?? null;
  const extra = useTokens(mint && !list.tokens?.has(mint) ? [mint] : []).data;
  const token = mint ? list.tokens?.get(mint) ?? extra?.get(mint) : undefined;
  const symbol = token?.symbol ?? (mint ? `${mint.slice(0, 6)}…` : "");

  const [pick, setPick] = useState<Pick>({ side: "up", hours: 4, at: 0 });
  const odds = useOdds(mint).data;
  const points = odds?.mint === mint ? odds.curves[pick.side][pick.hours] ?? [] : [];
  const levels = points.length ? [{ price: between(points, pick.at).target, label: "target", tone: pick.side } as const] : [];
  const mine = useCalls(publicKey?.toBase58() ?? null).data;
  const here = useMemo(() => (mine ?? []).filter((c) => c.mint === mint && c.status === "open"), [mine, mint]);

  const [opened, setOpened] = useState(0);
  const callIt = (m: string) => {
    setPicked(m);
    setPick((p) => ({ ...p, at: 0 }));
    setOpened((n) => n + 1);
  };
  const choose = (m: string) => {
    setPicked(m);
    setPick((p) => ({ ...p, at: 0 }));
    // The token is below the list on smaller screens.
    if (matchMedia("(max-width: 1279.98px)").matches) document.getElementById("token")?.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  };

  return (
    <main className="mx-auto max-w-[1500px] space-y-4 p-4">
      <h1 className="font-head text-xl font-bold md:text-2xl">Call where new Solana launches are going.</h1>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_340px] xl:grid-cols-[340px_minmax(0,1fr)_340px] 2xl:grid-cols-[380px_minmax(0,1fr)_380px]">
        <TokenList mints={list.mints} tokens={list.tokens} selected={mint} onSelect={choose} onCall={callIt} filter={filter} onFilter={setFilter} loading={list.loading} failed={list.failed} className="lg:col-span-2 xl:col-span-1" />
        <div className="space-y-4">
          {mint ? (
            <>
              <TokenPanel mint={mint} token={token} hours={pick.hours} levels={levels} />
              {here.length > 0 && (
                <section aria-labelledby="here" className="panel px-4 pt-4">
                  <h2 id="here" className="text-lg font-bold">Your open calls on ${symbol}</h2>
                  <ul>{here.map((c) => <CallRow key={c.key} c={c} token={token} />)}</ul>
                </section>
              )}
            </>
          ) : (
            <section className="panel"><Empty>{list.loading ? "Loading tokens…" : "Pick a new launch, or paste a mint, to call where it's going."}</Empty></section>
          )}
        </div>
        <CallSlip mint={mint} symbol={symbol} pick={pick} onPick={setPick} opened={opened} />
      </div>
    </main>
  );
}
