"use client";
import { useSearchParams } from "next/navigation";
import { useCallback } from "react";
import type { Category, Token } from "./types";

export const TABS: { id: Category; label: string }[] = [
  { id: "new", label: "New" }, { id: "established", label: "Established" }, { id: "majors", label: "Majors" },
];

const query = (tab: Category) => (tab === "new" ? "" : `?tab=${tab}`);
export const tokensPage = (tab: Category) => `/tokens${query(tab)}`;
/** The Rounds page at the token's panel, on the tab the visitor was using. */
export const roundsPage = () => {
  const tab = new URLSearchParams(location.search).get("tab");
  return `/${query(TABS.find((t) => t.id === tab)?.id ?? "new")}#token`;
};

/** The token tab, kept in the URL so a link or a reload opens the same one. Needs a Suspense boundary above it. */
export function useTab(): [Category, (tab: Category) => void] {
  const value = useSearchParams().get("tab");
  const set = useCallback((tab: Category) => history.replaceState(null, "", `${location.pathname}${query(tab)}`), []);
  return [TABS.find((t) => t.id === value)?.id ?? "new", set];
}

/** One tab's tokens, or all of them. New tokens come newest first, the rest busiest first. Unknown ones count as new. */
export function inTab(mints: string[], tokens: Map<string, Token> | undefined, tab?: Category): string[] {
  const by = (m: string) => (tab === "new" ? tokens?.get(m)?.createdAt : tokens?.get(m)?.volume24h) ?? 0;
  return mints.filter((m) => !tab || (tokens?.get(m)?.category ?? "new") === tab).sort((a, b) => by(b) - by(a));
}
