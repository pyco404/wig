# wig.fun: Where's It Going?

Call Up or Down on new meme tokens, established tokens and majors, over 15 minutes to 7 days. You pick how much of your stake is at risk; **the further it goes, the more you win**, and you never lose more than that. Losers pay winners, less a 1% fee on winnings. A boost pot funded by that fee and by $WIG creator fees buys $WIG and shares it with winners who hold $WIG, by how much they won. Sign in with X, Google, email or your own Solana wallet.

**Devnet and localnet only.** The program is unaudited, and the keeper refuses to start on mainnet.

| Folder | What it is |
|---|---|
| `program/` | Anchor program, its tests, and `client/`, the TypeScript client shared by the keeper and app |
| `keeper/` | Lists tokens, opens, locks, settles and cancels rounds, runs boost epochs, posts the $WIG price and each holder's 24h minimum. `distribute` swaps creator and round fees to $WIG |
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
KEEPER_API_URL=http://127.0.0.1:8788 NEXT_PUBLIC_CLUSTER=localnet NEXT_PUBLIC_RPC_URL=http://127.0.0.1:8899 pnpm dev
# optional: drives both sign-in paths in Chrome. ADMIN_KEY is printed by the keeper e2e above.
ADMIN_KEY=/tmp/wig-e2e-…/keys/admin.json pnpm e2e
```

Two layout checks need only the app on port 3000 and send no transactions. They also run against devnet:

```bash
npx tsx e2e/mobile.mts            # phones, tabs, launchpads, fee amounts, a failing RPC
SERIAL=1 npx tsx e2e/nav.mts      # navigation at every width
```

On localnet the app adds a 15s expiry, a burner wallet and, without a Privy App ID, a stand-in for email login that accepts any code. Fund the burner with `solana airdrop 10 <address> -u localhost`.

## Deploy to devnet

Keys live in `keys/`, which git ignores. **Back up `program-keypair.json` and `deployer-keypair.json`**: the first fixes the program's address, the second controls upgrades and is the admin.

1. Create any missing keys. A new program key also needs its address in `declare_id!` and `program/Anchor.toml`, then a rebuild.

   ```bash
   mkdir -p keys
   solana-keygen new --no-bip39-passphrase -o keys/deployer-keypair.json
   solana-keygen new --no-bip39-passphrase -o keys/keeper-keypair.json
   solana-keygen new --no-bip39-passphrase -o keys/distribution-keypair.json
   ```

2. Fund them at <https://faucet.solana.com>: about 4 SOL for the deployer and 1 SOL for the keeper. The keeper pays about 0.005 SOL of rent per round, so 0.015 SOL per token (0.02 for majors) for the rounds taking calls. Rent comes back when a round closes. It also pays transaction fees, about 0.005 SOL a day per new token, mostly for the 15m rounds.

3. Build and deploy.

   ```bash
   pnpm build:program
   solana program deploy program/target/deploy/wig.so \
     --program-id keys/program-keypair.json -k keys/deployer-keypair.json -u devnet
   ```

4. Create the on-chain config. Without `WIG_MINT` it also creates a test $WIG token and mints 1B to the admin. If the distribution key exists, `setup` also lets that wallet collect the 1% win fee. The mint can't be changed afterwards.

   ```bash
   cd keeper && cp .env.example .env
   ADMIN_KEYPAIR=../keys/deployer-keypair.json pnpm run setup
   ```

5. Start the keeper and keep it running, ideally under something that restarts it, such as systemd. If it misses a deadline, anyone can refund the round after 1 hour or the round's own duration, whichever is longer.

   ```bash
   pnpm start
   ```

   Boost starts counting $WIG after 24 hours of snapshots, so a new deployment pays no boost on its first day.

6. Start the distributor, on another machine if you like. Once per epoch it collects the round fees from the boost vault, swaps them and the wallet's own SOL to $WIG, and deposits that in the boost pot. On devnet it trades with test $WIG from `TEST_DEALER_KEYPAIR`.

   ```bash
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

### Volume per expiry

The keeper records what is staked in every round. `curl "http://127.0.0.1:8787/analytics?days=7"` returns rounds, calls, stake and at-risk SOL per expiry, also split by token category. Leave out `days` for all time. Rounds count from when they opened, including ones that ended in a refund.

### Upgrading an existing deployment

Stop the keeper, run step 3 again, then `setup`, which only adds what's missing and makes room for new settings, and start the keeper from the same version. Rounds from before the move caps are cancelled and refunded as soon as the keeper starts. A program larger than the last one needs about 1.5 SOL in the deployer wallet while uploading, most of it returned. An upgrade across the removed staking version must have no $WIG staked: this program can't release it.

## Environment variables

**Keeper** (`keeper/.env`)

