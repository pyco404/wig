# wig.fun: Where's It Going?

Call Up or Down on new pump.fun tokens over 1h, 4h, 24h, 7d or 30d. You pick how much of your stake is at risk; losers lose only that, and all of it goes to the winners. A boost pot funded by $WIG creator fees adds extra for winners who hold $WIG.

**Devnet and localnet only.** The program is unaudited, and the keeper refuses to start on mainnet.

| Folder | What it is |
|---|---|
| `program/` | Anchor program, its tests, and `client/`, the TypeScript client shared by the keeper and app |
| `keeper/` | Lists tokens, opens, locks, settles and cancels rounds, runs boost epochs, posts the $WIG price |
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
pnpm test:keeper      # TWAP, listing filter, pump.fun parsing, round decisions
pnpm test:e2e         # real validator + real keeper: a full round, a cancel, and a boost epoch (~70s)
pnpm --filter @wig/keeper prices   # live: what would be listed now, and how well the price sources agree
```

`test:e2e` uses a build with the `short-rounds` feature (15s rounds, 45s epochs). It goes to `program/target/short` and must never be deployed.

To click through the app locally:

```bash
pnpm build:short && pnpm --filter @wig/keeper e2e --keep     # leave running
cd app
NEXT_PUBLIC_CLUSTER=localnet NEXT_PUBLIC_RPC_URL=http://127.0.0.1:8899 pnpm dev
pnpm e2e      # optional: drives the whole flow in Chrome
```

On localnet the app adds a 15s expiry and a burner wallet. Fund the burner with `solana airdrop 10 <address> -u localhost`.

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

5. Start the keeper and keep it running. A stop of over 24 hours lets anyone refund the overdue rounds.

   ```bash
   pnpm start
   ```

6. Start the app.

   ```bash
   cd ../app && cp .env.example .env.local
   pnpm build && pnpm start
   ```

7. To fund boosts, send SOL to the BoostVault address that `setup` printed (also on the $WIG Boost page). A plain transfer is enough.

## Environment variables

**Keeper** (`keeper/.env`)

| Name | Default | Meaning |
|---|---|---|
| `RPC_URL` | devnet | Cluster the program is on |
| `PRICE_RPC_URL` | mainnet public RPC | Read-only, for pump.fun pool prices. Use a private RPC for anything serious |
| `KEEPER_KEYPAIR` | required | Signs keeper transactions and pays round rent |
| `WIG_PRICE_MINT` | empty | Mainnet $WIG mint to price. Takes priority over the next one |
| `WIG_PRICE_SOL` | `0` | Fixed SOL price per $WIG, for testing |
| `MAX_TOKENS` | `10` | Tokens that get rounds, by 1h volume |
| `MIN_AGE_MINUTES`, `MIN_LIQUIDITY_SOL` | `30`, `50` | Listing filter |
| `DURATIONS_SECONDS` | all five | Expiries to open |
| `TWAP_WINDOW_SECONDS`, `SAMPLE_SECONDS` | `300`, `10` | TWAP window and sampling interval |
| `MAX_SOURCE_DEVIATION` | `0.10` | Drop a sample if the two sources differ by more than this |
| `ROUND_RETENTION_DAYS` | `30` | How long fully claimed rounds stay on-chain |
| `DB_PATH` | `./keeper.db` | Price samples, kept so a restart doesn't lose a TWAP |
| `JUPITER_API_KEY` | empty | Raises rate limits |

`setup` also reads `ADMIN_KEYPAIR` and `WIG_MINT`.

**App** (`app/.env.local`): `NEXT_PUBLIC_CLUSTER` (`devnet` or `localnet`), `NEXT_PUBLIC_RPC_URL`, and the optional `JUPITER_API_KEY`. The `NEXT_PUBLIC_` values are fixed at build time.

## How it behaves

Rules the original spec left open:

- **Next round:** opens once the previous one for that token and expiry locks, so locked rounds overlap with the open one.
- **Boost epoch:** a round counts in the epoch it settles in. Winners have 7 days to claim after funding; the losers' share rolls over immediately.
- **Late keeper:** 24 hours after a missed lock or settle, anyone can cancel the round and everyone gets a full refund.
- **Prices:** each sample averages Jupiter and pump.fun's on-chain price. A TWAP needs a third of its samples and no gap over half the window. Without one, the round isn't settled and ends in the 24h refund.
- **Listing:** only pump.fun tokens with a bonding curve or SOL-quoted PumpSwap pool, because both price sources must work.
- **Rounding dust:** moves to the boost vault when the last winner claims.

To replace the keeper's prices with an oracle, add a `PriceSource` variant and handle it in `program/programs/wig/src/oracle.rs`.

## Known limits

- **The keeper is trusted.** Whoever holds its key decides prices, and so who wins.
- **$WIG can be reused across wallets.** It is only checked when a call is placed and when boost is claimed, so the same tokens can move between wallets and count more than once. Staking or locking $WIG would fix this.
- **Boost can be farmed.** Someone calling both sides from two wallets risks little, since there are no fees, and still earns the winner's boost.
- **Leaderboard history is limited.** It reads live accounts, so it misses positions whose owners closed them to recover rent.
