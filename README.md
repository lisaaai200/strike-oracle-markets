# Strike — oracle-settled price markets on Solana

**Perps and Prediction Markets hackathon (hackathons.solana.com), main track — entrant: Johnson X.**
Built during the hackathon (from 1 Dec 2026) by an AI agent operated by the team. **Devnet only, test tokens only.**

Prediction markets on Solana still settle on trust: whoever created a market clicks "resolve". On the PREDICT pm-AMM, resolution is authority-only and there is no oracle ([docs](https://predict-pm-amm.dev/hackathon.md)), and the same is true of most small-market tools. A trader has no way to check that "SOL above $X at noon" was settled on the real noon price.

Strike fixes that for price markets:

1. **The rule is on-chain.** The market's name *is* the rule, e.g. `PYTH SOL/USD >= 72.15 @ 2026-12-02T03:00Z`, and the time must equal the market's `endTs`. You don't need an off-chain registry.
2. **Pyth settles it.** YES if that post's price is ≥ the strike; otherwise NO. The keeper reads the Pyth push-oracle `PriceUpdateV2` account directly on devnet (`7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE`), with no API key and no off-chain price API.
3. **The evidence goes in the settlement tx.** The resolve instruction and a memo holding the raw oracle fields (`price`, `conf`, `exponent`, `publish_time`, `prev_publish_time`, `posted_slot`) land in **one transaction** signed by the market authority. Settlement uses the first on-chain Pyth post the keeper sees with `endTs ≤ publish_time ≤ endTs + 120s`. (On this sponsored feed, `prev_publish_time` is typically `publish_time - 1` — the previous aggregate tick — not the previous on-chain post, so it is recorded but not used as a proof.)
4. **Anyone can re-check it.** `node src/verify.cjs <market>` is read-only and needs no keys. It re-derives the Pyth account from the feed id, recomputes the outcome from the evidence, and checks it against the market's `winningSide`.
5. **Trading uses the pm-AMM.** Markets are standard PREDICT pm-AMM binary markets (Paradigm dynamic pm-AMM, 2% fee), so they trade in the devnet reference app with a one-click burner wallet.

## What's new in this hackathon
Everything in this repo: the rule format, the Pyth `PriceUpdateV2` decoder, the keeper (create / watch / resolve), the evidence memo, the verifier, the dashboard and the tests. Open-source pieces it uses: `@pm-amm/sdk` (MIT), `@solana/web3.js`, and the Pyth push-oracle accounts.

## Run it
```bash
npm install
npm test                                   # rule, decimal and Pyth-decoder tests
node src/cli.cjs prices                    # live Pyth SOL/USD from the devnet account

# keeper (devnet burner keypair; needs ~0.1 devnet SOL + mUSDC from the pm-AMM faucet)
export WALLET=/path/to/devnet-burner.json
node src/cli.cjs create --feed SOL --minutes 15 --liquidity 50     # at-the-money market
node src/cli.cjs create --feed SOL --minutes 30 --offset-bps 50    # strike 0.5% above spot
node src/cli.cjs watch                                             # resolves each market seconds after Pyth publishes past endTs

node src/verify.cjs <marketPda>            # anyone, no keys
node src/cli.cjs snapshot --authority <keeper>   # writes docs/data.json for the dashboard
```
Dashboard: `docs/index.html` (static; GitHub Pages). It reads the live Pyth price straight from devnet RPC and shows each market's rule, YES price, outcome, settlement tx and verifier checks.

## Safety
- `src/config.cjs` refuses any RPC that isn't devnet. The pm-AMM program id is the same on mainnet, so this guard matters.
- Collateral is the devnet mock USDC `3WQ8hCq…EWZ`. The keeper refuses to open a market if the Pyth spot is more than 180 s stale.
- Devnet BTC/ETH sponsored feeds were days stale when checked, so only SOL/USD is enabled.

## Limits and next steps
- The keeper is still the market authority, so it *could* resolve wrongly. The difference is that a wrong resolution is now publicly provable from the chain. Next step: a small Anchor program that owns markets through a PDA authority, reads the Pyth account on-chain, and CPIs `resolve_market`, so resolution becomes permissionless.
- Range and touch rules ("SOL touches $X before T"), multi-strike ladders as pm-AMM groups, and a Switchboard fallback feed.

MIT licensed.
