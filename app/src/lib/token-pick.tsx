"use client";
import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { TokenSearch } from "@/components/token-search";
import { roundsPage } from "./tabs";

type Pick = { picked: string | null; pick(mint: string): void; searching: boolean; openSearch(): void };
const Context = createContext<Pick | null>(null);

/** The token shown on Rounds. Kept above the pages so the search can set it from anywhere. */
export function useTokenPick(): Pick {
  const p = useContext(Context);
  if (!p) throw new Error("useTokenPick needs TokenPickProvider");
  return p;
}

export function TokenPickProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [picked, pick] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  const openSearch = useCallback(() => setSearching(true), []);
  const value = useMemo(() => ({ picked, pick, searching, openSearch }), [picked, searching, openSearch]);
  return (
    <Context.Provider value={value}>
      {children}
      {searching && (
        <TokenSearch selected={picked} onClose={() => setSearching(false)} onSelect={(mint) => { pick(mint); setSearching(false); router.push(roundsPage()); }} />
      )}
    </Context.Provider>
  );
}
