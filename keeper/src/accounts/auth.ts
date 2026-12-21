import { createHmac, createPublicKey, randomBytes, timingSafeEqual, verify } from "node:crypto";
import { PublicKey } from "@solana/web3.js";

const NONCE_SECONDS = 300;
const SESSION_SECONDS = 30 * 86400;
/** Turns 32 raw bytes into the ed25519 key format Node reads. */
const SPKI = Buffer.from("302a300506032b6570032100", "hex");

/** Sign-in by signed message: proves the wallet is yours without a transaction. */
export class Auth {
  private pending = new Map<string, { wallet: string; message: string; expires: number }>();
  constructor(private secret: string, private site: string) {}

  start(wallet: string, now: number): { nonce: string; message: string } {
    for (const [k, p] of this.pending) if (p.expires < now || this.pending.size > 10_000) this.pending.delete(k);
    const nonce = randomBytes(16).toString("hex");
    const message = `${this.site} wants to confirm this wallet is yours.\n\nThis isn't a transaction and costs nothing.\n\nWallet: ${wallet}\nTime: ${new Date(now * 1000).toISOString()}\nNonce: ${nonce}`;
    this.pending.set(nonce, { wallet, message, expires: now + NONCE_SECONDS });
    return { nonce, message };
  }

  /** Each nonce works once. */
  finish(wallet: string, nonce: string, signature: Buffer, now: number): string | null {
    const p = this.pending.get(nonce);
    this.pending.delete(nonce);
    if (!p || p.wallet !== wallet || p.expires < now || signature.length !== 64) return null;
    const key = createPublicKey({ key: Buffer.concat([SPKI, new PublicKey(wallet).toBuffer()]), format: "der", type: "spki" });
    if (!verify(null, Buffer.from(p.message), key, signature)) return null;
    const body = `${wallet}.${now + SESSION_SECONDS}`;
    return `${body}.${this.mac(body)}`;
  }

  /** The wallet a session belongs to, or null. */
  wallet(session: string | undefined, now: number): string | null {
    const [wallet, expires, mac] = (session ?? "").split(".");
    if (!wallet || !expires || !mac || Number(expires) < now) return null;
    const [a, b] = [Buffer.from(mac), Buffer.from(this.mac(`${wallet}.${expires}`))];
    return a.length === b.length && timingSafeEqual(a, b) ? wallet : null;
  }
  private mac = (body: string) => createHmac("sha256", this.secret).update(body).digest("base64url");
}
export const SESSION_MAX_AGE = SESSION_SECONDS;
