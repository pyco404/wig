// Checks the three nav layouts. Needs only the app on :3000, on any cluster with a keeper.
// Set SERIAL=1 on a rate-limited RPC such as public devnet, and ONLY=phone, tablet or desktop to run part of it.
import { mkdirSync } from "node:fs";
import assert from "node:assert/strict";
import { chromium, type Page } from "playwright-core";

const out = process.env.SHOTS ?? "./e2e/shots";
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ channel: "chrome" });
const LABELS = ["Call", "My calls", "Leaderboard", "Vault", "Wallet"];
const PATHS = ["/", "/calls", "/leaderboard", "/vault", "/wallet"];
const box = async (page: Page, selector: string) => (await page.locator(selector).boundingBox())!;
const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);

async function open(width: number, height: number, touch = false) {
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: touch, isMobile: touch });
  const page = await context.newPage();
  page.on("pageerror", (e) => { throw new Error(`page error at ${width}px: ${e.message}`); });
  await page.goto("http://localhost:3000");
  await page.getByRole("heading", { level: 1, name: /where's it going/i }).waitFor({ timeout: 30_000 });
  return page;
}
/** Each link goes to its page and is the only one marked current. */
async function walk(page: Page) {
  const nav = page.getByRole("navigation", { name: "Main" });
  assert.deepEqual(await nav.getByRole("link").evaluateAll((a) => a.map((x) => x.getAttribute("aria-label"))), LABELS);
  for (const [i, label] of LABELS.entries()) {
    await nav.getByRole("link", { name: label, exact: true }).click();
    await page.waitForURL((u) => u.pathname === PATHS[i]);
    await page.waitForFunction((l) => [...document.querySelectorAll('nav [aria-current="page"]')]
      .filter((e) => (e as HTMLElement).offsetParent).map((e) => e.getAttribute("aria-label")).join() === l, label);
    assert((await overflow(page)) <= 0, `${label} overflows sideways`);
  }
}

async function phone(width: number) {
  const page = await open(width, 844, true);
  assert.equal(await page.getByRole("complementary").count(), 0);
  const logo = await box(page, "header img");
  assert.deepEqual([logo.width, logo.height], [36, 36]);
  const header = await box(page, "header.md\\:hidden");
  assert.deepEqual([header.y, header.height, logo.y + logo.height / 2], [0, 56, 27.5]);
  assert.equal((await page.locator("header.md\\:hidden a").innerText()).trim(), "");
  const signIn = await page.locator("header").getByRole("button", { name: "Sign in" }).boundingBox();
  assert.deepEqual([width - signIn!.x - signIn!.width, signIn!.height], [16, 36]);
  const pill = await box(page, ".mobile-bar nav");
  const search = await box(page, ".mobile-bar > button");
  assert.deepEqual([pill.x, pill.height, 844 - pill.y - pill.height, width - search.x - search.width, search.width, search.height], [16, 64, 12, 16, 64, 64]);
  for (const b of await page.locator(".mobile-bar nav a").evaluateAll((a) => a.map((x) => { const r = x.getBoundingClientRect(); return [r.width, r.height]; })))
    assert(b[0] >= 48 && b[1] >= 48, `tap target ${b}`);
  await page.screenshot({ path: `${out}/nav-${width}.png` });
  await walk(page);
  // Nothing stays behind the bar at the end of a page.
  // The page grows as its data loads: scroll until its height settles.
  for (let last = -1, i = 0; i < 20; i++) {
    const height = await page.evaluate(() => { scrollTo(0, document.body.scrollHeight); return document.body.scrollHeight; });
    if (height === last) break;
    last = height;
    await page.waitForTimeout(500);
  }
  const end = await page.evaluate(() => Math.max(...[...document.querySelectorAll("main *")].map((e) => e.getBoundingClientRect().bottom)));
  assert(end <= (await box(page, ".mobile-bar")).y, "content ends behind the bar");
  await page.screenshot({ path: `${out}/nav-${width}-wallet.png` });

  // Search covers the screen and hides the bar.
  await page.getByRole("button", { name: "Search tokens" }).click();
  const dialog = page.getByRole("dialog", { name: "Search tokens" });
  assert.deepEqual(await dialog.boundingBox(), { x: 0, y: 0, width, height: 844 });
  assert(!(await page.locator(".mobile-bar").isVisible()));
  assert(await dialog.getByRole("searchbox").evaluate((e) => e === document.activeElement), "search is focused");
  await dialog.getByRole("listitem").first().waitFor({ timeout: 30_000 });
  await page.screenshot({ path: `${out}/nav-${width}-search.png` });
  await dialog.getByRole("searchbox").fill("So11111111111111111111111111111111111111112");
  await page.waitForURL((u) => u.pathname === "/");
  await page.getByRole("heading", { level: 1, name: /SOL where's it going/ }).waitFor({ timeout: 20_000 });
  assert.equal(await dialog.count(), 0);

  // A keyboard shrinks the visible area while a field has focus.
  const field = page.getByRole("searchbox").first();
  await field.focus();
  assert(await page.locator(".mobile-bar").isVisible());
  await page.setViewportSize({ width, height: 500 });
  await page.locator(".mobile-bar").waitFor({ state: "hidden" });
  await page.setViewportSize({ width, height: 844 });
  await page.locator(".mobile-bar").waitFor();
  await page.close();
}

async function tablet(width: number, height: number) {
  const page = await open(width, height);
  const rail = await box(page, "aside");
  assert.deepEqual([rail.x, rail.y, rail.width, rail.height], [0, 0, 72, height]);
  assert(!(await page.locator(".mobile-bar").isVisible()));
  assert.equal((await box(page, "aside img")).width, 40);
  assert.equal((await page.locator("aside a").first().innerText()).trim(), "");
  await page.getByRole("banner").getByRole("button", { name: "Sign in" }).waitFor();
  assert((await box(page, "main")).x >= 72, "content is beside the rail");
  const clipped = await page.locator("aside a, aside button").evaluateAll((els) => {
    const seen = els.map((e) => e.getBoundingClientRect()).filter((r) => r.width);
    return seen.some((r, i) => r.bottom > innerHeight || (i > 0 && r.top < seen[i - 1].bottom - 1));
  });
  assert(!clipped, "rail items overlap or run off the screen");
  await walk(page);
  if (height > 520) {
    // The boost pot only shows on the rail once there's something in it.
    const pot = page.getByRole("link", { name: /^Boost pot/ });
    if (await pot.count()) await pot.hover();
    await page.screenshot({ path: `${out}/nav-${width}.png` });
    // Keyboard: a visible focus ring.
    await page.locator("aside a").first().focus();
    await page.keyboard.press("Tab");
    assert.notEqual(await page.evaluate(() => getComputedStyle(document.activeElement!).outlineStyle), "none");
  }
  await page.close();
}

/** The boost pot, or while it's empty a small note: the sidebar's text below the links. */
const BOTTOM = /^(Boost pot [\d,.]+ SOL|Boost starts at \$WIG launch) Sign in Collapse$/;

/** 1280 to 1535px: the icon rail with no header, until the user opens the sidebar, which is remembered. */
async function rail(width: number) {
  const page = await open(width, 900);
  const toggle = page.locator("aside").getByRole("button", { name: /sidebar$/ });
  assert.equal((await box(page, "aside")).width, 72);
  assert.equal(await page.getByRole("banner").count(), 0);
  assert.equal(await toggle.getAttribute("aria-label"), "Expand sidebar");
  assert((await box(page, "main")).x >= 72, "content is beside the rail");
  await page.screenshot({ path: `${out}/nav-${width}.png` });
  await walk(page);
  await toggle.click();
  assert.equal((await box(page, "aside")).width, 240);
  await page.reload();
  assert.equal((await box(page, "aside")).width, 240, "the open sidebar is remembered");
  // The label follows once the page has loaded; the width is right from the first paint.
  await page.locator("aside").getByRole("button", { name: "Collapse sidebar" }).waitFor();
  assert((await box(page, "main")).x >= 240, "content is beside the sidebar");
  await toggle.click();
  assert.equal((await box(page, "aside")).width, 72);
  await page.close();
}

async function desktop(width: number) {
  const page = await open(width, 900);
  assert.equal((await box(page, "aside")).width, 240);
  assert.equal(await page.getByRole("banner").count(), 0);
  assert((await box(page, "main")).x >= 240, "content is beside the sidebar");
  await page.locator("aside").getByText(/^(Boost pot .* SOL|Boost starts at \$WIG launch)$/).waitFor({ timeout: 40_000 });
  const text = await page.locator("aside").evaluate((e) => (e as HTMLElement).innerText.split(/\n+/).filter(Boolean));
  assert.equal((await box(page, "aside img")).height, 44);
  assert.deepEqual(text.slice(0, LABELS.length + 1), ["Search", ...LABELS]);
  assert.match(text.slice(LABELS.length + 1).join(" "), BOTTOM);
  // Folded into the rail and back; the choice outlasts a reload.
  const toggle = page.locator("aside").getByRole("button", { name: /sidebar$/ });
  await toggle.click();
  assert.equal((await box(page, "aside")).width, 72);
  await page.reload();
  assert.equal((await box(page, "aside")).width, 72, "the folded rail is remembered");
  await toggle.click();
  assert.equal((await box(page, "aside")).width, 240);
  await page.screenshot({ path: `${out}/nav-${width}.png` });
  await walk(page);
  await page.getByRole("button", { name: "Search tokens" }).click();
  await page.getByRole("dialog", { name: "Search tokens" }).getByRole("listitem").first().waitFor({ timeout: 30_000 });
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.querySelector("dialog"));
  await page.close();
}

try {
  const checks = [() => phone(390), () => phone(320), () => tablet(768, 1024), () => tablet(1279, 800), () => tablet(844, 390), () => rail(1280), () => rail(1440), () => desktop(1600)]
    .filter((check) => String(check).includes(process.env.ONLY ?? ""));
  if (process.env.SERIAL) for (const check of checks) await check();
  else await Promise.all(checks.map((check) => check()));
  console.log("NAV E2E PASSED");
} finally {
  await browser.close();
}
