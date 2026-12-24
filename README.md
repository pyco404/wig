# wig.fun: Where's It Going?

Call where new Solana launches are going. The homepage is a live feed of tokens 1 hour to 15 days old that pass the filters, newest or hottest (most traded in the last hour) first, with launchpad chips on top; established tokens and majors are in the More tab and can be called too. Pick Up or Down, a target price and a deadline from 1 to 24 hours. The app shows the chance and the multiplier before you call. If the price reaches your target before the deadline you win your at-risk times the multiplier; if not, you keep the rest of your stake. Every call is made against a vault, not against other players, at fixed odds measured from how often similar calls hit in the past. A boost pot of $WIG, funded by the admin, is shared with winners who hold $WIG. Sign in with X, Google, email or your own Solana wallet.

**Devnet and localnet only.** The program is unaudited, and the keeper refuses to start on mainnet.

| Folder | What it is |
|---|---|
| `program/` | Anchor program, its tests, and `client/`, the TypeScript client shared by the keeper and app |
| `keeper/` | Lists tokens, prices and signs quotes, settles calls, runs boost epochs, posts the $WIG price and each holder's 24h minimum. Logs every quote, outcome and treasury move. `treasury` funds and withdraws by hand; `backtest/` builds the odds |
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
pnpm test:keeper      # odds table, quotes, settling, screening, price history, listing, 24h $WIG minimums, swap limits
pnpm test:e2e         # real validator + real keeper: hit, miss, void, a rug both ways, API quotes, vault stats, boost
pnpm --filter @wig/keeper prices   # live: what would be listed now, and how well the price sources agree
```

`build:devnet` builds the program with the `devnet` feature into `program/target/devnet`: the only difference is that one call may be allowed to pay up to 10% of the vault. Devnet runs this build, with `MAX_PAYOUT_PCT=10` and `MAX_TOKEN_DAILY_PCT=10`.

`test:e2e` uses a build with the `short-rounds` feature (an extra 20s deadline, 45s epochs). It goes to `program/target/short` and must never be deployed.

To click through the app locally:

```bash
pnpm build:short && pnpm --filter @wig/keeper e2e --keep     # leave running
cd app
KEEPER_API_URL=http://127.0.0.1:8788 NEXT_PUBLIC_CLUSTER=localnet NEXT_PUBLIC_RPC_URL=http://127.0.0.1:8899 pnpm dev
# optional: places a call through the UI and checks every page. ADMIN_KEY is printed by the keeper e2e above.
ADMIN_KEY=/tmp/wig-e2e-…/keys/admin.json pnpm e2e
```

The localnet keeper uses scripted prices, so its entry prices don't match the real chart.

Two layout checks need only the app on port 3000 and a keeper with real tokens, and send no transactions. Run them against devnet:

```bash
npx tsx e2e/mobile.mts            # phones, the bet slip sheet, tabs, launchpads, deadlines
SERIAL=1 npx tsx e2e/nav.mts      # navigation at every width
```

`e2e/devnet-wallet.mts` places a real 1h call on devnet with a Wallet Standard test wallet, and checks it again once settled.

On localnet the app adds a burner wallet and, without a Privy App ID, a stand-in for email login that accepts any code. Fund the burner with `solana airdrop 10 <address> -u localhost`.

## Deploy to devnet

Keys live in `keys/`, which git ignores. **Back up `program-keypair.json` and `deployer-keypair.json`**: the first fixes the program's address, the second controls upgrades and is the admin.

1. Create any missing keys. A new program key also needs its address in `declare_id!` and `program/Anchor.toml`, then a rebuild.

   ```bash
   mkdir -p keys
   solana-keygen new --no-bip39-passphrase -o keys/deployer-keypair.json
   solana-keygen new --no-bip39-passphrase -o keys/keeper-keypair.json
   ```

2. Fund them at <https://faucet.solana.com>: about 5 SOL for the deployer while uploading, plus the vault (100 SOL by default), and 1 SOL for the keeper. The keeper pays transaction fees and about 0.002 SOL of rent for each token's exposure account; call rent is paid by callers and goes back to them when the call closes.

3. Build and deploy.

   ```bash
   pnpm build:program && pnpm build:devnet
   solana program deploy program/target/devnet/wig.so \
     --program-id keys/program-keypair.json -k keys/deployer-keypair.json -u devnet
   ```

4. Create the on-chain config and the vault, and fund it. Without `WIG_MINT` it also creates a test $WIG token and mints 1B to the admin; the mint can't be changed afterwards. `setup` tops the vault's free capital up to `VAULT_SOL` (default 100) from the admin wallet, keeping 0.5 SOL there, and closes any accounts left from the round-based version.

   ```bash
   cd keeper && cp .env.example .env
   ADMIN_KEYPAIR=../keys/deployer-keypair.json VAULT_SOL=100 pnpm run setup
   ```

5. Seed the odds table. The keeper does this itself on its first start, from `keeper/backtest/outcomes.csv.gz`: the outcomes measured on the 30-day download. With the download itself in `keeper/backtest/cache.db` (made by `backtest/fetch.ts`), `pnpm seed-odds` measures them again and rewrites that file. After that the keeper rebuilds the table weekly from its own price samples, and the seeded outcomes age out after 30 days.

   ```bash
   pnpm seed-odds
   ```

6. Start the keeper and keep it running, ideally under something that restarts it, such as systemd. If it misses a call, anyone can refund the caller in full one day after the deadline.

   ```bash
   pnpm start
   ```

   Boost starts counting $WIG after 24 hours of snapshots, so a new deployment pays no boost on its first day.

7. Start the app.

   ```bash
   cd ../app && cp .env.example .env.local
   pnpm build && pnpm start
   ```

### Hosting for testers

The keeper runs as one always-on container (`keeper/Dockerfile`, configured for Railway by `railway.json`), the app on Vercel.

**Keeper on Railway**
1. New project → Deploy from GitHub repo → this repository. `railway.json` builds `keeper/Dockerfile` from the repository root and keeps one replica: two keepers would settle the same calls.
2. Add a volume mounted at `/data`, for the keeper's database. A fresh database seeds its odds table from `keeper/backtest/outcomes.csv.gz`.
3. Variables: `KEEPER_KEYPAIR` (the JSON array from `keys/keeper-keypair.json`), `KEEPER_API_TOKEN` (a long random string, e.g. `openssl rand -hex 32`), `RPC_URL`, `MAINNET_RPC_URL`, `WIG_PRICE_SOL` and `NEW_TOKENS`/`ESTABLISHED_TOKENS` as in `keeper/.env.example`. `DB_PATH=/data/keeper.db` and `API_HOST=0.0.0.0` are set by the Dockerfile, and the port comes from Railway's `PORT`.
4. Generate a public domain under Networking. `/health` answers without the token.
5. Stop any other keeper using the same key.

**App on Vercel**
1. Import the repository with Root Directory `app` (framework Next.js), keeping "Include files outside the root directory" on: the app builds `program/client`.
2. Variables: `NEXT_PUBLIC_CLUSTER=devnet`, `NEXT_PUBLIC_RPC_URL`, `KEEPER_API_URL` (the Railway domain, `https://…`), `KEEPER_API_TOKEN` (the same as the keeper's), `NEXT_PUBLIC_PRIVY_APP_ID`, and `ENABLE_EXPERIMENTAL_COREPACK=1` so Vercel uses the pnpm version in `package.json`.
3. Add the domain, then a CNAME record for it pointing at `cname.vercel-dns.com`. Add the domain to Privy's allowed origins.

