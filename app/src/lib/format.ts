export const toSol = (lamports: bigint) => Number(lamports) / 1e9;

export function sol(lamports: bigint, digits = 3): string {
  const n = toSol(lamports);
  if (n !== 0 && Math.abs(n) < 10 ** -digits) return `${n < 0 ? "-" : ""}<${10 ** -digits}`;
  return n.toLocaleString("en-US", { maximumFractionDigits: digits });
}

/** Parses user input without floating point. Null when it isn't a positive amount with at most 9 decimals. */
export function parseSol(text: string): bigint | null {
  const m = /^(\d{0,9})(?:\.(\d{0,9}))?$/.exec(text.trim());
  if (!m || (!m[1] && !m[2])) return null;
  const v = BigInt(m[1] || "0") * 1_000_000_000n + BigInt((m[2] ?? "").padEnd(9, "0"));
  return v > 0n ? v : null;
}

/** Like parseSol, for a token with `decimals` places. Accepts thousands separators. */
export function parseUnits(text: string, decimals: number): bigint | null {
  const m = /^(\d{0,15})(?:\.(\d*))?$/.exec(text.trim().replaceAll(",", ""));
  if (!m || (!m[1] && !m[2]) || (m[2]?.length ?? 0) > decimals) return null;
  const v = BigInt((m[1] || "0") + (m[2] ?? "").padEnd(decimals, "0"));
  return v > 0n ? v : null;
}

/** Raw token units as text: "1,234.5", or "1.2M" when compact. */
export const units = (raw: bigint, decimals: number, compact = false) =>
  (Number(raw) / 10 ** decimals).toLocaleString("en-US", compact ? { notation: "compact", maximumFractionDigits: 2 } : { maximumFractionDigits: 2 });

const SUB = "₀₁₂₃₄₅₆₇₈₉";
/** Meme-token prices: $0.0₅1234 means five zeros after the point. */
export function usd(p: number | null): string {
  if (p === null) return "–";
  if (p === 0) return "$0";
  if (p >= 1) return `$${p.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
  const zeros = -Math.floor(Math.log10(p)) - 1;
  if (zeros < 4) return `$${p.toFixed(zeros + 4)}`;
  const digits = Math.round(p * 10 ** (zeros + 4)).toString().padEnd(4, "0");
  return `$0.0${[...String(zeros)].map((d) => SUB[+d]).join("")}${digits}`;
}

export const compactUsd = (n: number | null) =>
  n === null ? "–" : `$${n.toLocaleString("en-US", { notation: "compact", maximumFractionDigits: 1 })}`;

export const pct = (n: number | null, digits = 1) =>
  n === null ? "–" : `${n > 0 ? "+" : ""}${n.toLocaleString("en-US", { maximumFractionDigits: digits })}%`;

/** A move factor as a percentage: "9%", "0.4%", "100%". */
export const share = (factor: bigint) => {
  const n = Number(factor) / 1e10;
  return n > 0 && n < 0.1 ? "<0.1%" : `${n.toLocaleString("en-US", { maximumFractionDigits: n < 10 ? 1 : 0 })}%`;
};

/** The two largest units: "3d 4h", "12m 05s". */
export function span(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const [d, h, m] = [Math.floor(s / 86400), Math.floor(s / 3600) % 24, Math.floor(s / 60) % 60];
  if (d) return `${d}d ${h}h`;
  if (h) return `${h}h ${String(m).padStart(2, "0")}m`;
  return `${m}m ${String(s % 60).padStart(2, "0")}s`;
}

export function age(createdAt: number | null): string {
  if (!createdAt) return "–";
  const s = Date.now() / 1000 - createdAt;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  const d = Math.floor(s / 86400);
  return d < 60 ? `${d}d` : `${Math.floor(d / 30)}mo`;
}

export const short = (key: string) => `${key.slice(0, 4)}…${key.slice(-4)}`;
