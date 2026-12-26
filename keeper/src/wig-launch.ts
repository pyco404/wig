// Creates $WIG on pump.fun at our own mint address, signing on this machine. Mainnet, and spends real SOL with --send.
//
// PumpPortal's local-transaction API builds the create transaction from public details only (creator address,
// mint address, name, symbol, metadata URI, first buy); the mint key and the creator key sign it here, and it is
// sent through MAINNET_RPC_URL. Their "Lightning" API is never used: it takes the mint's private key.
//
// Dry run (default): checks the keys and balances, builds the transaction and simulates it on mainnet. Needs no
// private key besides the mint's, which only proves the address matches. Nothing is sent.
//   CREATOR=<wig_deployer address> METADATA_URI=https://... pnpm wig:launch  (first buy: DEV_BUY_SOL, default 0.3)
// Send: add --send. It signs with keys/wig-deployer.json, or CREATOR_KEYPAIR=<key file>, or else asks for
// wig_deployer's private key at a hidden prompt (a wallet app's export works).
//
// Metadata is hosted on trywig.fun: `pnpm wig:launch --metadata` writes app/public/token/metadata.json and wig.png from the
// details below; pushing publishes them. The launch checks the hosted file matches. Alternatively PINATA_JWT uploads
// both to IPFS during --send, or METADATA_URI points anywhere else.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, VersionedTransaction } from "@solana/web3.js";

const env = (name: string, fallback?: string) => {
  const v = process.env[name] ?? fallback;
  if (v === undefined || v === "") throw new Error(`Set ${name}.`);
  return v;
};
const loadKey = (path: string) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(path, "utf8"))));

const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const fromBase58 = (text: string) => {
  let n = 0n;
  for (const ch of text) {
    const v = B58.indexOf(ch);
    if (v < 0) throw new Error("That isn't a private key: it has characters a Solana key never has.");
    n = n * 58n + BigInt(v);
  }
  const bytes: number[] = [];
  for (; n > 0n; n >>= 8n) bytes.unshift(Number(n & 255n));
  for (const ch of text) { if (ch !== "1") break; bytes.unshift(0); }
  return Uint8Array.from(bytes);
};

/** Reads a private key typed or pasted at a hidden prompt: a wallet app's export, or a key file's [..] list. Kept in memory only. */
const promptKey = (question: string) => new Promise<Keypair>((resolve, reject) => {
  const stdin = process.stdin;
  if (!stdin.isTTY) return reject(new Error("Run this in a terminal to type the key, or set CREATOR_KEYPAIR to a key file."));
  stdin.setRawMode(true); stdin.resume(); stdin.setEncoding("utf8");
  process.stdout.write(question);
  let typed = "";
  const done = () => { stdin.setRawMode(false); stdin.pause(); stdin.off("data", onData); process.stdout.write("\n"); };
  const onData = (chunk: string) => {
    for (const c of chunk) {
      if (c === "\u0003") { done(); process.exit(130); }
      if (c === "\r" || c === "\n") {
        done();
        const t = typed.trim();
        typed = "";
        try { resolve(Keypair.fromSecretKey(t.startsWith("[") ? Uint8Array.from(JSON.parse(t)) : fromBase58(t))); }
        catch (e) { reject(new Error(`That key didn't load: ${(e as Error).message}`)); }
        return;
      }
      if (c === "\u007f" || c === "\b") typed = typed.slice(0, -1);
      else typed += c;
    }
  };
  stdin.on("data", onData);
});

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
const WIG_DEPLOYER = "Fu6tMic1ZJ5edfpwLcQNsYdu5B8ua4rgGfjRVyogCYG1";
const creator = !send ? null
  : process.env.CREATOR_KEYPAIR ? loadKey(process.env.CREATOR_KEYPAIR)
  : existsSync("../keys/wig-deployer.json") ? loadKey("../keys/wig-deployer.json")
  : await promptKey("Paste wig_deployer's private key (hidden, kept in memory only), then press Enter: ");
if (creator && creator.publicKey.toBase58() !== WIG_DEPLOYER && process.env.CREATOR !== creator.publicKey.toBase58())
  throw new Error(`That key is for ${creator.publicKey.toBase58()}, not wig_deployer ${WIG_DEPLOYER}. Nothing was sent.`);
const creatorAddress = new PublicKey(creator?.publicKey.toBase58() ?? env("CREATOR"));
if (process.env.CREATOR && creator && process.env.CREATOR !== creator.publicKey.toBase58()) throw new Error("CREATOR doesn't match CREATOR_KEYPAIR.");
const devBuy = Number(env("DEV_BUY_SOL", "0.3"));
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
// Building the transaction sends nothing, so a slow connection to PumpPortal is simply retried.
const build = async () => {
  for (let i = 1; ; i++) {
    try {
      return await fetch("https://pumpportal.fun/api/trade-local", { method: "POST", headers: { "Content-Type": "application/json" }, body, signal: AbortSignal.timeout(30_000) });
    } catch (e) {
      if (i === 8) throw e;
      console.log(`PumpPortal didn't answer (${(e as Error).message}), trying again (${i}/7)…`);
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
};
const body = JSON.stringify({
  publicKey: creatorAddress.toBase58(), action: "create",
  tokenMetadata: { name: TOKEN.name, symbol: TOKEN.symbol, uri },
  mint: MINT_ADDRESS, denominatedInSol: "true", amount: devBuy,
  slippage: Number(process.env.SLIPPAGE ?? 10), priorityFee: Number(process.env.PRIORITY_FEE ?? 0.0005), pool: "pump",
});
const res = await build();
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
// PumpPortal's blockhash is minutes old by now: stamp a fresh one from our own RPC, then sign.
const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash("confirmed");
tx.message.recentBlockhash = blockhash;
tx.sign([mint, creator!]);
const raw = tx.serialize();
const signature = await connection.sendRawTransaction(raw, { maxRetries: 0, preflightCommitment: "confirmed" });
console.log(`Sent: ${signature}\nhttps://solscan.io/tx/${signature}`);
// Resend the same signed bytes until it lands or its blockhash expires; it can only ever land once.
for (;;) {
  const { value } = await connection.getSignatureStatuses([signature], { searchTransactionHistory: true });
  const status = value[0];
  if (status?.err) throw new Error(`Failed on-chain: ${JSON.stringify(status.err)}. The fees for the attempt were spent; nothing else was.`);
  if (status?.confirmationStatus === "confirmed" || status?.confirmationStatus === "finalized") break;
  if ((await connection.getBlockHeight("confirmed")) > lastValidBlockHeight) {
    throw new Error("Expired without landing, so nothing was spent. It's safe to run the same command again.");
  }
  await connection.sendRawTransaction(raw, { skipPreflight: true, maxRetries: 0 }).catch(() => {});
  await new Promise((r) => setTimeout(r, 2000));
}
console.log(`$${TOKEN.symbol} is live: https://pump.fun/coin/${MINT_ADDRESS}\nhttps://solscan.io/tx/${signature}`);
