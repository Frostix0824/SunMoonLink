'use strict';

/**
 * 0.3-15 T2/T3 单测：超发提示的触发判据（不用 Electron，直接 node 跑）。
 *
 * 跑法：  node main/bitrate-hint-selftest.js
 *
 * 关键点：**函数体是从 main/index.js 里按原文切出来的**（HINT_* 常量 + vstatDamage + noteVstatDamage），
 * 测的是线上真正在跑的那段判定，不是另写一份副本。
 * 判据只有一条式子：受损率 = (au + mx + lost − fr) / (au + mx + lost)；这里同时确认——
 *   · 干净流 / 手动 40M + 干净链路 / 全 -1 无样本行 → 一次都不发事件；
 *   · 合并流（mx>0，受损率 ~47%）→ 第 3 个窗口起发一次，120 秒冷却内不再发；
 *   · 全屏期间命中只发 deferred 事件、不消耗冷却，退出全屏补一次、不连弹；
 *   · 整个过程没有一行代码碰 bitrate。
 */

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const text = fs.readFileSync(path.join(__dirname, 'index.js'), 'utf8');
function slice(startMarker, endMarker) {
  const i = text.indexOf(startMarker);
  if (i < 0) throw new Error(`切不出起点: ${startMarker}`);
  const j = text.indexOf(endMarker, i + startMarker.length);
  if (j < 0) throw new Error(`切不出终点: ${endMarker}`);
  return text.slice(i, j);
}

// 切出 bwMedian（HINT 判据里算中位数要用）+ 0.3-15 那一段
// 0.3-04 第三刀起，HINT_DAMAGE 引用 DAMAGE_THRESHOLD，所以阈值常量也一起切进来
const constSrc = slice('const DAMAGE_THRESHOLD = 0.15;', 'function bwMedian(nums) {');
const bwMedianSrc = slice('function bwMedian(nums) {', 'function bwLargestTierLE(');
const hintSrc = slice('const HINT_WIN_MS = 60000;', 'function stopStatusWatch(');

const sent = [];
const logs = [];
const stubWindow = { isDestroyed: () => false, webContents: { send: (ch, p) => sent.push({ ch, p }) } };
const api = new Function('mainWindow', 'writeRenderLog', 'bwMedian', 'fs', 'path', 'app', `${constSrc}\n${bwMedianSrc}\n${hintSrc}\n` +
  'return { vstatDamage, noteVstatDamage, HINT_WIN_MS, HINT_MIN_WINDOWS, HINT_DAMAGE, DAMAGE_THRESHOLD, HINT_COOLDOWN_MS };'
)(stubWindow, (s) => logs.push(s), new Function('return ' + bwMedianSrc.slice(0, -1))(), fs, path, { getPath: () => os.tmpdir() });

const { vstatDamage, noteVstatDamage, HINT_DAMAGE, DAMAGE_THRESHOLD, HINT_COOLDOWN_MS } = api;

let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { pass++; console.log(`PASS  ${name}${detail ? '  ' + detail : ''}`); }
  else { fail++; console.log(`FAIL  ${name}${detail ? '  ' + detail : ''}`); }
}

// 假时钟：noteVstatDamage 用的是 Date.now()，这里直接接管，模拟 10 秒一行的窗口节奏
let fakeNow = 0;
const realNow = Date.now;
Date.now = () => fakeNow;

const row = (au, fr, mx, lost = 0) => ({ au, fr, mx, lost });
function feed(sess, rows, stepMs = 10000) {
  for (const r of rows) {
    fakeNow += stepMs;
    noteVstatDamage(sess, r);
  }
}

