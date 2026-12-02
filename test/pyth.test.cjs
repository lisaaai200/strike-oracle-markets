const test = require("node:test");
const assert = require("node:assert");
const { decodePriceUpdateV2, toDecimalString, pushFeedAccount } = require("../src/pyth.cjs");

test("SOL/USD push account derivation matches the known sponsored feed", () => {
  const sol = "ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d";
  assert.strictEqual(pushFeedAccount(sol).toBase58(), "7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE");
});

test("decodes a PriceUpdateV2 (full verification)", () => {
  const b = Buffer.alloc(134);
  let o = 8 + 32;
  b[o++] = 1; // Full
  Buffer.from("ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d", "hex").copy(b, o); o += 32;
  b.writeBigInt64LE(7215592073n, o); o += 8;
  b.writeBigUInt64LE(3796427n, o); o += 8;
  b.writeInt32LE(-8, o); o += 4;
  b.writeBigInt64LE(1796175739n, o); o += 8;
  b.writeBigInt64LE(1796175700n, o); o += 8;
  o += 16;
  b.writeBigUInt64LE(123456n, o);
  const p = decodePriceUpdateV2(b);
  assert.strictEqual(p.price, 7215592073n);
  assert.strictEqual(p.exponent, -8);
  assert.strictEqual(p.publishTime, 1796175739);
  assert.strictEqual(p.prevPublishTime, 1796175700);
  assert.strictEqual(p.postedSlot, 123456);
  assert.strictEqual(toDecimalString(p.price, p.exponent), "72.15592073");
});

test("decimal formatting", () => {
  assert.strictEqual(toDecimalString(5n, -3), "0.005");
  assert.strictEqual(toDecimalString(1200000000n, -8), "12");
  assert.strictEqual(toDecimalString(-150n, -2), "-1.5");
});
