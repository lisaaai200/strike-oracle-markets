// Devnet only. The pm-AMM program ID is the same on mainnet, so the cluster is
// pinned here and every entry point refuses to run against anything else.
const { PublicKey } = require("@solana/web3.js");

const RPC = process.env.RPC_URL || "https://api.devnet.solana.com";
if (!/devnet/.test(RPC) && !process.env.STRIKE_ALLOW_CUSTOM_DEVNET_RPC) {
  throw new Error(`refusing to run: RPC_URL must be a devnet endpoint (got ${RPC})`);
}

module.exports = {
  RPC,
  PM_AMM_PROGRAM_ID: new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y"),
  // devnet mock USDC (mUSDC), 6 decimals — NOT real USDC
  USDC_MINT: new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ"),
  // Pyth push-oracle program (sponsored price feed accounts, same on devnet and mainnet)
  PYTH_PUSH_ORACLE: new PublicKey("pythWSnswVUd12oZpeFP8e9CVaEqJg25g1Vtc2biRsT"),
  PYTH_RECEIVER: new PublicKey("rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ"),
  MEMO_PROGRAM: new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr"),
  FEEDS: {
    SOL: "ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d",
    // BTC/ETH sponsored push feeds exist on devnet but were days stale when
    // checked (Dec 2026); only SOL/USD is updated there every ~20-60 s.
  },
  // Settlement window: the first Pyth update published in [endTs, endTs + MAX_DELAY]
  // settles the market. If none is seen in the window the keeper does not resolve.
  MAX_DELAY_SECS: 120,
  // Refuse to open a market off a stale spot price.
  MAX_SPOT_AGE_SECS: 180,
  APP_URL: "https://pm-amm-devnet.vercel.app",
};
