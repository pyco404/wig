"use client";
import { useWallet } from "@solana/wallet-adapter-react";
import { DURATIONS } from "@wig/client";
import { useMemo, useState } from "react";
import { CallPanel } from "@/components/call-panel";
import { RoundPanel } from "@/components/round-panel";
import { Settled, settledRounds } from "@/components/settled";
import { TokenList } from "@/components/token-list";
import { TokenPanel } from "@/components/token-panel";
import { Empty } from "@/components/ui";
import { useRounds, useTokens } from "@/lib/chain";

export default function RoundsPage() {
  const { publicKey } = useWallet();
  const { data, isPending, isError } = useRounds();
  const rounds = useMemo(() => data ?? [], [data]);
  const [picked, setPicked] = useState<string | null>(null);
  const [duration, setDuration] = useState<number>(DURATIONS[1]);

  const listed = useMemo(
    () => [...new Set(rounds.filter((r) => r.status === "open" || r.status === "locked").map((r) => r.mint))], [rounds]);
  const wanted = useMemo(
    () => [...listed, ...settledRounds(rounds).map((r) => r.mint), ...(picked ? [picked] : [])], [listed, rounds, picked]);
  const { data: tokens } = useTokens(wanted);
  const mint = picked ?? listed[0] ?? null;
  const token = mint ? tokens?.get(mint) : undefined;
  const symbol = token?.symbol ?? (mint ? `${mint.slice(0, 6)}…` : "");

  // The round taking calls, or the latest one still running.
  const round = useMemo(() => {
    const own = rounds.filter((r) => r.mint === mint && r.duration === duration).sort((a, b) => b.id - a.id);
    return own.find((r) => r.status === "open") ?? own.find((r) => r.status === "locked") ?? null;
  }, [rounds, mint, duration]);

  return (
    <main className="mx-auto max-w-[1500px] space-y-4 p-4">
      <div className="grid gap-4 lg:grid-cols-[280px_minmax(0,1fr)_340px]">
        <TokenList mints={listed} tokens={tokens} rounds={rounds} selected={mint} onSelect={setPicked} loading={isPending} failed={isError} />
        <div className="space-y-4">
          {mint ? (
            <>
              <TokenPanel mint={mint} token={token} round={round} duration={duration} onDuration={setDuration} />
              <RoundPanel round={round} symbol={symbol} duration={duration} me={publicKey?.toBase58() ?? null} />
            </>
          ) : (
            <section className="panel"><Empty>{isPending ? "Loading rounds…" : "Pick a token, or paste a mint, to see where it's going."}</Empty></section>
          )}
        </div>
        <CallPanel key={round?.key ?? "none"} round={round} symbol={symbol} />
      </div>
      <Settled rounds={rounds} tokens={tokens} />
    </main>
  );
}