| Name | Default | Meaning |
|---|---|---|
| `RPC_URL` | devnet | Cluster the program is on. Use a private RPC for anything serious. It should support listing token accounts by mint |
| `RPC_REQUESTS_PER_SECOND` | `4` | Fits the public devnet RPC. Raise it for a private one |
| `KEEPER_KEYPAIR` | required | Signs keeper transactions and pays round rent |
| `WIG_PRICE_MINT` | empty | Mainnet $WIG mint to price. Takes priority over the next one |
| `WIG_PRICE_SOL` | `0` | Fixed SOL price per $WIG, for testing |
| `MAINNET_RPC_URL`, `MAINNET_REQUESTS_PER_SECOND` | public mainnet, `4` | Read-only: launchpads, pools, bonding curves and Pyth |
| `NEW_TOKENS`, `ESTABLISHED_TOKENS` | `100`, `50` | How many of each always have rounds, by 24h volume. `.env.example` sets 10 and 10 to save devnet rent |
| `LISTING_SECONDS` | `3600` | How often that list is refreshed |
| `CALL_TRACKING_HOURS`, `MAX_TRACKED_TOKENS` | `48`, `500` | How long a called token keeps getting rounds, and the limit on all tracked tokens |
| `MIN_LIQUIDITY_USD`, `LIQUIDITY_SECONDS` | `8000`, `300` | Floor for any new round, and how often it's checked again. Majors are exempt |
| `MIN_AGE_MINUTES`, `MAX_AGE_DAYS` | `30`, `30` | Ages that count as new. Anything older can only be established |
| `ESTABLISHED_MIN_LIQUIDITY_USD`, `ESTABLISHED_MIN_VOLUME_USD` | `500000`, `250000` | What an established token needs. Volume is over 24 hours |
| `TWAP_WINDOW_SECONDS`, `SAMPLE_SECONDS` | `300`, `10` | Longest TWAP window and shortest sampling interval. Both scale with the expiry |
| `WATCH_SECONDS`, `FALLING_SECONDS` | `10`, `5` | How often a running round's token is checked between deadlines, and once it's down more than 50% |
| `MAX_SOURCE_DEVIATION` | `0.10` | Drop a sample if its two price sources differ by more than this |
| `HOLD_WINDOW_SECONDS`, `SNAPSHOT_SECONDS` | `86400`, `3600` | Window for the minimum $WIG balance, and how often balances are read |
| `MIN_HOLDING_SOL` | `0.05` | 24h minimum a wallet needs before the keeper pays about 0.0014 SOL rent for its holding account |
| `ROUND_RETENTION_DAYS` | `30` | How long fully claimed rounds stay on-chain |
| `CONCURRENT_TRANSACTIONS` | `8` | Transactions sent at the same time |
| `API_HOST`, `API_PORT` | `127.0.0.1`, `8787` | API for the app. It has no login, so keep it private |
| `DB_PATH` | `./keeper.db` | Token details, price samples, volume and $WIG snapshots. Losing it restarts everyone's 24 hours |
| `JUPITER_API_KEY` | empty | Raises rate limits |
| `DISTRIBUTION_KEYPAIR` | `../keys/distribution-keypair.json` | Wallet that receives creator fees and collects round fees. Read by the distributor and `setup` |
| `SWAP_MODE`, `TEST_DEALER_KEYPAIR` | `test`, deployer key | Distributor only. `jupiter` needs mainnet, so this build refuses it |
| `SWAP_CHUNKS`, `SWAP_LEAD_SECONDS` | `6`, `3600` | Distributor only: how many swaps, starting how long before the epoch ends |
| `DISTRIBUTION_KEEP_SOL`, `DISTRIBUTION_MIN_SOL` | `0.05`, `0.05` | Distributor only: SOL left for fees, and the least worth swapping |

`setup` also reads `ADMIN_KEYPAIR` and `WIG_MINT`.