Vercel's location headers drive the geo-block. The public RPCs rate-limit shared hosts; a free devnet and mainnet RPC key (Helius, for example) for `RPC_URL`, `MAINNET_RPC_URL` and `NEXT_PUBLIC_RPC_URL` keeps the game responsive with several testers.

### X, Google and email sign-in

Without a Privy App ID the app offers wallets only. To turn on the rest:

1. Create an app at <https://dashboard.privy.io>.
2. Enable email, Google and Twitter/X as login methods. Google and X may ask for your own OAuth credentials before production use.
3. Allow the site's origins, such as `http://localhost:3000`.
4. Put the App ID in `NEXT_PUBLIC_PRIVY_APP_ID` in `app/.env.local` and rebuild. The App ID is public. The App Secret isn't needed; never put it in this app.

### Quotes, outcomes and calibration

The keeper logs every quote it signs and every call's result in `DB_PATH`, for the next backtest, with the token's age when it was quoted. `curl http://127.0.0.1:8787/analytics` returns calls, stake, at-risk and payouts by tier and deadline, and how the chance shown compares with how often calls actually hit. `/flags` lists wallets funded from the same source. Calls on new launches are also in the `launch_quotes` and `launch_results` views, with an `age_bucket` of `1-24h` or `1-15d`.

