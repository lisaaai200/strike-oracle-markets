const { TransactionInstruction } = require("@solana/web3.js");
const { MEMO_PROGRAM } = require("./config.cjs");

const PREFIX = "strike:v1 ";

function memoIx(obj) {
  return new TransactionInstruction({ programId: MEMO_PROGRAM, keys: [], data: Buffer.from(PREFIX + JSON.stringify(obj)) });
}

/** Pull our memo out of a parsed transaction's log messages. */
function memoFromLogs(logs = []) {
  for (const l of logs) {
    const i = l.indexOf(PREFIX);
    if (l.startsWith("Program log: Memo") && i >= 0) {
      let s = l.slice(i + PREFIX.length);
      s = s.replace(/"$/, "").replace(/\\"/g, '"');
      return JSON.parse(s);
    }
  }
  return null;
}

module.exports = { memoIx, memoFromLogs, PREFIX };
