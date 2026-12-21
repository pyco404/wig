// Renders the launchpad icons to public/launchpads, 48px for a 16px slot: npx tsx scripts/launchpads.mts <folder>
// The folder holds each platform's own logo, named by slug. Platforms without one get a neutral mark.
import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import { extname, join } from "node:path";
import { chromium } from "playwright-core";

const SLUGS = ["pumpfun", "pumpswap", "stonkfun", "launchlab", "letsbonk", "etchy", "meteora-dbc", "moonshot", "believe", "other"];
const TYPES: Record<string, string> = { ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon" };
const from = process.argv[2];
const out = new URL("../public/launchpads/", import.meta.url).pathname;
mkdirSync(out, { recursive: true });
const files = readdirSync(from);
const browser = await chromium.launch({ channel: "chrome" });
const page = await browser.newPage({ viewport: { width: 48, height: 48 } });
for (const slug of SLUGS) {
  const file = files.find((f) => f.slice(0, -extname(f).length) === slug);
  const inner = file
    ? `<img src="data:${TYPES[extname(file)]};base64,${readFileSync(join(from, file)).toString("base64")}">`
    : `<b>${slug === "other" ? "?" : slug[0].toUpperCase()}</b>`;
  // As an <img>, an SVG can't run scripts or load anything.
  await page.setContent(`<style>*{margin:0}body{background:transparent}div{width:48px;height:48px;border-radius:12px;overflow:hidden;display:grid;place-items:center;background:#23262D}
    img{width:48px;height:48px;object-fit:contain}b{font:700 28px sans-serif;color:#9A9EA8}</style><div>${inner}</div>`);
  if (file && !(await page.locator("img").evaluate(async (i: HTMLImageElement) => { await i.decode(); return i.naturalWidth > 0; }))) throw new Error(`${file} didn't load`);
  await page.locator("div").screenshot({ path: `${out}${slug}.png`, omitBackground: true });
}
await browser.close();
