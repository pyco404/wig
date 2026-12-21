# wig.fun: Where's It Going?

Call Up or Down on new meme tokens over 1h, 4h, 24h, 7d or 30d. You pick how much of your stake is at risk; losers lose only that, and all of it goes to the winners. A boost pot funded by $WIG creator fees buys $WIG and shares it with winners who hold $WIG. Sign in with X, Google, email or your own Solana wallet.

**Devnet and localnet only.** The program is unaudited, and the keeper refuses to start on mainnet.

| Folder | What it is |
|---|---|
| `program/` | Anchor program, its tests, and `client/`, the TypeScript client shared by the keeper and app |
| `keeper/` | Lists tokens, opens, locks, settles and cancels rounds, runs boost epochs, posts the $WIG price and each holder's 24h minimum. `distribute` swaps creator fees to $WIG |
| `app/` | Next.js frontend |

## Setup

Needs Rust, Solana CLI 4.x, Anchor 0.32.1, Node 24 and pnpm 12.

```bash
pnpm install
pnpm build:program    # builds the program and updates the shared client
```

The first build takes about 5 minutes.

## Tests

```bash
pnpm test:program     # program rules, on LiteSVM with a controlled clock (run build:program first)
pnpm test:keeper      # TWAP, listing and price filters, round decisions, 24h $WIG minimums, swap limits
pnpm test:e2e         # real validator + real keeper: rounds, a cancel, a fee swap, a boost epoch, 24h minimums
pnpm --filter @wig/keeper prices   # live: what would be listed now, and how well the price sources agree
```

`test:e2e` uses a build with the `short-rounds` feature (15s rounds, 45s epochs). It goes to `program/target/short` and must never be deployed.

To click through the app locally:

```bash
pnpm build:short && pnpm --filter @wig/keeper e2e --keep     # leave running
cd app
NEXT_PUBLIC_CLUSTER=localnet NEXT_PUBLIC_RPC_URL=http://127.0.0.1:8899 pnpm dev
# optional: drives both sign-in paths in Chrome. ADMIN_KEY is printed by the keeper e2e above.
ADMIN_KEY=/tmp/wig-e2e-…/keys/admin.json pnpm e2e
```

On localnet the app adds a 15s expiry, a burner wallet and, without a Privy App ID, a stand-in for email login that accepts any code. Fund the burner with `solana airdrop 10 <address> -u localhost`.

## Deploy to devnet

Keys live in `keys/`, which git ignores. **Back up `program-keypair.json` and `deployer-keypair.json`**: the first fixes the program's address, the second controls upgrades and is the admin.

1. Create any missing keys. A new program key also needs its address in `declare_id!` and `program/Anchor.toml`, then a rebuild.

   ```bash
   mkdir -p keys
   solana-keygen new --no-bip39-passphrase -o keys/deployer-keypair.json
   solana-keygen new --no-bip39-passphrase -o keys/keeper-keypair.json
   ```

2. Fund them at <https://faucet.solana.com>: about 4 SOL for the deployer and 1 SOL for the keeper.

3. Build and deploy.

   ```bash
   pnpm build:program
   solana program deploy program/target/deploy/wig.so \
     --program-id keys/program-keypair.json -k keys/deployer-keypair.json -u devnet
   ```

4. Create the on-chain config. Without `WIG_MINT` it also creates a test $WIG token and mints 1B to the admin. The mint can't be changed afterwards.

   ```bash
   cd keeper && cp .env.example .env
   ADMIN_KEYPAIR=../keys/deployer-keypair.json pnpm run setup
   ```

5. Start the keeper and keep it running, ideally under something that restarts it, such as systemd. If it misses a deadline, anyone can refund the round after 1 hour or the round's own duration, whichever is longer.

   ```bash
   pnpm start
   ```

   Boost starts counting $WIG after 24 hours of snapshots, so a new deployment has no boost capacity on its first day.

6. Start the distributor, on another machine if you like. It swaps the distribution wallet's SOL to $WIG once per epoch and deposits it in the boost pot. On devnet it trades with test $WIG from `TEST_DEALER_KEYPAIR`.

   ```bash
   solana-keygen new --no-bip39-passphrase -o ../keys/distribution-keypair.json
   pnpm distribute          # or: pnpm distribute --now
   ```

7. Start the app.

   ```bash
   cd ../app && cp .env.example .env.local
   pnpm build && pnpm start
   ```

### X, Google and email sign-in

Without a Privy App ID the app offers wallets only. To turn on the rest:

1. Create an app at <https://dashboard.privy.io>.
2. Enable email, Google and Twitter/X as login methods. Google and X may ask for your own OAuth credentials before production use.
3. Allow the site's origins, such as `http://localhost:3000`.
4. Put the App ID in `NEXT_PUBLIC_PRIVY_APP_ID` in `app/.env.local` and rebuild. The App ID is public. The App Secret isn't needed; never put it in this app.

### Upgrading an existing deployment

Run step 3 again, then `setup`, which only creates what's missing. A program larger than the last one needs about 1.5 SOL in the deployer wallet while uploading, most of it returned. An upgrade across the removed staking version must have no $WIG staked: this program can't release it.