**Vault P&L** is the at-risk SOL kept from misses, less what hits won on top of their own, over all the at-risk SOL; refunds and voids count for neither. `/vault` returns it by direction (Up, Down) and by token age when called (1–24h, 1–15 days, over 15 days, majors), over the last 7 days and all time, and the vault page shows it.

**Weekly report:** once a week the keeper writes a report of the last 7 days (vault P&L by direction and by token age, with shown chance against hit rate) to its log and keeps it in `DB_PATH`. `GET /report` returns the latest one (with the API token when hosted):

```bash
curl -H "Authorization: Bearer $KEEPER_API_TOKEN" https://<keeper>/report
```

**Flagged tokens:** a token whose market cap can't be trusted stays out of the lists: more than 500× its liquidity (an $8B pump.fun token on $3M of liquidity, say), no known circulating supply, or a mint that can still create more. Majors aren't checked. The keeper logs each one the first time it sees it and keeps them in `DB_PATH` for review: `GET /flagged` (with the API token when hosted) lists them with the reason, market cap and liquidity.

**Young-token report:** `pnpm report:young` (in `/keeper`) re-runs the backtest on new launches only, in two buckets as the keeper prices them: 1–24h (the young-token bucket) and 1–15 days (market-cap tiers). It downloads 5-minute candles for every launch of the last 45 days that the keeper and the 30-day download have seen (`backtest/launches.ts`, into `backtest/launches.db`; it resumes if stopped, and takes about an hour the first time), then prices them walk-forward and writes `backtest/report-young.md`: shown chance against hit rate and vault P&L by bucket, direction, age, deadline and market cap, then what-ifs for tuning, with the edge changed and with other per-call payout caps. To add the keeper's own calls on new launches, point it at a copy of the keeper's database: `KEEPER_DB=path/to/keeper.db npx tsx backtest/young.ts`. `LAUNCH_DAYS` and `LAUNCHES` change the sample (45 days, 200 launches).

### Treasury

Fees are handled by hand: the keeper never moves treasury funds. The admin funds and withdraws from the app's `/admin` page (sign in with the admin wallet) or from the command line, with the admin key:

```bash
cd keeper
export ADMIN_KEYPAIR=../keys/deployer-keypair.json
pnpm treasury status
pnpm treasury fund-vault 10                      # SOL from the admin wallet
pnpm treasury withdraw-vault 2.5 <address>       # SOL, up to the free balance
pnpm treasury fund-boost 1000000                 # $WIG from the admin wallet
pnpm treasury withdraw-boost 500000 <address>    # $WIG, up to what isn't promised to winners
```

Each asks before sending (`--yes` skips that) and refuses more than the free balance; so does the program. Every move is a `TreasuryMoved` event on-chain. The keeper reads them from the admin's transactions every minute, keeps them in `DB_PATH`, and serves them with the free balances at `GET /treasury`, which the vault page shows as Treasury activity.

### Upgrading an existing deployment