**App** (`app/.env.local`): `NEXT_PUBLIC_CLUSTER` (`devnet` or `localnet`), `NEXT_PUBLIC_RPC_URL`, `NEXT_PUBLIC_PRIVY_APP_ID`, `KEEPER_API_URL` (default `http://127.0.0.1:8787`), `MIN_LIQUIDITY_USD` (default `8000`, keep it equal to the keeper's) and the optional `JUPITER_API_KEY`. Without the keeper's API the app still works, but shows no launchpads or majors. The `NEXT_PUBLIC_` values are fixed at build time.

## How it behaves

Rules the original spec left open:

- **Categories:** new tokens are up to 30 days old. Established ones are older, with at least $500K of liquidity and $250K of daily volume. Majors are SOL, wBTC, cbBTC and wETH. Stablecoins are left out.
- **Liquidity floor:** a token needs $8,000 in its deepest pool for any new round, counting both sides in USD. Rounds already open run to their end.
- **Payouts:** the move factor is `f = min(|ln(end / start)| / L, 1)`. Each loser pays at-risk × f, and the winners split that by their own at-risk. A flat price refunds everyone.
- **Caps:** `L` is the log of the Up move below. Up and Down are equal in logs, so +100% goes with −50%.

  | | 15m | 1h | 4h | 24h | 7d |
  |---|---|---|---|---|---|
  | New | +25% | +50% | +100% | | |
  | Established | | +20% | +40% | +100% | |
  | Majors | | +2% | +5% | +10% | +20% |

  `Config.max_move_bps` stores them as basis points of the Up move, and the admin can change them for future rounds. The program works out both logs in base 2 by repeated squaring, since the base cancels out.
- **Expiries:** a token gets only those in its row. The list is `CAPS` in the program and `EXPIRIES` in `program/client`; keep them the same. The keeper tells the program which kind a token is.
- **Calls stay open** for 25% of the round's duration, but at least 3 minutes and at most 60.
- **TWAP:** 15m rounds average the last 2 minutes, sampled every 10 seconds. The rest average 5 minutes, sampled every 20 seconds for 1h and every 30 from 4h up.
- **Launchpads:** go by the program and platform wallet that created the token, then Jupiter's label, then the address ending. Unknown ones show as Other.
- **Rolling rounds:** when a round locks, the keeper opens the next one in the same transaction. Several rounds per token and expiry can be live, but only one takes calls.
- **Boost weight:** `min(gross win, value of $WIG held) × multiplier`. The epoch's pot is split by weight; losers and refunds get none. $WIG held is the lowest balance over the last 24 hours, from snapshots taken about hourly at random moments. It counts once across a wallet's calls: each open call reserves up to its at-risk of what's free, and a claimed win swaps that for up to what it won, until its boost is claimed or expires. Losing and refunded calls are released by the keeper, or anyone, once the round ends. The reservation counts up to what the 24h low is worth when the boost is claimed, and nothing is locked.
- **Boost multiplier:** 1x, or 1.25x from 0.01% of all $WIG, 1.5x from 0.1% and 2x from 0.5%. The admin can change the tiers (`Config.boost_tiers`), but never above 2x.
- **What the pot is divided by:** at settle the program adds up what winners holding $WIG won, times their multipliers. Wins above the value of someone's $WIG are only known when they claim, so their share isn't given to others; it rolls over when the epoch expires. If no winner holds $WIG, the whole pot rolls over at once. `BoostEpoch.total_win` also records what all winners won.
- **Boost epoch:** a round counts in the epoch it settles in. Winners have 7 days to claim after funding. Boost is paid in $WIG to the wallet, worth up to 50% of the SOL that position won before the fee (`Config.max_boost_ratio_bps`) and up to 5 SOL per wallet per epoch (`Config.max_boost_per_epoch`), both at the $WIG price when claimed. Anything above either limit is freed at the claim and joins the next pot.
- **Win fee:** 1% of winnings, never of stakes or refunds. The admin can change it up to 3%; a round keeps the fee it opened with.
- **Fee swaps:** at most 1% slippage and 1% price impact each. A swap that fails twice leaves its SOL for the next epoch.
- **Late keeper:** once a lock or settle is late by 1 hour or the round's duration, whichever is longer, anyone can cancel the round and everyone gets a full refund.
- **Prices:** two sources must agree within 10%, or the sample is dropped. Tokens settle on Jupiter's price, or their bonding curve's if Jupiter has none, checked against their deepest DexScreener pool. Majors settle on Pyth's price, checked against Jupiter. A TWAP needs a third of its samples and no gap over half the window. Without one, the round ends in a refund, unless its token died.
- **Dead tokens:** while a round runs, the keeper also checks its token every 10 seconds, and every 5 once it is down more than 50%. If the end price is missing and the last two prices were both more than 90% below the start, the round settles at their average, so Down wins in full. The keeper first waits one more TWAP window, and refunds if the price has come back above that. While a pool drains its two sources often disagree; that counts as a collapse only if both are down more than 90%. If the price disappears without having fallen that far first, everyone is refunded.
- **App-created wallets:** Privy holds the key material and shows its own confirmation and export screens. The app never sees the key.
- **Rounding dust:** each claim sends what it rounded off to the boost vault as SOL. The distributor collects it with the round fees.

To replace the keeper's prices with an oracle, add a `PriceSource` variant and handle it in `program/programs/wig/src/oracle.rs`.

## Known limits

- **The keeper is trusted.** Whoever holds its key decides prices, and so who wins. It also decides how much $WIG counts for each wallet.
- **Snapshots have gaps.** $WIG sold and bought back between two snapshots still counts, and a sale takes up to about 90 minutes to lower what a wallet's $WIG counts for.
- **Boost can be farmed.** Someone calling both sides from two wallets loses at most the 1% win fee, and can earn boost worth up to 50% of the win, within the 5 SOL limit per wallet and epoch.
- **The accounts service isn't in use.** `keeper/src/accounts` (practice calls, notifications, referrals) is unfinished and untested.
- **Leaderboard history is limited.** It reads live accounts, so it misses positions whose owners closed them to recover rent.
