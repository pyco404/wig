// Creates $WIG on pump.fun at our own mint address, signing on this machine. Mainnet, and spends real SOL with --send.
//
// PumpPortal's local-transaction API builds the create transaction from public details only (creator address,
// mint address, name, symbol, metadata URI, first buy); the mint key and the creator key sign it here, and it is
// sent through MAINNET_RPC_URL. Their "Lightning" API is never used: it takes the mint's private key.
//
// Dry run (default): checks the keys and balances, builds the transaction and simulates it on mainnet. Needs no
// private key besides the mint's, which only proves the address matches. Nothing is sent.
//   CREATOR=<wig_deployer address> METADATA_URI=https://... pnpm wig:launch  (first buy: DEV_BUY_SOL, default 0.35)
// Send: the same, with CREATOR_KEYPAIR=<path to wig_deployer's key file> and --send.
//
// Metadata is hosted on trywig.fun: `pnpm wig:launch --metadata` writes app/public/token/metadata.json and wig.png from the
// details below; pushing publishes them. The launch checks the hosted file matches. Alternatively PINATA_JWT uploads
// both to IPFS during --send, or METADATA_URI points anywhere else.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, VersionedTransaction } from "@solana/web3.js";

const env = (name: string, fallback?: string) => {
  const v = process.env[name] ?? fallback;
  if (v === undefined || v === "") throw new Error(`Set ${name}.`);
  return v;
};
const loadKey = (path: string) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(path, "utf8"))));

const MINT_ADDRESS = "FAySk6a9X4EryohbX3ZMGhmMeWsBKnrzQnqGXTpgWig";
const TOKEN = {
  name: env("NAME", "WIG"),
  symbol: env("SYMBOL", "WIG"),
  description: env("DESCRIPTION", "Call where new Solana launches are going. $WIG holders get a boost on winning calls at trywig.fun."),
  website: "https://trywig.fun",
  twitter: "https://x.com/trywigdotfun",
  image: process.env.IMAGE ?? "../app/public/brand/wig-token-1000.png",
};
const send = process.argv.includes("--send");

/** Uploads one file to public IPFS through Pinata, returning its gateway URL. */
async function pin(jwt: string, name: string, body: Blob) {
  const form = new FormData();
  form.append("network", "public");
  form.append("file", body, name);
  const res = await fetch("https://uploads.pinata.cloud/v3/files", { method: "POST", headers: { Authorization: `Bearer ${jwt}` }, body: form });
  if (!res.ok) throw new Error(`Pinata upload of ${name} failed: ${res.status} ${await res.text()}`);
  return `https://ipfs.io/ipfs/${((await res.json()) as { data: { cid: string } }).data.cid}`;
}

const metadata = (image: string) => ({
  name: TOKEN.name, symbol: TOKEN.symbol, description: TOKEN.description, image,
  showName: true, createdOn: "https://pump.fun", twitter: TOKEN.twitter, website: TOKEN.website,
});

const HOSTED = "https://trywig.fun/token";
if (process.argv.includes("--metadata")) {
  mkdirSync("../app/public/token", { recursive: true });
  writeFileSync("../app/public/token/wig.png", readFileSync(TOKEN.image));
  writeFileSync("../app/public/token/metadata.json", JSON.stringify(metadata(`${HOSTED}/wig.png`), null, 2) + "\n");
  console.log(`Wrote app/public/token/metadata.json and wig.png. Push to publish them on trywig.fun.`);
  process.exit(0);
}

// The mint key must be ours and unused.
const mint = loadKey(process.env.MINT_KEYPAIR ?? "../keys/wig-mint.json");
if (mint.publicKey.toBase58() !== MINT_ADDRESS) throw new Error(`The mint key is for ${mint.publicKey.toBase58()}, not ${MINT_ADDRESS}.`);
const creator = send ? loadKey(env("CREATOR_KEYPAIR")) : null;
const creatorAddress = new PublicKey(creator?.publicKey.toBase58() ?? env("CREATOR"));
if (process.env.CREATOR && creator && process.env.CREATOR !== creator.publicKey.toBase58()) throw new Error("CREATOR doesn't match CREATOR_KEYPAIR.");
const devBuy = Number(env("DEV_BUY_SOL", "0.35"));
if (!(devBuy >= 0 && devBuy <= 10)) throw new Error("DEV_BUY_SOL must be between 0 and 10.");

const connection = new Connection(env("MAINNET_RPC_URL"), "confirmed");
if ((await connection.getGenesisHash()) !== "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d") throw new Error("MAINNET_RPC_URL isn't mainnet.");
if (await connection.getAccountInfo(mint.publicKey)) throw new Error(`${MINT_ADDRESS} already exists on mainnet: $WIG was created already, or the key leaked.`);
const balance = (await connection.getBalance(creatorAddress)) / LAMPORTS_PER_SOL;
console.log(`Token:    ${TOKEN.name} ($${TOKEN.symbol}) at ${MINT_ADDRESS}`);
console.log(`Creator:  ${creatorAddress.toBase58()}, ${balance} SOL`);
console.log(`First buy ${devBuy} SOL. Needs about ${(devBuy + 0.05).toFixed(2)} SOL with fees and rent.`);

