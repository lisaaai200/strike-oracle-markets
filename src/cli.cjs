#!/usr/bin/env node
// Strike keeper CLI (devnet only).
//   WALLET=./burner.json node src/cli.cjs create --feed SOL --minutes 15 [--strike 72.15 | --offset-bps 0] [--liquidity 50]
//   WALLET=./burner.json node src/cli.cjs watch     # resolve due markets as soon as Pyth publishes past endTs
//   WALLET=./burner.json node src/cli.cjs resolve   # one pass
//   node src/cli.cjs snapshot [--authority <pubkey>] # write docs/data.json for the dashboard
const fs = require("fs");
const path = require("path");
const { ComputeBudgetProgram } = require("@solana/web3.js");
const { randomU48, CU } = require("@pm-amm/sdk");
const { FEEDS, MAX_DELAY_SECS, MAX_SPOT_AGE_SECS, APP_URL, USDC_MINT } = require("./config.cjs");
const { readFeed, pushFeedAccount } = require("./pyth.cjs");
const { formatRule, parseRule, decide, niceStrike } = require("./rules.cjs");
const { memoIx } = require("./memo.cjs");
const chain = require("./chain.cjs");
const { verifyMarket } = require("./verify.cjs");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function args(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith("--")) out[argv[i].slice(2)] = argv[i + 1]?.startsWith("--") || argv[i + 1] === undefined ? true : argv[++i];
    else out._.push(argv[i]);
  }
  return out;
}

async function create(a) {
  const conn = chain.connection();
  const kp = chain.loadKeypair();
  const client = chain.signingClient(conn, kp);
  const symbol = (a.feed || "SOL").toUpperCase();
  const minutes = Number(a.minutes || 15);
  if (minutes < 6) throw new Error("--minutes must be >= 6 (pm-AMM needs >= 300 s)");
  const obs = await readFeed(conn, symbol);
  const age = Math.floor(Date.now() / 1000) - obs.publishTime;
  if (age > MAX_SPOT_AGE_SECS) throw new Error(`Pyth ${symbol}/USD on devnet is ${age}s stale; not opening a market`);
  const offsetBps = Number(a["offset-bps"] || 0);
  const strike = a.strike ? String(a.strike) : niceStrike(String(Number(obs.priceStr) * (1 + offsetBps / 1e4)), symbol === "BTC" ? 0 : 2);
  const now = Math.floor(Date.now() / 1000);
  const endTs = Math.ceil((now + minutes * 60) / 60) * 60; // whole minute, so the name is exact
  const name = formatRule({ symbol, strike, endTs });
  const liquidity = Number(a.liquidity || 50);
  // Pin endTs ourselves: send.createMarket sets endTs = now + duration at send time, which can drift.
  const marketId = randomU48();
  const market = client.marketPda(marketId);
  const ixs = [
    ComputeBudgetProgram.setComputeUnitLimit({ units: CU.HEAVY }),
    await client.ix.initializeMarket({
      authority: kp.publicKey,
      marketId,
      endTs,
      name,
      initialPriceBps: Number(a["initial-bps"] || 5000),
      collateralMint: USDC_MINT,
    }),
  ];
  if (liquidity > 0) {
    ixs.push(await client.ix.depositLiquidity({
      signer: kp.publicKey,
      market,
      amount: Math.floor(liquidity * 1e6),
      collateralMint: USDC_MINT,
    }));
  }
  const signature = await client.sendIxs(ixs);
  const m = await client.fetchMarket(market);
  const actualEnd = m.endTs.toNumber();
  if (actualEnd !== endTs) throw new Error(`endTs mismatch: on-chain ${actualEnd} vs name ${endTs}`);
  console.log(JSON.stringify({ created: name, marketPda: market.toBase58(), marketId, signature, endTs: actualEnd, spot: obs.priceStr, trade: `${APP_URL}/market/${marketId}` }, null, 2));
}