console.log('--- 0. 单窗口受损率式子（v2，三条校验逐条套）---');
{
  const a = row(601, 601, 0, 0);      // a) 干净流（稳态）
  const b = row(541, 526, 0, 60);     // b) 丢包流（每 10 个 AU 丢 1 个）
  const c = row(601, 590, 525, 0);    // c) 合并流（每个 AU 装 2 个画面）
  const d0 = vstatDamage(a), d1 = vstatDamage(b), d2 = vstatDamage(c);
  check('0a 干净流 au=601 fr=601 mx=0 lost=0 → 0.000', d0 === 0, `damage=${d0}`);
  check('0b 丢包流 au=541 fr=526 mx=0 lost=60 → 75/601 = 12.5%',
    Math.abs(d1 - 75 / 601) < 1e-9, `damage=${d1.toFixed(4)}`);
  check('0c 合并流 au=601 fr=590 mx=525 lost=0 → 536/1126 = 47.6%',
    Math.abs(d2 - 536 / 1126) < 1e-9, `damage=${d2.toFixed(4)}`);
  check('0d 无样本(mx=-1) → null', vstatDamage(row(600, 600, -1)) === null);
  check('0e 缺字段(老格式) → null', vstatDamage({ recv: 998, req: 14988 }) === null);
  console.log(`      退化式：mx=0、lost=0 时 = (au−fr)/au；干净流首窗 (601-584)/601 = ${vstatDamage(row(601, 584, 0, 0)).toFixed(4)}（启动期解码流水线，不是丢帧）`);
}

console.log('--- 1. b) 干净流 60 秒 → 一次都不弹 ---');
{
  sent.length = 0; logs.length = 0; fakeNow = 0;
  const sess = { key: 'tab1' };
  feed(sess, [row(601, 584, 0), row(601, 601, 0), row(601, 601, 0), row(600, 600, 0), row(601, 601, 0), row(601, 601, 0)]);
  check('1 干净流 6 个窗口 0 次事件', sent.length === 0, `sent=${sent.length} logs=${JSON.stringify(logs)}`);
}

console.log('--- 2. c) 手动 40M + 干净链路 → 不弹（判据里根本不看码率档位）---');
{
  sent.length = 0; logs.length = 0; fakeNow = 0;
  // sess.opts.bitrate=40000 只是把它挂在路上，判定函数不读它
  const sess = { key: 'tab1', opts: { bitrate: 40000 } };
  feed(sess, [row(604, 603, 0), row(600, 600, 0), row(600, 600, 0), row(601, 601, 0), row(600, 600, 0), row(600, 600, 0)]);
  check('2 手动 40M 干净流 0 次事件', sent.length === 0, `sent=${sent.length} opts.bitrate=${sess.opts.bitrate}`);

  // 2b) 手动档拉不动时同样要提示：40M 挂在路上、受损率高位 → 照样弹（提示是给手动档兜底的手段）
  sent.length = 0; fakeNow = 0;
  const sess2 = { key: 'tab1', opts: { bitrate: 40000 } };
  feed(sess2, [row(601, 590, 525), row(601, 590, 525), row(601, 590, 525)]);
  check('2b 手动 40M + 受损流同样弹（只提示，不改手动档）',
    sent.length === 1 && sess2.opts.bitrate === 40000 && sent[0].p.damageMed > 0.4,
    `sent=${sent.length} bitrate=${sess2.opts.bitrate} damageMed=${sent[0] && sent[0].p.damageMed}`);
}

console.log('--- 3. d) 全 -1 无样本行 → 不弹 ---');
{
  sent.length = 0; logs.length = 0; fakeNow = 0;
  const sess = { key: 'tab1' };
  feed(sess, [row(600, 600, -1), row(601, 601, -1), row(600, 600, -1), row(600, 600, -1), row(600, 600, -1), row(600, 600, -1)]);
  check('3 全 -1 六行 0 次事件', sent.length === 0 && (sess.dmgWindows || []).length === 0, `sent=${sent.length} windows=${(sess.dmgWindows || []).length}`);
}

