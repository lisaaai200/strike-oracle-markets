// The market rule lives in the on-chain market name, so anyone reading the
// account knows exactly how it settles — no off-chain registry to trust.
//   "PYTH SOL/USD >= 72.15 @ 2026-12-02T03:00Z"   (<= 64 bytes)
// YES iff a Pyth price published at or after the market's endTs
// (and within MAX_DELAY_SECS of it) is >= strike. Otherwise NO.
// The keeper uses the first on-chain post it observes in that window.
const RULE_RE = /^PYTH (SOL|BTC|ETH)\/USD >= (\d+(?:\.\d{1,8})?) @ (\d{4}-\d{2}-\d{2}T\d{2}:\d{2})Z$/;

function isoMinute(ts) {
  return new Date(ts * 1000).toISOString().slice(0, 16);
}

function formatRule({ symbol, strike, endTs }) {
  if (endTs % 60 !== 0) throw new Error("endTs must be on a whole minute");
  const name = `PYTH ${symbol}/USD >= ${strike} @ ${isoMinute(endTs)}Z`;
  if (Buffer.byteLength(name) > 64) throw new Error("name too long");
  return name;
}

function parseRule(name) {
  const m = RULE_RE.exec(name);
  if (!m) return null;
  const endTs = Date.parse(`${m[3]}:00Z`) / 1000;
  return { symbol: m[1], strike: m[2], endTs };
}

/** Compare decimal strings exactly: returns -1, 0, 1. */
function cmpDecimal(a, b) {
  const [ai, af = ""] = a.split(".");
  const [bi, bf = ""] = b.split(".");
  const len = Math.max(af.length, bf.length);
  const A = BigInt(ai + af.padEnd(len, "0"));
  const B = BigInt(bi + bf.padEnd(len, "0"));
  return A === B ? 0 : A > B ? 1 : -1;
}

/**
 * Decide a market from one Pyth observation.
 * Returns { ready:false, reason } when the observation can't settle it yet
 * (published before endTs) or ever (window missed); otherwise { ready:true, side }.
 */
function decide(rule, obs, maxDelaySecs) {
  if (obs.publishTime < rule.endTs) return { ready: false, reason: "pyth update is older than market end" };
  if (obs.publishTime > rule.endTs + maxDelaySecs) return { ready: false, reason: "settlement window missed", missed: true };
  const side = cmpDecimal(obs.priceStr, rule.strike) >= 0 ? "yes" : "no";
  return { ready: true, side };
}

/** Round a price to a "nice" strike near it, e.g. 72.1559 -> 72.16 */
function niceStrike(priceStr, decimals = 2) {
  const n = Number(priceStr);
  return n.toFixed(decimals);
}

module.exports = { formatRule, parseRule, decide, cmpDecimal, niceStrike, isoMinute, RULE_RE };
