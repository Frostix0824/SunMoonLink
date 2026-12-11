'use strict';
// 统计 0.2-21 复测 JSONL：配对/解绑耗时分布、失败分类、是否有 >1s 的 SMLPair。
// 用法：node 0.2-21-06-stats.js <jsonl...>
const fs = require('fs');

const files = process.argv.slice(2);
const pairs = [];
const unpairs = [];
const imports = [];
const failures = [];
let cycles = 0;

for (const f of files) {
  for (const line of fs.readFileSync(f, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    let r;
    try { r = JSON.parse(line); } catch { continue; }
    if (r.phase) continue;
    cycles++;
    if (r.pair && r.pair.ms != null) pairs.push(r.pair.ms);
    if (r.peerUnpair && r.peerUnpair.ms != null) unpairs.push(r.peerUnpair.ms);
    if (r.import && r.import.ms != null) imports.push(r.import.ms);
    if (r.verdict !== 'ok') failures.push({ file: f, cycle: r.cycle, pair: r.pair, peerUnpair: r.peerUnpair, import: r.import, verdict: r.verdict });
  }
}

const pct = (arr, p) => {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)];
};
const avg = (arr) => (arr.length ? Math.round(arr.reduce((a, b) => a + b, 0) / arr.length) : null);

const report = (name, arr) => {
  if (!arr.length) return console.log(name + ': no samples');
  console.log(
    name + ': n=' + arr.length + ' avg=' + avg(arr) + 'ms p50=' + pct(arr, 50) + 'ms p95=' + pct(arr, 95) +
    'ms p99=' + pct(arr, 99) + 'ms max=' + Math.max(...arr) + 'ms min=' + Math.min(...arr) + 'ms',
  );
};

console.log('cycles=' + cycles + ' failures=' + failures.length);
report('pair', pairs);
report('unpair', unpairs);
report('import', imports);
const over1s = pairs.filter((v) => v > 1000).length + unpairs.filter((v) => v > 1000).length;
console.log('over_1s=' + over1s);
if (failures.length) console.log(JSON.stringify(failures.slice(0, 10), null, 1));