Stop the keeper, run step 3 again, then `setup`, which only adds what's missing, and start the keeper from the same version. A program larger than the last one needs about 1.5 SOL more in the deployer wallet while uploading, most of it returned.

## Environment variables

**Keeper** (`keeper/.env`)

| Name | Default | Meaning |
|---|---|---|
| `RPC_URL` | devnet | Cluster the program is on. Use a private RPC for anything serious. It should support listing token accounts by mint |
| `RPC_REQUESTS_PER_SECOND` | `4` | Fits the public devnet RPC. Raise it for a private one |
| `KEEPER_KEYPAIR` | required | Signs quotes and keeper transactions. A file, or the file's JSON byte array itself, as hosts keep secrets in variables |
| `WIG_PRICE_MINT` | empty | Mainnet $WIG mint to price. Takes priority over the next one |
| `WIG_PRICE_SOL` | `0` | Fixed SOL price per $WIG, for testing |
| `MAINNET_RPC_URL`, `MAINNET_REQUESTS_PER_SECOND` | public mainnet, `4` | Read-only: launchpads, pools, bonding curves and Pyth |
| `NEW_TOKENS`, `ESTABLISHED_TOKENS` | `100`, `50` | How many of each are listed, by 24h volume. `.env.example` sets 10 and 10 for devnet |
| `LISTING_SECONDS` | `3600` | How often that list is refreshed |
| `CALL_TRACKING_HOURS`, `MAX_TRACKED_TOKENS` | `48`, `500` | How long a called token stays listed, and the limit on all tracked tokens |
| `MIN_LIQUIDITY_USD`, `LIQUIDITY_SECONDS` | `8000`, `300` | Floor for listing, and how often liquidity is checked again. Majors are exempt |
| `CALL_MIN_LIQUIDITY_USD`, `MIN_MARKET_CAP_USD` | `20000`, `100000` | What a token needs before it can be called. Majors are exempt |
| `MIN_AGE_MINUTES`, `MAX_AGE_DAYS` | `60`, `15` | Ages that count as a new launch. Anything older can only be established |
| `ESTABLISHED_MIN_LIQUIDITY_USD`, `ESTABLISHED_MIN_VOLUME_USD` | `500000`, `250000` | What an established token needs. Volume is over 24 hours |
| `TWAP_WINDOW_SECONDS`, `SAMPLE_SECONDS` | `300`, `10` | The TWAP a call is judged on, and how often tokens with open calls are sampled |
| `MAX_GAP_SECONDS`, `DEAD_AFTER_SECONDS` | `600`, `60` | A gap in prices longer than this refunds a call; a price down 90% and then gone this long is a collapse |
| `FALLING_SECONDS`, `HISTORY_SECONDS` | `5`, `60` | How often a token down 50% since a call is sampled, and how often listed tokens are sampled for their odds |
| `MAX_SOURCE_DEVIATION` | `0.10` | Drop a sample if its two price sources differ by more than this |
| `QUOTE_SECONDS` | `45` | How long a signed quote can be placed. The program refuses more than 60 |
| `VOID_CHECK_SECONDS` | `300` | How often callers' wallets are checked for trades in the token they called |
| `CLOSE_AFTER_DAYS`, `ODDS_REFRESH_DAYS` | `7`, `7` | When settled calls are closed and their rent returned, and how often the odds table is rebuilt |
| `HOLD_WINDOW_SECONDS`, `SNAPSHOT_SECONDS` | `86400`, `3600` | Window for the minimum $WIG balance, and how often balances are read |
| `MIN_HOLDING_SOL` | `0.05` | 24h minimum a wallet needs before the keeper pays about 0.0014 SOL rent for its holding account |
| `CONCURRENT_TRANSACTIONS` | `8` | Transactions sent at the same time |
| `API_HOST`, `API_PORT` | `127.0.0.1`, `8787` | API for the app |
| `KEEPER_API_TOKEN` | empty | Required when `API_HOST` isn't local: every request but `/health` needs `authorization: Bearer <token>`. Give the app the same value |
| `DB_PATH` | `./keeper.db` | Tokens, price samples and bars, the odds table, every quote and result, $WIG snapshots. Losing it restarts everyone's 24 hours and loses the leaderboard |
| `JUPITER_API_KEY` | empty | Raises rate limits |

