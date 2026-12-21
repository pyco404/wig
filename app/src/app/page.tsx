"use client";
import { DURATIONS } from "@wig/client";
import { Suspense, useMemo, useState } from "react";
import { CallSlip } from "@/components/call-slip";
import { RoundPanel } from "@/components/round-panel";
import { Settled, settledRounds } from "@/components/settled";
import { TokenList } from "@/components/token-list";
import { TokenPanel } from "@/components/token-panel";
import { Empty } from "@/components/ui";
import { listable, running, useRounds, useTokens } from "@/lib/chain";
import { useSession } from "@/lib/session";
import { inTab, useTab } from "@/lib/tabs";
import { useTokenPick } from "@/lib/token-pick";

/** The tab comes from the URL, which isn't known while prerendering. */
export default function RoundsPage() {
  return <Suspense><Rounds /></Suspense>;
}

function Rounds() {
  const { publicKey } = useSession();
  const { data, isPending, isError } = useRounds();
  const rounds = useMemo(() => data ?? [], [data]);
  const { picked, pick: setPicked } = useTokenPick();
  const [duration, setDuration] = useState<number>(DURATIONS[1]);

  const listed = useMemo(() => running(rounds), [rounds]);
  const wanted = useMemo(
    () => [...listed, ...settledRounds(rounds).map((r) => r.mint), ...(picked ? [picked] : [])], [listed, rounds, picked]);
  const { data: tokens, isLoading } = useTokens(wanted);
  const [category, setCategory] = useTab();
  const shown = useMemo(() => listable(listed, tokens), [listed, tokens]);
  // Until someone picks a token, show the tab's first. Remembered, so a newer token joining the list can't swap the
  // round under a call that's being filled in.
  const [first, setFirst] = useState<{ category: string; mint: string } | null>(null);
  const loading = isPending || isLoading;
  if (!loading && (first?.category !== category || !shown.includes(first.mint))) {
    const mint = inTab(shown, tokens, category)[0] ?? shown[0];
    if (mint && (first?.mint !== mint || first.category !== category)) setFirst({ category, mint });
  }
  const mint = picked ?? first?.mint ?? null;
  const token = mint ? tokens?.get(mint) : undefined;
  const symbol = token?.symbol ?? (mint ? `${mint.slice(0, 6)}…` : "");

  // One round takes calls while earlier ones run to their end. Live rounds are listed soonest to end first.
  const { open, live } = useMemo(() => {
    const own = rounds.filter((r) => r.mint === mint && r.duration === duration);
    return {
      open: own.find((r) => r.status === "open") ?? null,
      live: own.filter((r) => r.status === "locked").sort((a, b) => a.endTs - b.endTs),
    };
  }, [rounds, mint, duration]);
  const [tab, setTab] = useState<"open" | "live">("open");
  const [liveKey, setLiveKey] = useState<string | null>(null);
  // The search can change the token too. Start each one on its open round.
  const [shownFor, setShownFor] = useState(picked);
  if (shownFor !== picked) {
    setShownFor(picked);
    setTab("open");
    setLiveKey(null);
  }
  const shownLive = live.find((r) => r.key === liveKey) ?? live[0] ?? null;
  const round = tab === "open" ? open : shownLive;
  const pick = (next: { mint?: string; duration?: number }) => {
    if (next.mint) setPicked(next.mint);
    if (next.duration) setDuration(next.duration);
    setTab("open");
    setLiveKey(null);
  };

  const choose = (m: string) => {
    pick({ mint: m });
    // The round is below the list on smaller screens.
    if (matchMedia("(max-width: 1279.98px)").matches) document.getElementById("token")?.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  };

  return (
    <main className="mx-auto max-w-[1500px] space-y-4 p-4">
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px] xl:grid-cols-[240px_minmax(0,1fr)_300px] 2xl:grid-cols-[280px_minmax(0,1fr)_340px]">
        <TokenList mints={shown} tokens={tokens} rounds={rounds} selected={mint} onSelect={choose} tab={category} onTab={setCategory} loading={loading} failed={isError} className="lg:col-span-2 xl:col-span-1" />
        <div className="space-y-4">
          {mint ? (
            <>
              <TokenPanel mint={mint} token={token} round={round} duration={duration} onDuration={(d) => pick({ duration: d })} />
              <RoundPanel round={round} symbol={symbol} duration={duration} me={publicKey?.toBase58() ?? null}
                tab={tab} onTab={setTab} live={live} onLive={setLiveKey} />
            </>
          ) : (
            <section className="panel"><Empty>{loading ? "Loading rounds…" : "Pick a token, or paste a mint, to see where it's going."}</Empty></section>
          )}
        </div>
        <CallSlip round={open} symbol={symbol} />
      </div>
      <Settled rounds={rounds} tokens={tokens} />
    </main>
  );
}