## Environment variables

**Keeper** (`keeper/.env`)

| Name | Default | Meaning |
|---|---|---|
| `RPC_URL` | devnet | Cluster the program is on. Use a private RPC for anything serious. It should support listing token accounts by mint |
| `RPC_REQUESTS_PER_SECOND` | `4` | Fits the public devnet RPC. Raise it for a private one |
| `KEEPER_KEYPAIR` | required | Signs keeper transactions and pays round rent |
| `WIG_PRICE_MINT` | empty | Mainnet $WIG mint to price. Takes priority over the next one |
| `WIG_PRICE_SOL` | `0` | Fixed SOL price per $WIG, for testing |
| `MAX_TOKENS` | `10` | Tokens that get rounds, by 1h volume |
| `MIN_AGE_MINUTES`, `MAX_AGE_DAYS`, `MIN_LIQUIDITY_SOL` | `30`, `30`, `50` | Listing filter |
| `DURATIONS_SECONDS` | all five | Expiries to open |
| `TWAP_WINDOW_SECONDS`, `SAMPLE_SECONDS` | `300`, `10` | TWAP window and sampling interval |
| `MAX_SOURCE_DEVIATION` | `0.10` | Drop a sample if Jupiter differs from the token's deepest DEX pool by more than this |
| `HOLD_WINDOW_SECONDS`, `SNAPSHOT_SECONDS` | `86400`, `3600` | Window for the minimum $WIG balance, and how often balances are read |
| `MIN_HOLDING_SOL` | `0.05` | 24h minimum a wallet needs before the keeper pays about 0.0014 SOL rent for its holding account |
| `ROUND_RETENTION_DAYS` | `30` | How long fully claimed rounds stay on-chain |
| `DB_PATH` | `./keeper.db` | Price samples and $WIG snapshots. Losing it restarts everyone's 24 hours |
| `JUPITER_API_KEY` | empty | Raises rate limits |
| `DISTRIBUTION_KEYPAIR` | `../keys/distribution-keypair.json` | Distributor only: wallet that receives creator fees |
| `SWAP_MODE`, `TEST_DEALER_KEYPAIR` | `test`, deployer key | Distributor only. `jupiter` needs mainnet, so this build refuses it |
| `SWAP_CHUNKS`, `SWAP_LEAD_SECONDS` | `6`, `3600` | Distributor only: how many swaps, starting how long before the epoch ends |
| `DISTRIBUTION_KEEP_SOL`, `DISTRIBUTION_MIN_SOL` | `0.05`, `0.05` | Distributor only: SOL left for fees, and the least worth swapping |

`setup` also reads `ADMIN_KEYPAIR` and `WIG_MINT`.

**App** (`app/.env.local`): `NEXT_PUBLIC_CLUSTER` (`devnet` or `localnet`), `NEXT_PUBLIC_RPC_URL`, `NEXT_PUBLIC_PRIVY_APP_ID`, and the optional `JUPITER_API_KEY`. The `NEXT_PUBLIC_` values are fixed at build time.

## How it behaves

Rules the original spec left open:

- **Rolling rounds:** when a round locks, the keeper opens the next one in the same transaction. Several rounds per token and expiry can be live, but only one takes calls.
- **Boost capacity:** the lowest $WIG balance a wallet had over the last 24 hours, from snapshots taken about hourly at random moments. Nothing is locked. Open calls share the capacity until their rounds end, and it is checked again when boost is claimed.
- **Boost epoch:** a round counts in the epoch it settles in. Winners have 7 days to claim after funding; the losers' share rolls over immediately. Boost is paid in $WIG to the wallet, up to 5 SOL worth per wallet per epoch (`Config.max_boost_per_epoch`).
- **Fee swaps:** at most 1% slippage and 1% price impact each. A swap that fails twice leaves its SOL for the next epoch.
- **Late keeper:** once a lock or settle is late by 1 hour or the round's duration, whichever is longer, anyone can cancel the round and everyone gets a full refund.
- **Prices:** Jupiter's price settles rounds, for tokens on any DEX. DexScreener's deepest pool only vetoes a sample that differs by over 10%. A TWAP needs a third of its samples and no gap over half the window. Without one, the round isn't settled and ends in a refund.
- **App-created wallets:** Privy holds the key material and shows its own confirmation and export screens. The app never sees the key.
- **Rounding dust:** moves to the boost vault as SOL when the last winner claims. The admin can sweep it to the distribution wallet with `sweep_boost_sol`.

To replace the keeper's prices with an oracle, add a `PriceSource` variant and handle it in `program/programs/wig/src/oracle.rs`.

## Known limits

- **The keeper is trusted.** Whoever holds its key decides prices, and so who wins. It also decides how much $WIG counts for each wallet.
- **Snapshots have gaps.** $WIG sold and bought back between two snapshots still counts, and a sale takes up to about 90 minutes to lower a wallet's capacity.
- **Boost can be farmed.** Someone calling both sides from two wallets risks little, since there are no fees, and still earns the winner's boost.
- **Leaderboard history is limited.** It reads live accounts, so it misses positions whose owners closed them to recover rent.
