// Records scripted walkthroughs of the live site as crisp 1920x1080 MP4s for X.
// Frames come straight from Chrome (CDP screencast, JPEG), so text stays sharp; ffmpeg turns them into H.264.
// On top of the page sits an overlay drawn during recording: captions, title cards, a pointer and highlight rings.
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { Keypair, VersionedTransaction } from "@solana/web3.js";
import { chromium, type Locator, type Page } from "playwright-core";

/** Output size. The page is drawn at VW x VH CSS pixels, scaled by 4/3, so its UI reads larger in the feed. */
export const W = 1920, H = 1080, VW = 1440, VH = 810, SCALE = W / VW;
export const SITE = process.env.APP_URL ?? "https://devnet.trywig.fun";
export const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Everything drawn over the page. Lives in an init script so it comes back after a full navigation. */
const OVERLAY = `(() => {
  if (window.__wig) return;
  const css = \`
    #wig-ov, #wig-ov * { box-sizing: border-box; }
    #wig-ov { position: fixed; inset: 0; z-index: 2147483647; pointer-events: none; font-family: var(--font-space-grotesk), "Space Grotesk", sans-serif; color: #f2f2f0; }
    #wig-card { position: absolute; inset: 0; background: #0e0f12; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 21px; text-align: center;
      background-image: radial-gradient(ellipse 60% 45% at 50% 0%, rgba(242,201,76,.12), transparent 70%); opacity: 0; transition: opacity .6s ease; }
    #wig-card.on { opacity: 1; }
    #wig-card img { width: 112px; height: 112px; }
    #wig-card .k { font: 700 20px/1 var(--font-jetbrains), monospace; color: #f2c94c; letter-spacing: .06em; text-transform: uppercase; }
    #wig-card .t { font-weight: 700; font-size: 72px; line-height: 1.05; max-width: 15ch; }
    #wig-card .s { font: 500 28px/1.35 var(--font-inter), sans-serif; color: #9a9ea8; max-width: 34ch; }
    #wig-card .u { font: 700 33px/1.2 var(--font-jetbrains), monospace; color: #f2c94c; }
    #wig-card .h { display: flex; align-items: center; gap: 10px; margin-top: 6px; font: 500 24px/1 var(--font-inter), sans-serif; color: #9a9ea8; }
    #wig-card .h svg { width: 22px; height: 22px; fill: #f2f2f0; }
    #wig-card em, #wig-cap em { font-style: normal; color: #f2c94c; }
    #wig-cap { position: absolute; left: 92px; bottom: 28px; width: 930px; transform: translateY(18px); opacity: 0; transition: opacity .4s ease, transform .4s ease;
      background: rgba(14,15,18,.94); border: 1px solid #2c2f37; border-radius: 16px; padding: 20px 28px;
      box-shadow: 0 18px 48px rgba(0,0,0,.6); backdrop-filter: blur(8px); }
    #wig-cap.on { opacity: 1; transform: translateY(0); }
    #wig-cap .k { font: 700 15px/1 var(--font-jetbrains), monospace; color: #f2c94c; letter-spacing: .08em; text-transform: uppercase; margin-bottom: 10px; }
    #wig-cap .k:empty { display: none; }
    #wig-cap .t { font-weight: 700; font-size: 40px; line-height: 1.1; }
    #wig-cap .s { font: 500 21px/1.35 var(--font-inter), sans-serif; color: #b4b8c1; margin-top: 8px; }
    #wig-cap .s:empty { display: none; }
    #wig-ptr { position: absolute; left: 0; top: 0; width: 28px; height: 28px; transform: translate(720px, 900px); transition: transform .75s cubic-bezier(.45,.05,.25,1); filter: drop-shadow(0 4px 8px rgba(0,0,0,.6)); }
    .wig-tap { position: absolute; width: 44px; height: 44px; margin: -22px 0 0 -22px; border-radius: 50%; border: 3px solid #f2c94c; animation: wigtap .55s ease-out forwards; }
    @keyframes wigtap { from { transform: scale(.3); opacity: 1; } to { transform: scale(1.6); opacity: 0; } }
    .wig-ring { position: absolute; border: 3px solid #f2c94c; border-radius: 16px; box-shadow: 0 0 0 6px rgba(242,201,76,.18), 0 0 40px rgba(242,201,76,.35); opacity: 0; transition: opacity .35s ease; }
    .wig-ring.on { opacity: 1; }
  \`;
  const root = document.createElement("div"); root.id = "wig-ov";
  root.innerHTML = '<style>' + css + '</style><div id="wig-card"></div><div id="wig-cap"><div class="k"></div><div class="t"></div><div class="s"></div></div>'
    + '<svg id="wig-ptr" viewBox="0 0 24 24"><path d="M4 2l15 11-6.5 1.2L16 21l-3 1.4-3.4-7L4 19z" fill="#f2f2f0" stroke="#0e0f12" stroke-width="1.4" stroke-linejoin="round"/></svg>';
  const mount = () => document.body ? document.body.appendChild(root) : requestAnimationFrame(mount);
  mount();
  const $ = (s) => root.querySelector(s);
  window.__wig = {
    card(html) { const c = $("#wig-card"); if (html) { c.innerHTML = html; c.classList.add("on"); } else c.classList.remove("on"); },
    cap(k, t, s) { const c = $("#wig-cap"); if (!t) { c.classList.remove("on"); return; }
      const swap = () => { c.querySelector(".k").textContent = k || ""; c.querySelector(".t").innerHTML = t; c.querySelector(".s").innerHTML = s || ""; c.classList.add("on"); };
      if (c.classList.contains("on")) { c.classList.remove("on"); setTimeout(swap, 380); } else swap(); },
    ptr(x, y) { $("#wig-ptr").style.transform = "translate(" + x + "px," + y + "px)"; },
    tap(x, y) { const d = document.createElement("div"); d.className = "wig-tap"; d.style.left = x + "px"; d.style.top = y + "px"; root.appendChild(d); setTimeout(() => d.remove(), 700); },
    ring(r) { root.querySelectorAll(".wig-ring").forEach((e) => { e.classList.remove("on"); setTimeout(() => e.remove(), 400); });
      if (!r) return; const d = document.createElement("div"); d.className = "wig-ring";
      Object.assign(d.style, { left: r.x - 8 + "px", top: r.y - 8 + "px", width: r.width + 16 + "px", height: r.height + 16 + "px" });
      root.appendChild(d); requestAnimationFrame(() => requestAnimationFrame(() => d.classList.add("on"))); },
  };
})();`;

