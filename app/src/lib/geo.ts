/**
 * Where calls can't be made from. Countries are ISO 3166-1 codes; regions are ISO 3166-2, like CA-ON. Set GEO_BLOCKED,
 * comma-separated, to replace the list.
 *
 * The default: places under comprehensive US sanctions (Cuba, Iran, North Korea, Syria, and Crimea, Sevastopol, Donetsk
 * and Luhansk in Ukraine), then the United States, the United Kingdom, France, Singapore and Ontario.
 */
export const DEFAULT_BLOCKED = ["CU", "IR", "KP", "SY", "UA-43", "UA-40", "UA-14", "UA-09", "US", "GB", "FR", "SG", "CA-ON"];

export function blockedList(env = process.env.GEO_BLOCKED): Set<string> {
  const list = env?.trim() ? env.split(",") : DEFAULT_BLOCKED;
  return new Set(list.map((c) => c.trim().toUpperCase()).filter(Boolean));
}

/** The visitor's country and region from the host's headers: Vercel's, or Cloudflare's. Null where the host gives none. */
export function locate(h: Headers): { country: string | null; region: string | null } {
  const country = (h.get("x-vercel-ip-country") ?? h.get("cf-ipcountry"))?.toUpperCase() ?? null;
  const region = (h.get("x-vercel-ip-country-region") ?? h.get("cf-region-code"))?.toUpperCase() ?? null;
  // Cloudflare's codes for unknown and Tor.
  return { country: country && !["XX", "T1"].includes(country) ? country : null, region };
}

/** Whether a visitor is blocked. Visitors whose location the host doesn't give are let in. */
export function isBlocked(where: { country: string | null; region: string | null }, blocked: Set<string>): boolean {
  if (!where.country) return false;
  return blocked.has(where.country) || (!!where.region && blocked.has(`${where.country}-${where.region}`));
}
