// Read a Pyth PriceUpdateV2 account (pull-oracle receiver layout) without the
// Pyth SDK. Layout (Anchor):
//   [0..8)   discriminator
//   [8..40)  write_authority: Pubkey
//   [40]     verification_level tag: 0 = Partial{num_signatures:u8}, 1 = Full
//   then     feed_id [u8;32], price i64, conf u64, exponent i32,
//            publish_time i64, prev_publish_time i64, ema_price i64, ema_conf u64
//   last     posted_slot u64
const { PublicKey } = require("@solana/web3.js");
const { PYTH_PUSH_ORACLE, PYTH_RECEIVER, FEEDS } = require("./config.cjs");

function pushFeedAccount(feedIdHex, shard = 0) {
  const shardBuf = Buffer.alloc(2);
  shardBuf.writeUInt16LE(shard);
  return PublicKey.findProgramAddressSync([shardBuf, Buffer.from(feedIdHex, "hex")], PYTH_PUSH_ORACLE)[0];
}

function decodePriceUpdateV2(data) {
  const buf = Buffer.from(data);
  let o = 8 + 32;
  const level = buf[o];
  o += 1;
  let verification;
  if (level === 0) {
    verification = { level: "partial", numSignatures: buf[o] };
    o += 1;
  } else if (level === 1) {
    verification = { level: "full" };
  } else throw new Error(`unknown verification level ${level}`);
  const feedId = buf.subarray(o, o + 32).toString("hex");
  o += 32;
  const price = buf.readBigInt64LE(o); o += 8;
  const conf = buf.readBigUInt64LE(o); o += 8;
  const exponent = buf.readInt32LE(o); o += 4;
  const publishTime = Number(buf.readBigInt64LE(o)); o += 8;
  const prevPublishTime = Number(buf.readBigInt64LE(o)); o += 8;
  o += 16; // ema_price, ema_conf
  const postedSlot = o + 8 <= buf.length ? Number(buf.readBigUInt64LE(o)) : null;
  return { feedId, price, conf, exponent, publishTime, prevPublishTime, postedSlot, verification };
}

/** Scaled integer -> decimal string, exact (no float rounding). */
function toDecimalString(value, exponent) {
  const neg = value < 0n;
  let s = (neg ? -value : value).toString();
  if (exponent >= 0) return (neg ? "-" : "") + s + "0".repeat(exponent);
  const d = -exponent;
  s = s.padStart(d + 1, "0");
  const out = `${s.slice(0, s.length - d)}.${s.slice(s.length - d)}`.replace(/\.?0+$/, "");
  return (neg ? "-" : "") + out;
}

async function readFeed(connection, symbol) {
  const feedId = FEEDS[symbol];
  if (!feedId) throw new Error(`unknown feed ${symbol}`);
  const account = pushFeedAccount(feedId);
  const info = await connection.getAccountInfo(account, { commitment: "confirmed" });
  if (!info) throw new Error(`Pyth account ${account.toBase58()} not found`);
  if (!info.owner.equals(PYTH_RECEIVER)) throw new Error(`unexpected owner ${info.owner.toBase58()}`);
  const p = decodePriceUpdateV2(info.data);
  if (p.feedId !== feedId) throw new Error("feed id mismatch");
  return { symbol, account: account.toBase58(), ...p, priceStr: toDecimalString(p.price, p.exponent), confStr: toDecimalString(p.conf, p.exponent) };
}

module.exports = { pushFeedAccount, decodePriceUpdateV2, toDecimalString, readFeed };