console.log('--- 4. a) 合并流（受损率 ~47%）→ 3 个窗口后弹一次，120 秒内不重复 ---');
{
  sent.length = 0; logs.length = 0; fakeNow = 0;
  const sess = { key: 'tab1' };
  const merged = row(601, 590, 525);
  feed(sess, [merged, merged, merged]);
  const first = sent[0] && sent[0].p;
  check('4a 第 3 个窗口发出 1 次事件', sent.length === 1 && first && first.windows === 3,
    `sent=${sent.length} payload=${JSON.stringify(first)}`);
  check('4b 事件里带的是受损率中位数 ~0.476', first && Math.abs(first.damageMed - 0.476) < 0.001,
    `damageMed=${first && first.damageMed}`);
  feed(sess, [merged, merged, merged]);   // 30 秒后再来三个高峰窗口
  check('4c 120 秒冷却内不再弹', sent.length === 1 && logs.some((l) => l.includes('BW-HINT skip=cooldown')),
    `sent=${sent.length} logs=${JSON.stringify(logs.slice(-2))}`);
  fakeNow += 130000;                      // 冷却过后再来三个高峰窗口
  feed(sess, [merged, merged, merged]);
  check('4d 冷却过后可以再弹', sent.length === 2, `sent=${sent.length}`);
}

console.log('--- 5. 边界：阈值 15% 是「≥」；丢包现在进分母（v2）---');
{
  sent.length = 0; fakeNow = 0;
  const sess = { key: 'tab1' };
  feed(sess, [row(600, 510, 0), row(600, 510, 0), row(600, 510, 0)]);  // 15.0% 整
  check('5a 恰好 15% 按「≥」触发', sent.length === 1, `sent=${sent.length} damage=${((600 - 510) / 600).toFixed(3)}`);

  sent.length = 0; fakeNow = 0;
  const sess2 = { key: 'tab2' };
  feed(sess2, [row(600, 511, 0), row(600, 511, 0), row(600, 511, 0)]);  // 14.83%
  check('5b 14.8% 不触发', sent.length === 0, `sent=${sent.length}`);

  // 回放 b 情形：每 10 个 AU 丢 1 个（lost=60），v2 算出 75/601 = 12.5%，仍在 15% 线下
  sent.length = 0; fakeNow = 0;
  const sess3 = { key: 'tab3' };
  const dropRow = row(541, 526, 0, 60);
  feed(sess3, [dropRow, dropRow, dropRow]);
  check('5c 丢包 10%（实际算出 12.5%）不触发，且不为凑阈值改公式', sent.length === 0,
    `sent=${sent.length} damage=${vstatDamage(dropRow).toFixed(3)} 阈值=${HINT_DAMAGE}`);

  // 丢到 v2 真的越线：lost=100（约 16.7% 的 AU 被丢）→ (501+100−486)/601 = 19.1%
  sent.length = 0; fakeNow = 0;
  const sess4 = { key: 'tab4' };
  const heavy = row(501, 486, 0, 100);
  feed(sess4, [heavy, heavy, heavy]);
  check('5d 丢包越线（19.1%）会触发——lost 确实进了分母', sent.length === 1,
    `sent=${sent.length} damage=${vstatDamage(heavy).toFixed(3)}`);
}