`setup` also reads `ADMIN_KEYPAIR`, `WIG_MINT`, `VAULT_SOL` and `MAX_PAYOUT_PCT` (default 1: the most one call may pay, in % of the vault, raising the per-token open limit to match if needed). Above 1% needs the devnet program build, which allows up to 10%; the default build stops at 5%. `MAX_TOKEN_DAILY_PCT` (default 3) is the most one token's calls may pay in a UTC day, paid plus open. Setup and the keeper both refuse more than 1% per call or 3% per token a day on mainnet. Devnet runs with 10 and 10.

**App** (`app/.env.local`): `NEXT_PUBLIC_CLUSTER` (`devnet` or `localnet`), `NEXT_PUBLIC_RPC_URL`, `NEXT_PUBLIC_PRIVY_APP_ID`, `KEEPER_API_URL` (default `http://127.0.0.1:8787`), `MIN_LIQUIDITY_USD` (default `20000`, keep it equal to the keeper's `CALL_MIN_LIQUIDITY_USD`), `GEO_BLOCKED`, `KEEPER_API_TOKEN` (the keeper's, when it runs elsewhere) and the optional `JUPITER_API_KEY`. The app needs the keeper's API for odds and quotes. The `NEXT_PUBLIC_` values are fixed at build time.

## How it behaves

