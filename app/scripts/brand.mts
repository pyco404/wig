// Renders apple-touch-icon.png and og-image.png from the brand files in public/brand, using Chrome: pnpm brand
import { readFileSync } from "node:fs";
import { chromium } from "playwright-core";

const dir = new URL("../public/brand/", import.meta.url).pathname;
const png = (name: string) => `data:image/png;base64,${readFileSync(`${dir}${name}`).toString("base64")}`;
const browser = await chromium.launch({ channel: "chrome" });

async function render(file: string, width: number, height: number, html: string) {
  const page = await browser.newPage({ viewport: { width, height } });
  await page.setContent(`<!doctype html><style>*{margin:0;box-sizing:border-box}body{background:#0E0F12}img{display:block}</style>${html}`, { waitUntil: "networkidle" });
  await page.evaluate(() => document.fonts.ready.then(() => {}));
  if (html.includes("Space Grotesk") && !(await page.evaluate(() => [...document.fonts].some((f) => f.family.includes("Space Grotesk") && f.status === "loaded")))) throw new Error("Space Grotesk didn't load");
  await page.screenshot({ path: `${dir}${file}` });
  await page.close();
}

// iOS shows transparent corners as black, so the round icon sits on the site's background.
await render("apple-touch-icon.png", 180, 180, `<img width="180" height="180" src="${png("wig-icon-512.png")}">`);
await render("og-image.png", 1200, 630, `
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@500;700&display=block">
  <style>
    body{width:1200px;height:630px;color:#F2F2F0;font-family:'Space Grotesk';display:flex;align-items:center;justify-content:center;gap:64px}
    h1{font-size:128px;font-weight:700;line-height:1;letter-spacing:-.02em} p{font-size:50px;font-weight:500;color:#9A9EA8;margin-top:24px}
  </style><img width="420" height="420" src="${png("wig-logo-1024.png")}"><div><h1>wig.fun</h1><p>Where's It Going?</p></div>`);
await browser.close();
