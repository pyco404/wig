// Renders the end cards as 1920x1080 PNGs, to swap into finished videos without filming again.
// Run: npx tsx video/endcards.mts <outdir>
import { film, SITE, titleCard, wait } from "./lib.mjs";

const out = process.argv[2] ?? ".";
const f = await film("endcards");
await f.page.goto(SITE);
await f.page.getByRole("heading", { level: 1 }).waitFor({ timeout: 60_000 });
const cards = {
  intro: titleCard({ logo: true, kicker: "Mainnet countdown is live", title: "trywig.fun", sub: "Play free on devnet now", url: "devnet.trywig.fun", handle: true }),
  how: titleCard({ logo: true, kicker: "Play free on devnet now", title: "devnet.trywig.fun", sub: "Mainnet countdown is live", url: "trywig.fun", handle: true }),
};
for (const [name, html] of Object.entries(cards)) {
  await f.card(html);
  await f.pointerAway();
  await wait(1200);
  await f.page.screenshot({ path: `${out}/end-${name}.png` });
}
await f.page.context().browser()!.close();
