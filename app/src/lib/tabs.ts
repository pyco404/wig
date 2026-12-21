"use client";
import { useSearchParams } from "next/navigation";
import { useMemo } from "react";
import type { Category, Launchpad, Token } from "./types";

export const TABS: { id: Category; label: string }[] = [
  { id: "new", label: "New" }, { id: "established", label: "Established" }, { id: "majors", label: "Majors" },
];

/** What the token list shows: one tab, and optionally one launchpad's tokens. */
export type Filter = { tab: Category; launchpad: string | null };

const read = (q: { get(name: string): string | null }): Filter => {
  const tab = TABS.find((t) => t.id === q.get("tab"))?.id ?? "new";
  return { tab, launchpad: tab === "majors" ? null : q.get("launchpad") || null };
};
const query = ({ tab, launchpad }: Filter) => {
  const q = new URLSearchParams();
  if (tab !== "new") q.set("tab", tab);
  if (launchpad) q.set("launchpad", launchpad);
  return q.size ? `?${q}` : "";
};
export const tokensPage = (f: Filter) => `/tokens${query(f)}`;
/** The Rounds page at the token's panel, with the filter the visitor was using. */
export const roundsPage = () => `/${query(read(new URLSearchParams(location.search)))}#token`;

/** The filter, kept in the URL so a link or a reload shows the same list. Needs a Suspense boundary above it. */
export function useFilter(): [Filter, (next: Filter) => void] {
  const params = useSearchParams();
  return [useMemo(() => read(params), [params]), setFilter];
}
const setFilter = (next: Filter) => history.replaceState(null, "", `${location.pathname}${query(next)}`);

/** Tokens that match the filter, or all of them. New ones come newest first, the rest busiest first. Unknown ones count as new. */
export function matching(mints: string[], tokens: Map<string, Token> | undefined, filter?: Filter): string[] {
  const by = (m: string) => (filter?.tab === "new" ? tokens?.get(m)?.createdAt : tokens?.get(m)?.volume24h) ?? 0;
  return mints.filter((m) => {
    const t = tokens?.get(m);
    return !filter || ((t?.category ?? "new") === filter.tab && (!filter.launchpad || t?.launchpad?.slug === filter.launchpad));
  }).sort((a, b) => by(b) - by(a));
}

/** Launchpads of a tab's tokens, most tokens first and Other last. The chosen one is kept even when it has none left. */
export function launchpads(mints: string[], tokens: Map<string, Token> | undefined, { tab, launchpad }: Filter): Launchpad[] {
  if (tab === "majors") return [];
  const found = new Map<string, { pad: Launchpad; n: number }>();
  for (const m of matching(mints, tokens, { tab, launchpad: null })) {
    const pad = tokens?.get(m)?.launchpad;
    if (pad) found.set(pad.slug, { pad, n: (found.get(pad.slug)?.n ?? 0) + 1 });
  }
  const pads = [...found.values()].sort((a, b) => +(a.pad.slug === "other") - +(b.pad.slug === "other") || b.n - a.n).map((f) => f.pad);
  if (!launchpad || found.has(launchpad)) return pads;
  const known = [...(tokens?.values() ?? [])].find((t) => t.launchpad?.slug === launchpad)?.launchpad;
  return known ? [...pads, known] : pads;
}