console.log('--- 6. 全程没有任何改码率的动作 ---');
{
  const hintText = hintSrc;
  check('6a 判定段不出现 bitrate/--bitrate 赋值', !/\bbitrate\s*=|\bopts\.bitrate\s*=|push\(['"]--bitrate/.test(hintText));
  check('6b 判定段不调度重挂/重连', !/doMount|reconnectSession|stopSession|render:mount/.test(hintText));
  check('6c 判定段只发一个只读事件', sent.every((s) => s.ch === 'render:bitrate-hint') && typeof HINT_DAMAGE === 'number');
  console.log(`      cooldown=${HINT_COOLDOWN_MS}ms 事件通道=${[...new Set(sent.map((s) => s.ch))].join(',')}`);
}

console.log('--- 8. S1.3 全屏：命中也只留 pending，退全屏补一次、不连弹 ---');
{
  sent.length = 0; logs.length = 0; fakeNow = 0;
  const sess = { key: 'tab1', hintFs: true };
  const merged = row(601, 590, 525);
  feed(sess, [merged, merged, merged]);
  const first = sent[0] && sent[0].p;
  check('8a 全屏命中 → 事件标 deferred、留 pending、不消耗 120 秒冷却',
    sent.length === 1 && first && first.deferred === true && sess.hintPending === true && !sess.hintAt,
    `sent=${sent.length} payload=${JSON.stringify(first)} pending=${sess.hintPending} hintAt=${sess.hintAt}`);
  feed(sess, [merged, merged, merged]);
  check('8b 全屏期间只留一个 pending，不重复推', sent.length === 1 && sess.hintPending === true,
    `sent=${sent.length} logs=${JSON.stringify(logs.slice(-2))}`);

  // 界面退出全屏：主进程 render:hint-fullscreen 走的就是这两步（清 pending + 记一次 hintAt）
  sess.hintFs = false; sess.hintPending = false; sess.hintAt = fakeNow;
  sent.length = 0; logs.length = 0;
  feed(sess, [merged, merged, merged]);   // 退出后 30 秒内又一轮高受损窗口
  check('8c 退全屏后同一会话不再连弹（冷却内被挡）',
    sent.length === 0 && logs.some((l) => l.includes('skip=cooldown')),
    `sent=${sent.length} logs=${JSON.stringify(logs.slice(-1))}`);
}

console.log('--- 7. T1.3 回归：VSTAT 尾部长了 mx，采集与 AUTOPICK 还能正常取数 ---');
{
  // 把线上真正那一段抓取代码按原文切出来跑（前缀正则 + 尾字段正则 + mx）
  const capSrc = (() => {
    const i = text.indexOf('const vm = /^VSTAT recv=');
    const j = text.indexOf('noteVstatDamage(sess, row);', i);
    if (i < 0 || j < 0) throw new Error('切不出 VSTAT 抓取段');
    // 原文是 `if (vm) { ... }` 里的一段：这里补上 return + 收口，跑完仍取出这一行
    return text.slice(i, j) + 'noteVstatDamage(sess, row);\n          return row;\n        }';
  })();
  const parse = new Function('line', 'sess', 'noteVstatDamage', capSrc);
  const sess = { vstats: [] };

  const newLine = 'VSTAT recv=1565 req=14988 err=0 gap=19 ses=1 host=2.1/-1.0/1.1 dec=0.1/0.2/0.3 q=1.3/2.1/2.4 au=601 fr=590 mg=525 lost=0 mx=525';
  const r1 = parse(newLine, sess, () => {});
  check('7a 新行：recv/au/fr/mg/lost/mx 全部取到',
    r1.recv === 1565 && r1.req === 14988 && r1.ses === 1 && r1.au === 601 && r1.fr === 590 && r1.lost === 0 && r1.mx === 525,
    JSON.stringify(r1));

  const oldLine = 'VSTAT recv=1044 req=14988 err=0 gap=38 ses=1 host=2.1/-1.0/1.1 dec=0.1/0.2/0.3 q=1.3/2.1/2.4 au=602 fr=601 mg=0 lost=0';
  const r2 = parse(oldLine, sess, () => {});
  check('7b 老行（无 mx）：前缀与 au/fr/mg/lost 照旧，mx=undefined 不硬猜',
    r2.recv === 1044 && r2.au === 602 && r2.fr === 601 && r2.mg === 0 && r2.lost === 0 && r2.mx === undefined,
    JSON.stringify(r2));

  check('7c 老行不进提示序列（没有 mx 就是没样本）', vstatDamage(r2) === null);
  check('7d 抓取段没被 mx 改动（仍是 2 条既有正则 + 1 条新正则）',
    (capSrc.match(/\.exec\(line\)/g) || []).length === 3, `regex=${(capSrc.match(/\.exec\(line\)/g) || []).length}`);
  console.log(`      AUTOPICK 取数/选档回归另跑：node main/autopick-selftest.js（0.3-04 第三刀起 22 项），见 docs/0.3-04-autopick-evidence/`);
}

Date.now = realNow;
console.log(`\n结果: ${pass} 过 / ${fail} 败 / 共 ${pass + fail} 项`);
process.exit(fail ? 1 : 0);
