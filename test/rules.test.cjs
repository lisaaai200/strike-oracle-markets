const test = require("node:test");
const assert = require("node:assert");
const { formatRule, parseRule, decide, cmpDecimal } = require("../src/rules.cjs");

test("rule round-trips through the market name", () => {
  const endTs = Date.parse("2026-12-02T03:00:00Z") / 1000;
  const name = formatRule({ symbol: "SOL", strike: "72.15", endTs });
  assert.strictEqual(name, "PYTH SOL/USD >= 72.15 @ 2026-12-02T03:00Z");
  assert.ok(Buffer.byteLength(name) <= 64);
  assert.deepStrictEqual(parseRule(name), { symbol: "SOL", strike: "72.15", endTs });
});

test("rejects names that are not Strike rules", () => {
  assert.strictEqual(parseRule("Quickstart 2026-12-02"), null);
  assert.strictEqual(parseRule("PYTH DOGE/USD >= 1 @ 2026-12-02T03:00Z"), null);
});

test("exact decimal comparison", () => {
  assert.strictEqual(cmpDecimal("72.15", "72.150000"), 0);
  assert.strictEqual(cmpDecimal("72.14999999", "72.15"), -1);
  assert.strictEqual(cmpDecimal("100", "99.99"), 1);
});

test("settlement window and side", () => {
  const rule = { symbol: "SOL", strike: "72.15", endTs: 1000 };
  assert.strictEqual(decide(rule, { publishTime: 999, priceStr: "80" }, 120).ready, false);
  assert.deepStrictEqual(decide(rule, { publishTime: 1000, priceStr: "72.15" }, 120), { ready: true, side: "yes" });
  assert.deepStrictEqual(decide(rule, { publishTime: 1030, priceStr: "72.149" }, 120), { ready: true, side: "no" });
  assert.strictEqual(decide(rule, { publishTime: 1121, priceStr: "80" }, 120).missed, true);
});