/** One pass: resolve every due market of ours. Returns how many are still waiting. */
async function resolvePass(conn, client, kp, log = console.log) {
  const now = Math.floor(Date.now() / 1000);
  const mine = await chain.marketsBy(client, kp.publicKey);
  let waiting = 0;
  const cache = {};
  for (const { publicKey, account: m } of mine) {
    if (m.resolved) continue;
    const name = chain.decodeName(m.name);
    const rule = parseRule(name);
    if (!rule) continue;
    const endTs = m.endTs.toNumber();
    if (rule.endTs !== endTs) { log(`skip ${publicKey.toBase58()}: name time != endTs`); continue; }
    if (now < endTs) { waiting++; continue; }
    const obs = cache[rule.symbol] || (cache[rule.symbol] = await readFeed(conn, rule.symbol));
    const d = decide(rule, obs, MAX_DELAY_SECS);
    if (!d.ready) { if (!d.missed) waiting++; log(`${name}: ${d.reason}`); continue; }
    const evidence = {
      m: publicKey.toBase58(), rule: name, feed: obs.account, px: obs.price.toString(), conf: obs.conf.toString(),
      expo: obs.exponent, pt: obs.publishTime, ppt: obs.prevPublishTime, slot: obs.postedSlot,
      first: obs.prevPublishTime < endTs, side: d.side,
    };
    const ix = await client.ix.resolveMarket({ signer: kp.publicKey, market: publicKey, side: d.side });
    const sig = await client.sendIxs([ComputeBudgetProgram.setComputeUnitLimit({ units: 200_000 }), ix, memoIx(evidence)]);
    log(`RESOLVED ${name} -> ${d.side.toUpperCase()} (pyth ${obs.priceStr} @ ${obs.publishTime}, first=${evidence.first}) tx ${sig}`);
  }
  return waiting;
}

async function resolve() {
  const conn = chain.connection();
  const kp = chain.loadKeypair();
  await resolvePass(conn, chain.signingClient(conn, kp), kp);
}

async function watch(a) {
  const conn = chain.connection();
  const kp = chain.loadKeypair();
  const client = chain.signingClient(conn, kp);
  const fast = Number(a["poll-ms"] || 3000);
  console.log(`keeper ${kp.publicKey.toBase58()} watching (poll ${fast} ms near expiry)`);
  for (;;) {
    let waiting = 0;
    try { waiting = await resolvePass(conn, client, kp); } catch (e) { console.error("pass failed:", e.message); }
    if (a.once && waiting === 0) return;
    await sleep(fast);
  }
}

async function snapshot(a) {
  const conn = chain.connection();
  const client = chain.readClient(conn);
  const authority = new chain.PublicKey(a.authority || chain.loadKeypair().publicKey);
  const mine = await chain.marketsBy(client, authority);
  const now = Math.floor(Date.now() / 1000);
  const feeds = {};
  for (const s of Object.keys(FEEDS)) {
    const o = await readFeed(conn, s);
    feeds[s] = { price: o.priceStr, conf: o.confStr, publishTime: o.publishTime, account: o.account };
  }
  const markets = [];
  for (const { publicKey, account: m } of mine) {
    const name = chain.decodeName(m.name);
    const rule = parseRule(name);
    if (!rule) continue;
    const row = {
      pda: publicKey.toBase58(), marketId: m.marketId.toString(), name, rule,
      endTs: m.endTs.toNumber(), resolved: m.resolved, winningSide: m.winningSide,
      yesPrice: m.resolved ? null : chain.yesPrice(m, now), trade: `${APP_URL}/market/${m.marketId.toString()}`,
    };
    if (m.resolved) {
      try { row.verify = await verifyMarket(conn, publicKey.toBase58()); } catch (e) { row.verify = { ok: false, error: e.message }; }
      await sleep(400);
    }
    markets.push(row);
  }
  markets.sort((x, y) => y.endTs - x.endTs);
  const out = { generatedAt: now, cluster: "devnet", keeper: authority.toBase58(), feeds, markets };
  const file = path.join(__dirname, "..", "docs", "data.json");
  fs.writeFileSync(file, JSON.stringify(out, null, 2));
  console.log(`wrote ${file}: ${markets.length} markets`);
}

async function prices() {
  const conn = chain.connection();
  for (const s of Object.keys(FEEDS)) {
    const o = await readFeed(conn, s);
    console.log(`${s}/USD ${o.priceStr} ±${o.confStr}  published ${Math.floor(Date.now() / 1000) - o.publishTime}s ago  (${o.account})`);
  }
}

const cmds = { create, resolve, watch, snapshot, prices };
const a = args(process.argv.slice(2));
const fn = cmds[a._[0]];
if (!fn) { console.error(`usage: cli.cjs <${Object.keys(cmds).join("|")}> [...]`); process.exit(2); }
fn(a).catch((e) => { console.error(e); process.exit(1); });
