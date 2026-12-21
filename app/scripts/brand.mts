// Renders the PNGs in public/brand from the SVGs there, using Chrome. Run after changing a logo: pnpm brand
import { readFileSync } from "node:fs";
import { chromium } from "playwright-core";

const dir = new URL("../public/brand/", import.meta.url).pathname;
const svg = (name: string) => readFileSync(`${dir}${name}`, "utf8");
const browser = await chromium.launch({ channel: "chrome" });

async function render(file: string, width: number, height: number, html: string, transparent = true) {
  const page = await browser.newPage({ viewport: { width, height } });
  await page.setContent(`<!doctype html><style>*{margin:0;box-sizing:border-box}svg{display:block}</style>${html}`, { waitUntil: "networkidle" });
  await page.evaluate(() => document.fonts.ready.then(() => {}));
  if (html.includes("Space Grotesk") && !(await page.evaluate(() => document.fonts.check("700 100px 'Space Grotesk'")))) throw new Error("Space Grotesk didn't load");
  await page.screenshot({ path: `${dir}${file}`, omitBackground: transparent });
  await page.close();
}

const icon = svg("app-icon.svg");
const sized = (px: number) => `<style>svg{width:${px}px;height:${px}px}</style>`;
await render("favicon-32.png", 32, 32, sized(32) + icon);
// iOS rounds the corners itself and shows transparent ones as black, so this one is square.
await render("apple-touch-icon.png", 180, 180, `${sized(180)}<body style="background:#F2C94C">${icon}`, false);
await render("icon-512.png", 512, 512, sized(512) + icon);
await render("wig-token-1000.png", 1000, 1000, sized(1000) + icon);
await render("og-image.png", 1200, 630, `
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@500;700&display=block">
  <style>
    body{width:1200px;height:630px;background:#0E0F12;color:#F2F2F0;font-family:'Space Grotesk';display:flex;flex-direction:column;align-items:center;justify-content:center}
    svg{height:220px} h1{font-size:112px;font-weight:700;line-height:1;letter-spacing:-.02em;margin-top:36px} p{font-size:42px;font-weight:500;color:#9A9EA8;margin-top:24px}
  </style>${svg("logo-mark.svg")}<h1>wig.fun</h1><p>Where's It Going?</p>`, false);
await browser.close();
