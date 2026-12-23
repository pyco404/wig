"use client";
import { useRouter } from "next/navigation";
import { Suspense } from "react";
import { TokenList } from "@/components/token-list";
import { useTokenList } from "@/lib/chain";
import { callPage, useFilter } from "@/lib/tabs";
import { useTokenPick } from "@/lib/token-pick";

export default function TokensPage() {
  return <Suspense><AllTokens /></Suspense>;
}

function AllTokens() {
  const router = useRouter();
  const { picked, pick } = useTokenPick();
  const [filter, setFilter] = useFilter();
  return (
    <main className="mx-auto max-w-[1100px] p-4">
      <TokenList {...useTokenList()} full filter={filter} onFilter={setFilter} selected={picked}
        onSelect={(mint) => { pick(mint); router.push(callPage()); }} onCall={(mint) => { pick(mint); router.push(callPage()); }} />
    </main>
  );
}
