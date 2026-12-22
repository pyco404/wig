import "server-only";

const cache = new Map<string, { at: number; value: unknown }>();
const inFlight = new Map<string, Promise<unknown>>();

/** Caches a loader for `ttl` seconds, shares concurrent calls, and serves the stale value if a refresh fails. */
export async function cached<T>(key: string, ttl: number, load: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttl * 1000) return hit.value as T;
  let run = inFlight.get(key) as Promise<T> | undefined;
  if (!run) {
    run = load()
      .then((value) => {
        if (cache.size > 500) cache.delete(cache.keys().next().value!);
        cache.set(key, { at: Date.now(), value });
        return value;
      })
      .finally(() => inFlight.delete(key));
    inFlight.set(key, run);
  }
  return run.catch((e) => {
    if (hit) return hit.value as T;
    throw e;
  });
}

export async function getJson<T>(url: string, headers: Record<string, string> = {}): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, { headers, cache: "no-store", signal: AbortSignal.timeout(12_000) }).catch(() => null);
    if (res?.ok) return res.json() as Promise<T>;
    if (attempt >= 2 || (res && res.status !== 429 && res.status < 500))
      throw new Error(`${new URL(url).host}: ${res ? `HTTP ${res.status}` : "no response"}`);
    await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
  }
}

export const isMint = (s: string) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s);

/** The keeper's API. It runs elsewhere in production, so every request carries KEEPER_API_TOKEN. */
export function keeperFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const base = process.env.KEEPER_API_URL ?? "http://127.0.0.1:8787";
  const token = process.env.KEEPER_API_TOKEN;
  const headers = new Headers(init.headers);
  if (token) headers.set("authorization", `Bearer ${token}`);
  return fetch(`${base.replace(/\/$/, "")}${path}`, { cache: "no-store", ...init, headers });
}