const jwt = process.env.METADATA_URI ? undefined : process.env.PINATA_JWT;
let uri = process.env.METADATA_URI ?? (jwt ? undefined : `${HOSTED}/metadata.json`);
if (jwt) {
  if (!send) throw new Error("A dry run doesn't upload: set METADATA_URI, or add --send to upload and launch.");
  const image = await pin(jwt, "wig.png", new Blob([readFileSync(TOKEN.image)], { type: "image/png" }));
  uri = await pin(jwt, "metadata.json", new Blob([JSON.stringify(metadata(image))], { type: "application/json" }));
  console.log(`Image:    ${image}`);
}
console.log(`Metadata: ${uri}`);
if (!jwt) {
  // The token's name, ticker and picture come from this file forever after, so check it before launching.
  const res = await fetch(uri!, { cache: "no-store" });
  if (!res.ok) throw new Error(`${uri} answers ${res.status}.`);
  const meta = (await res.json()) as Record<string, string>;
  const want = metadata(meta.image) as Record<string, unknown>;
  const wrong = Object.keys(want).filter((k) => meta[k] !== want[k]);
  if (wrong.length) throw new Error(`${uri} differs from this script in: ${wrong.join(", ")}. Run --metadata and redeploy.`);
  const img = await fetch(meta.image, { cache: "no-store" });
  if (!img.ok || !img.headers.get("content-type")?.startsWith("image/")) throw new Error(`The image ${meta.image} doesn't load.`);
  console.log(`Image:    ${meta.image} (checked)`);
}

// Only public details go to PumpPortal.
const res = await fetch("https://pumpportal.fun/api/trade-local", {
  method: "POST", headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    publicKey: creatorAddress.toBase58(), action: "create",
    tokenMetadata: { name: TOKEN.name, symbol: TOKEN.symbol, uri },
    mint: MINT_ADDRESS, denominatedInSol: "true", amount: devBuy,
    slippage: Number(process.env.SLIPPAGE ?? 10), priorityFee: Number(process.env.PRIORITY_FEE ?? 0.0005), pool: "pump",
  }),
});
if (!res.ok) throw new Error(`PumpPortal: ${res.status} ${await res.text()}`);
const tx = VersionedTransaction.deserialize(new Uint8Array(await res.arrayBuffer()));

// The transaction must need exactly two signers, the creator and the mint, so nothing else is being authorised.
const keys = tx.message.staticAccountKeys;
const signers = keys.slice(0, tx.message.header.numRequiredSignatures).map((k) => k.toBase58());
const programs = [...new Set(tx.message.compiledInstructions.map((i) => keys[i.programIdIndex].toBase58()))];
console.log(`Signers:  ${signers.join(", ")}`);
console.log(`Programs: ${programs.join(", ")}`);
if (signers.length !== 2 || !signers.includes(creatorAddress.toBase58()) || !signers.includes(MINT_ADDRESS)) throw new Error("Unexpected signers: refusing.");

const sim = await connection.simulateTransaction(tx, { sigVerify: false, replaceRecentBlockhash: true });
console.log(`Simulation: ${sim.value.err ? `FAILED ${JSON.stringify(sim.value.err)}` : "ok"}, ${sim.value.unitsConsumed ?? "?"} compute units`);
for (const line of (sim.value.logs ?? []).filter((l) => /Error|failed|Instruction:|Program log: (?!Instruction)/.test(l)).slice(-12)) console.log(`  ${line}`);
if (!send) {
  console.log(sim.value.err ? "\nDry run failed: see the logs above." : "\nDry run passed. Nothing was sent.");
  process.exit(sim.value.err ? 1 : 0);
}
if (sim.value.err) throw new Error("The simulation failed, so nothing was sent.");

const rl = createInterface({ input: process.stdin, output: process.stdout });
const answer = await rl.question(`\nCreate $${TOKEN.symbol} on mainnet and spend ${devBuy} SOL on the first buy? Type "launch": `);
rl.close();
if (answer.trim() !== "launch") { console.log("Not sent."); process.exit(0); }
tx.sign([mint, creator!]);
const signature = await connection.sendTransaction(tx, { maxRetries: 5 });
console.log(`Sent: ${signature}`);
for (let i = 0; ; i++) {
  const { value } = await connection.getSignatureStatuses([signature], { searchTransactionHistory: true });
  const status = value[0];
  if (status?.err) throw new Error(`Failed on-chain: ${JSON.stringify(status.err)}`);
  if (status?.confirmationStatus === "confirmed" || status?.confirmationStatus === "finalized") break;
  if (i === 60) throw new Error(`Not confirmed after 2 minutes. Check https://solscan.io/tx/${signature} before trying again.`);
  await new Promise((r) => setTimeout(r, 2000));
}
console.log(`$${TOKEN.symbol} is live: https://pump.fun/coin/${MINT_ADDRESS}\nhttps://solscan.io/tx/${signature}`);
