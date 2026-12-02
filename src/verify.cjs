#!/usr/bin/env node
// Independent check of a Strike resolution. Read-only, no keys.
//   node src/verify.cjs <marketPda>
// Checks: rule parsed from the on-chain name, resolution tx signed by the market
// authority, memo evidence names the right Pyth account, publish time inside the
// settlement window, outcome recomputed from the evidence, and market.winningSide
// matches it.
const { PublicKey } = require("@solana/web3.js");
const { FEEDS, MAX_DELAY_SECS } = require("./config.cjs");
const { pushFeedAccount, toDecimalString } = require("./pyth.cjs");
const { parseRule, decide } = require("./rules.cjs");
const { memoFromLogs } = require("./memo.cjs");
const chain = require("./chain.cjs");

async function findResolution(conn, pda) {
  const sigs = await conn.getSignaturesForAddress(new PublicKey(pda), { limit: 25 });
  for (const s of sigs) {
    if (s.err) continue;
    if (s.memo && !s.memo.includes("strike:v1")) continue;
    const tx = await conn.getTransaction(s.signature, { maxSupportedTransactionVersion: 0, commitment: "confirmed" });
    const memo = memoFromLogs(tx?.meta?.logMessages);
    if (memo && memo.m === pda) {
      const keys = tx.transaction.message.staticAccountKeys || tx.transaction.message.accountKeys;
      return { signature: s.signature, slot: s.slot, signer: keys[0].toBase58(), memo };
    }
  }
  return null;
}

async function verifyMarket(conn, pda) {
  const client = chain.readClient(conn);
  const m = await client.fetchMarket(new PublicKey(pda));
  if (!m) throw new Error("market not found");
  const name = chain.decodeName(m.name);
  const rule = parseRule(name);
  const checks = [];
  const check = (id, ok, detail) => checks.push({ id, ok: !!ok, detail });
  check("rule-in-name", rule, name);
  if (!rule) return { ok: false, pda, checks };
  check("name-time-equals-endTs", rule.endTs === m.endTs.toNumber(), `${rule.endTs} vs ${m.endTs.toNumber()}`);
  check("resolved", m.resolved, `winningSide=${m.winningSide}`);
  const r = m.resolved ? await findResolution(conn, pda) : null;
  check("resolution-tx-found", r, r?.signature);
  if (!r) return { ok: false, pda, name, checks };
  const ev = r.memo;
  check("signed-by-market-authority", r.signer === m.authority.toBase58(), r.signer);
  check("memo-rule-matches", ev.rule === name, ev.rule);
  const feed = pushFeedAccount(FEEDS[rule.symbol]).toBase58();
  check("pyth-account-matches-feed", ev.feed === feed, `${ev.feed} (expected ${feed})`);
  const priceStr = toDecimalString(BigInt(ev.px), ev.expo);
  const d = decide(rule, { publishTime: ev.pt, priceStr }, MAX_DELAY_SECS);
  check("publish-time-in-window", d.ready, `pt=${ev.pt} endTs=${rule.endTs} window=${MAX_DELAY_SECS}s`);
  // On the sponsored SOL/USD account, prev_publish_time is almost always
  // publish_time-1 (the previous Pyth aggregate tick), not the previous
  // on-chain post. It is recorded in the memo as evidence, but it cannot
  // prove "first tick after endTs", so it is not a pass/fail check.
  check("outcome-recomputed", d.ready && d.side === ev.side, `${priceStr} vs strike ${rule.strike} -> ${d.side}`);
  const onchain = m.winningSide === 1 ? "yes" : m.winningSide === 2 ? "no" : "unresolved";
  check("winningSide-matches", onchain === ev.side, onchain);
  return {
    ok: checks.every((c) => c.ok), pda, name, signature: r.signature, side: ev.side,
    pyth: { price: priceStr, conf: toDecimalString(BigInt(ev.conf), ev.expo), publishTime: ev.pt, prevPublishTime: ev.ppt, postedSlot: ev.slot, account: ev.feed },
    checks,
  };
}

module.exports = { verifyMarket, findResolution };

if (require.main === module) {
  const pda = process.argv[2];
  if (!pda) { console.error("usage: verify.cjs <marketPda>"); process.exit(2); }
  verifyMarket(chain.connection(), pda)
    .then((res) => {
      for (const c of res.checks) console.log(`${c.ok ? "PASS" : "FAIL"}  ${c.id.padEnd(28)} ${c.detail ?? ""}`);
      console.log(res.ok ? "\nVERIFIED" : "\nNOT VERIFIED");
      process.exit(res.ok ? 0 : 1);
    })
    .catch((e) => { console.error(e.message); process.exit(1); });
}
