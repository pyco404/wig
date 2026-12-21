/** fetch with retries. The timeout leaves room for a slow first connection; later ones reuse it. */
export async function retryFetch(url: string | URL | Request, init?: RequestInit): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(url, { ...init, signal: AbortSignal.timeout(12_000) });
      if (res.status !== 429 && res.status < 500) return res;
      if (attempt >= 2) return res;
    } catch (e) {
      if (attempt >= 2) throw e;
    }
    await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
  }
}

/**
 * fetch for RPCs that rate-limit by address: starts at most `perSecond` requests a second, retries included.
 * A 429 holds back every request, not just the one that got it, or the retries would keep the limit tripped.
 */
export function pacedFetch(perSecond: number): typeof retryFetch {
  let next = 0;
  const turn = async () => {
    for (let wait = next - Date.now(); wait > 0; wait = next - Date.now()) await new Promise((r) => setTimeout(r, wait));
    next = Date.now() + 1000 / perSecond;
  };
  return async (url, init) => {
    for (let attempt = 0; ; attempt++) {
      await turn();
      try {
        const res = await fetch(url, { ...init, signal: AbortSignal.timeout(12_000) });
        if ((res.status !== 429 && res.status < 500) || attempt >= 4) return res;
        const asked = Number(res.headers.get("retry-after"));
        const pause = asked > 0 && asked <= 30 ? asked * 1000 : 1500 * 2 ** attempt;
        next = Math.max(next, Date.now() + pause);
      } catch (e) {
        if (attempt >= 2) throw e;
      }
    }
  };
}