- **Categories:** new launches are 1 hour to 15 days old: the keeper tracks up to 100 of them (`NEW_TOKENS`) and the app lists them on the homepage. Older tokens are in More. Established ones are older, with at least $500K of liquidity and $250K of daily volume. Majors are SOL, wBTC, cbBTC and wETH. Stablecoins are left out. A token needs $20K of liquidity and a $100K market cap to be called.
- **Young tokens:** a token with less than a day of price history can be called once it has 1 hour of it. Its odds come from a bucket of other tokens' first days, pooled across market caps, with 10% more edge (25% in all while Up and Down have to share the bucket for lack of data), σ from all of its history up to 6 hours, and one call pays at most 0.25% of the vault, enforced on-chain through the quote. The app labels them "Young token · odds less certain". The keeper knows a token is young when a backfill finds where its pool's history begins. Their quotes and results are logged separately (the `young_quotes`, `young_results` and `young_outcomes` views in `DB_PATH`), and the vault page and `/analytics` show their calibration apart.
- **A call:** stake S, with 5–100% of it at risk (R). Deadlines are 1, 2, 4, 6, 12 or 24 hours. A **hit** pays (S − R) + R × M; a **miss** pays S − R. There is no fee on wins.
- **Hit:** the 5-minute TWAP of prices two sources agree on reaches the target, at least 15 minutes after the call and before the deadline. Tokens settle on Jupiter's price, or their bonding curve's, checked against their deepest DexScreener pool; majors on Pyth, checked against Jupiter.
- **Collapse:** if the price falls more than 90% below the entry and then disappears, Down calls hit and Up calls miss. If prices go missing for more than 10 minutes without a collapse, the call is refunded in full.
- **Odds:** a table of how often calls hit, by market-cap tier (100K–1M, 1M–10M, 10M–100M, 100M+, majors), direction, deadline and distance to the target in σ√T, where σ comes from the last 6 hours of 5-minute returns. Majors also allow for their 72-hour drift. The chance shown is the measured hit rate; M = (1 − 10% edge) / chance, at most 15×. Buckets with too few calls borrow from the next coarser one with 5% more edge, and the slider ends where even that is too thin. The closest target is 0.5σ√T away, and nothing is quoted below a 5% chance. The table is seeded from a 30-day download and rebuilt weekly.
- **Quotes:** the keeper signs the terms (Ed25519) and the program checks the signature, the expiry (at most 60 seconds) and every vault limit when the call is placed. Nothing about a call can change afterwards.
- **Vault limits**, all in shares of its free capital: one call pays at most 1%; open calls on one token at most 5%; all open calls at most 30%; one token at most 3% a day, paid plus open. A call also pays at most a quarter of what it would cost to push the pool's price to its target.
- **Treasury:** nothing leaves the vault but payouts and the admin's withdrawals; there's no automatic sweep or fee split. Only the admin can fund or withdraw, from the vault (SOL) or the boost pot ($WIG), to any address, at any time, with no timelock, but only up to the free balance. For the vault that's its capital (balance less rent and the stakes of open calls) less its open liability, what every open call would pay if it hit. For the pot it's the $WIG not promised to winners of funded epochs who haven't claimed yet. Every move emits a `TreasuryMoved` event, and the vault page lists them all as Treasury activity.
- **Who can't call a token:** its creator, its top 10 holders, anyone holding more than 0.5% of it, and wallets that traded it in the last 24 hours. A caller who trades the token while the call is open gets the stake back and no win. Wallets funded from the same source are flagged at `/flags`; they aren't blocked.
- **Where:** the site isn't available from US-sanctioned countries and regions, the US, the UK, France, Singapore and Ontario (`GEO_BLOCKED`). It goes by the host's location headers.
- **Launchpads:** go by the program and platform wallet that created the token, then Jupiter's label, then the address ending. Unknown ones show as Other.
- **Boost pot:** $WIG the admin puts in by hand (Fund boost). Each epoch that closes is funded with what isn't already promised.
- **Boost weight:** `min(R × M, value of $WIG held) × multiplier`. The epoch's pot is split by weight; misses and refunds get none. $WIG held is the lowest balance over the last 24 hours, from snapshots taken about hourly at random moments. It counts once across a wallet's calls: each open call reserves up to its R × M of what's free, until its boost is claimed or expires; the keeper releases calls that miss or are refunded. Nothing is locked.
- **Boost multiplier:** 1x, or 1.25x from 0.01% of all $WIG, 1.5x from 0.1% and 2x from 0.5%. The admin can change the tiers (`Config.boost_tiers`), but never above 2x.
- **Boost epoch:** a call counts in the epoch it settles in. Winners have 7 days to claim after funding. Boost is paid in $WIG, worth up to 50% of what the call won and up to 5 SOL per wallet per epoch, at the $WIG price when claimed. Anything above either limit joins the next pot.
- **Late keeper:** a call the keeper hasn't settled a day after its deadline can be refunded in full; anyone can send the refund, which goes to the caller.
- **App-created wallets:** Privy holds the key material and shows its own confirmation and export screens. The app never sees the key.

## Known limits

- **The keeper is trusted.** Whoever holds its key sets the odds, decides prices and so who wins, and decides how much $WIG counts for each wallet.
- **The odds are only as good as the backtest.** The 30-day backtest showed 18.5% average chance against 17.5% actually hit, for a vault edge of about 17%. Majors calling Up were the weakest at about 11%. The keeper keeps logging quotes and outcomes so this can be checked again.
- **Trade checks scan RPC history.** The keeper reads a wallet's transactions from the last 24 hours with plain RPC; a wallet with more than 200 of them can't call. `TradeHistory` is an interface so an indexer can replace it.
- **Snapshots have gaps.** $WIG sold and bought back between two snapshots still counts, and a sale takes up to about 90 minutes to lower what a wallet's $WIG counts for.
- **Geo-blocking goes by headers** from the host. Without them, as on a plain `pnpm start`, everyone is allowed.
- **Young-token odds rest on little data:** 18 tokens' first days in the download, about 1,200 outcomes. 12h and 24h deadlines offer nothing on young tokens until the keeper has measured more.
- **The accounts service isn't in use.** `keeper/src/accounts` (practice calls, notifications, referrals) isn't wired into the app.
