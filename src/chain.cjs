const fs = require("fs");
const { Connection, Keypair, PublicKey } = require("@solana/web3.js");
const { AnchorProvider, Wallet } = require("@anchor-lang/core");
const { PmAmmClient } = require("@pm-amm/sdk");
const { i80f48ToNumber, priceFromReserves } = require("@pm-amm/sdk/math");
const { RPC, PM_AMM_PROGRAM_ID, USDC_MINT } = require("./config.cjs");

const MARKET_SIZE = 443;

function connection() {
  return new Connection(RPC, "confirmed");
}

function loadKeypair() {
  const file = process.env.WALLET;
  if (!file) throw new Error("set WALLET=/path/to/devnet-keypair.json (devnet-only burner)");
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(file, "utf8"))));
}

function signingClient(conn, kp) {
  const provider = new AnchorProvider(conn, new Wallet(kp), { commitment: "confirmed" });
  return PmAmmClient.fromProvider(provider, PM_AMM_PROGRAM_ID, USDC_MINT);
}

function readClient(conn) {
  return PmAmmClient.readOnly(conn, PM_AMM_PROGRAM_ID, USDC_MINT);
}

function decodeName(bytes) {
  const arr = Array.from(bytes || []);
  const end = arr.indexOf(0);
  return Buffer.from(end >= 0 ? arr.slice(0, end) : arr).toString("utf8");
}

/** Markets whose authority is `authority` (memcmp right after the 8-byte discriminator). */
async function marketsBy(client, authority) {
  return client.accounts.market.all([
    { dataSize: MARKET_SIZE },
    { memcmp: { offset: 8, bytes: authority.toBase58() } },
  ]);
}

function yesPrice(m, nowSecs = Math.floor(Date.now() / 1000)) {
  const endTs = m.endTs.toNumber();
  const lZero = i80f48ToNumber(m.lZero);
  const lEff = lZero * Math.sqrt(Math.max(endTs - nowSecs, 1));
  const lLast = lZero * Math.sqrt(Math.max(endTs - m.lastAccrualTs.toNumber(), 1));
  const x = i80f48ToNumber(m.reserveYes) * (lEff / lLast);
  const y = i80f48ToNumber(m.reserveNo) * (lEff / lLast);
  if (!(x > 0 && y > 0 && lEff > 0)) return null;
  return priceFromReserves(x, y, lEff);
}

module.exports = { connection, loadKeypair, signingClient, readClient, decodeName, marketsBy, yesPrice, PublicKey };
