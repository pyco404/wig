"use client";
import { useSearchParams } from "next/navigation";
import { useMemo } from "react";
import type { Launchpad, Token } from "./types";

/** New launches are the homepage. Established tokens and majors share the second tab. */
export type Tab = "new" | "more";
export const TABS: { id: Tab; label: string }[] = [{ id: "new", label: "New launches" }, { id: "more", label: "More" }];
export type Sort = "newest" | "hottest";
export const SORTS: { id: Sort; label: string }[] = [{ id: "newest", label: "Newest" }, { id: "hottest", label: "Hottest" }];

/** New launches are tokens this old, in seconds: 1 hour to 15 days. Older ones are in More. */
export const NEW_MIN_AGE = 3600;
export const NEW_MAX_AGE = 15 * 86400;

/** What the token list shows: one tab, its order, and optionally one launchpad's tokens. */
export type Filter = { tab: Tab; launchpad: string | null; sort: Sort };

const read = (q: { get(name: string): string | null }): Filter => {
  // Old links: ?tab=established and ?tab=majors are now in More.
  const tab: Tab = ["more", "established", "majors"].includes(q.get("tab") ?? "") ? "more" : "new";
  return tab === "more" ? { tab, launchpad: null, sort: "newest" } : { tab, launchpad: q.get("launchpad") || null, sort: q.get("sort") === "hot" ? "hottest" : "newest" };
};
const query = ({ tab, launchpad, sort }: Filter) => {
  const q = new URLSearchParams();
  if (tab !== "new") q.set("tab", tab);
  if (launchpad) q.set("launchpad", launchpad);
  if (tab === "new" && sort === "hottest") q.set("sort", "hot");
  return q.size ? `?${q}` : "";
};
export const tokensPage = (f: Filter) => `/tokens${query(f)}`;
/** The Call page at the token's panel, with the filter the visitor was using. */
export const callPage = () => `/${query(read(new URLSearchParams(location.search)))}#token`;

/** The filter, kept in the URL so a link or a reload shows the same list. Needs a Suspense boundary above it. */
export function useFilter(): [Filter, (next: Filter) => void] {
  const params = useSearchParams();
  return [useMemo(() => read(params), [params]), setFilter];
}
const setFilter = (next: Filter) => history.replaceState(null, "", `${location.pathname}${query(next)}`);

/** The tab a token belongs in. A token the keeper hasn't categorised, with no known age, counts as new. */
export function tabOf(t: Token | undefined, now = Date.now() / 1000): Tab {
  if (!t || t.category === "majors" || t.category === "established") return t ? "more" : "new";
  return t.createdAt !== null && now - t.createdAt > NEW_MAX_AGE ? "more" : "new";
}

/** A new launch under an hour old: not in the feed yet, as calls need an hour of price history. */
const tooYoung = (t: Token | undefined, now: number) => !!t?.createdAt && now - t.createdAt < NEW_MIN_AGE;

/**
 * Tokens that match the filter, or all of them. New launches come newest first or by the last hour's volume; More
 * has majors first, then the busiest over 24 hours.
 */
export function matching(mints: string[], tokens: Map<string, Token> | undefined, filter?: Filter): string[] {
  const now = Date.now() / 1000;
  const t = (m: string) => tokens?.get(m);
  const by: (m: string) => number = !filter ? (m) => t(m)?.volume24h ?? 0
    : filter.tab === "more" ? (m) => (t(m)?.category === "majors" ? 1e18 : 0) + (t(m)?.volume24h ?? 0)
    : filter.sort === "hottest" ? (m) => t(m)?.volume1h ?? 0 : (m) => t(m)?.createdAt ?? 0;
  return mints.filter((m) => !filter || (tabOf(t(m), now) === filter.tab && !(filter.tab === "new" && tooYoung(t(m), now))
    && (!filter.launchpad || t(m)?.launchpad?.slug === filter.launchpad))).sort((a, b) => by(b) - by(a));
}

/** Launchpads of a tab's tokens, most tokens first and Other last. The chosen one is kept even when it has none left. */
export function launchpads(mints: string[], tokens: Map<string, Token> | undefined, { tab, launchpad, sort }: Filter): Launchpad[] {
  if (tab !== "new") return [];
  const found = new Map<string, { pad: Launchpad; n: number }>();
  for (const m of matching(mints, tokens, { tab, launchpad: null, sort })) {
    const pad = tokens?.get(m)?.launchpad;
    if (pad) found.set(pad.slug, { pad, n: (found.get(pad.slug)?.n ?? 0) + 1 });
  }
  const pads = [...found.values()].sort((a, b) => +(a.pad.slug === "other") - +(b.pad.slug === "other") || b.n - a.n).map((f) => f.pad);
  if (!launchpad || found.has(launchpad)) return pads;
  const known = [...(tokens?.values() ?? [])].find((t) => t.launchpad?.slug === launchpad)?.launchpad;
  return known ? [...pads, known] : pads;
}