/** A Wallet Standard wallet that signs with a local devnet keypair, registered the way browser wallets register. */
function walletScript(wallet: Keypair) {
  return {
    fn: ({ address, publicKey }: { address: string; publicKey: number[] }) => {
      const account = { address, publicKey: Uint8Array.from(publicKey), chains: ["solana:devnet"], features: ["solana:signTransaction"] };
      let accounts: unknown[] = [];
      const listeners = new Set<(p: unknown) => void>();
      const change = (next: unknown[]) => { accounts = next; listeners.forEach((f) => f({ accounts })); };
      const w = {
        version: "1.0.0", name: "Devnet Wallet", chains: ["solana:devnet"],
        icon: "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciLz4=",
        get accounts() { return accounts; },
        features: {
          "standard:connect": { version: "1.0.0", connect: async () => { change([account]); return { accounts }; } },
          "standard:disconnect": { version: "1.0.0", disconnect: async () => change([]) },
          "standard:events": { version: "1.0.0", on: (_: string, f: (p: unknown) => void) => { listeners.add(f); return () => listeners.delete(f); } },
          "solana:signTransaction": {
            version: "1.0.0", supportedTransactionVersions: ["legacy", 0],
            signTransaction: async (...inputs: { transaction: Uint8Array }[]) => Promise.all(inputs.map(async (i) => ({
              signedTransaction: Uint8Array.from(await (window as unknown as { videoWalletSign(b: number[]): Promise<number[]> }).videoWalletSign([...i.transaction])),
            }))),
          },
        },
      };
      const register = (api: { register(w: unknown): void }) => api.register(w);
      window.dispatchEvent(new CustomEvent("wallet-standard:register-wallet", { detail: register }));
      window.addEventListener("wallet-standard:app-ready", (e) => register((e as CustomEvent).detail));
    },
    arg: { address: wallet.publicKey.toBase58(), publicKey: [...wallet.publicKey.toBytes()] },
  };
}

export type Film = Awaited<ReturnType<typeof film>>;

/** Opens the site at 1440x810, drawn at 1920x1080, with the overlay, and a devnet wallet when `walletFile` is given. */
export async function film(name: string, walletFile?: string) {
  const browser = await chromium.launch({ channel: "chrome" });
  const context = await browser.newContext({ viewport: { width: VW, height: VH }, deviceScaleFactor: SCALE });
  const page = await context.newPage();
  const problems: string[] = [];
  page.on("pageerror", (e) => problems.push(e.message));
  await page.addInitScript("window.__name = (f) => f");
  if (walletFile) {
    const wallet = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(walletFile, "utf8"))));
    await page.exposeFunction("videoWalletSign", (bytes: number[]) => {
      const tx = VersionedTransaction.deserialize(Uint8Array.from(bytes));
      tx.sign([wallet]);
      return [...tx.serialize()];
    });
    const { fn, arg } = walletScript(wallet);
    await page.addInitScript(fn, arg);
  }
  await page.addInitScript(OVERLAY);

  const dir = `/tmp/claude-1000/s/175009773189/scratchpad/frames-${name}`;
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const frames: { file: string; ts: number }[] = [];
  const cdp = await context.newCDPSession(page);
  let recording = false;
  cdp.on("Page.screencastFrame", (f) => {
    void cdp.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {});
    if (!recording) return;
    const file = `${dir}/${String(frames.length).padStart(6, "0")}.jpg`;
    writeFileSync(file, Buffer.from(f.data, "base64"));
    // Arrival time, on the same clock as the end of the take.
    frames.push({ file, ts: Date.now() / 1000 });
  });
  let started = 0;

  const ov = (fn: string, ...args: unknown[]) => page.evaluate(([f, a]) => (window as never as { __wig: Record<string, (...x: unknown[]) => void> }).__wig[f as string](...(a as unknown[])), [fn, args] as const);
  const center = async (l: Locator) => {
    await l.scrollIntoViewIfNeeded();
    const b = (await l.boundingBox())!;
    return { x: b.x + b.width / 2, y: b.y + b.height / 2, box: b };
  };

  return {
    page, problems,
    /** Starts capturing frames. */
    async roll() {
      await cdp.send("Page.startScreencast", { format: "jpeg", quality: 92, maxWidth: W, maxHeight: H, everyNthFrame: 1 });
      recording = true;
      started = Date.now();
      // A first frame even if nothing moves.
      await ov("ptr", VW / 2, VH + 90);
    },
    /** Seconds since `roll`. */
    clock: () => (Date.now() - started) / 1000,
    /** Holds until `t` seconds into the film. */
    async until(t: number) { const left = t * 1000 - (Date.now() - started); if (left > 0) await wait(left); },
    card: (html: string | null) => ov("card", html),
    caption: (kicker: string, title: string | null, sub = "") => ov("cap", kicker, title, sub),
    async point(l: Locator) { const c = await center(l); await ov("ptr", c.x - 4, c.y - 2); await wait(800); return c; },
    async tap(l: Locator) {
      const c = await center(l);
      await ov("ptr", c.x - 4, c.y - 2);
      await wait(800);
      await ov("tap", c.x, c.y);
      await l.click();
      await wait(250);
    },
    async ring(l: Locator | null) { if (!l) return ov("ring", null); const c = await center(l); await ov("ring", c.box); },
    pointerAway: () => ov("ptr", VW + 60, VH + 60),
    /** Stops, encodes `out` (H.264, yuv420p, 30 fps) and returns its length in seconds. */
    async cut(out: string) {
      await wait(300);
      recording = false;
      const end = Date.now() / 1000;
      await cdp.send("Page.stopScreencast").catch(() => {});
      await browser.close();
      if (!frames.length) throw new Error("no frames captured");
      const tail = Math.max(0.04, end - frames[frames.length - 1].ts);
      const lines = frames.flatMap((f, i) => [`file '${f.file}'`, `duration ${(i + 1 < frames.length ? frames[i + 1].ts - f.ts : tail).toFixed(4)}`]);
      lines.push(`file '${frames[frames.length - 1].file}'`);
      writeFileSync(`${dir}/list.txt`, lines.join("\n"));
      execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", `${dir}/list.txt`,
        "-vf", `fps=30,scale=${W}:${H}:flags=lanczos,format=yuv420p`, "-c:v", "libx264", "-preset", "slow", "-crf", "17",
        "-profile:v", "high", "-movflags", "+faststart", out]);
      return Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", out]).toString());
    },
  };
}

/** The title-card markup. */
export const X_HANDLE = "trywigdotfun";
const X_LOGO = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18.9 2H22l-6.8 7.8L23 22h-6.2l-4.8-6.3L6.4 22H3.3l7.3-8.3L1 2h6.3l4.4 5.8zm-1.1 18h1.7L6.3 3.9H4.5z"/></svg>';

export const titleCard = (o: { kicker?: string; title: string; sub?: string; url?: string; logo?: boolean; handle?: boolean }) =>
  `${o.logo ? `<img src="/brand/wig-logo.svg?v=2" alt="">` : ""}${o.kicker ? `<div class="k">${o.kicker}</div>` : ""}<div class="t">${o.title}</div>`
  + `${o.sub ? `<div class="s">${o.sub}</div>` : ""}${o.url ? `<div class="u">${o.url}</div>` : ""}`
  + `${o.handle ? `<div class="h">${X_LOGO}@${X_HANDLE}</div>` : ""}`;

/** A new launch on the first page of the feed that can be called right now, by its symbol. */
export async function callableLaunch(skip: string[] = []): Promise<{ mint: string; symbol: string }> {
  const listed = (await (await fetch(`${SITE}/api/keeper/tokens`)).json()) as { mint: string; listed: boolean; category: string; liquidity_usd: number | null }[];
  // Well clear of the $20,000 calling floor, so the token can't drop under it mid-take.
  const mints = listed.filter((t) => t.listed && t.category === "new" && (t.liquidity_usd ?? 0) >= 30_000).map((t) => t.mint);
  const details = (await (await fetch(`${SITE}/api/tokens?mints=${mints.slice(0, 100).join(",")}`)).json()) as
    { mint: string; symbol: string; liquid: boolean; createdAt: number | null }[];
  const now = Date.now() / 1000;
  // The feed's Newest order: youngest first, at least an hour old.
  const feed = details.filter((t) => t.liquid && t.createdAt && now - t.createdAt >= 3600 && now - t.createdAt <= 15 * 86400)
    .sort((a, b) => b.createdAt! - a.createdAt!);
  for (const t of feed.filter((x) => !skip.includes(x.mint)).slice(0, 12)) {
    const odds = await (await fetch(`${SITE}/api/keeper/odds?mint=${t.mint}`)).json() as { curves?: unknown; young?: boolean };
    if (odds.curves && !odds.young) return { mint: t.mint, symbol: t.symbol };
  }
  throw new Error("no callable new launch near the top of the feed");
}

/** Moves a React-controlled range input smoothly from one value to another. */
export const slide = (l: Locator, from: number, to: number, ms: number) => l.evaluate(async (el: HTMLInputElement, [a, b, d]) => {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  const max = +el.max, start = performance.now();
  await new Promise<void>((done) => {
    const step = (now: number) => {
      const k = Math.min(1, (now - start) / d);
      const eased = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
      set.call(el, String((a + (b - a) * eased) * max));
      el.dispatchEvent(new Event("input", { bubbles: true }));
      if (k < 1) requestAnimationFrame(step); else done();
    };
    requestAnimationFrame(step);
  });
}, [from, to, ms] as const);
