'use strict';

/**
 * 0.3-21 S1.1：锁住「同一个 session 只落一条历史」。
 *
 * 跑法： node main/history-idem-selftest.js
 *
 * 和 autopick-selftest 一样，被测函数是从 main/index.js 原文切出来的
 * （从 `const BW_TIERS = [` 到 `function stopStatusWatch(`，含 recordBwHistory），
 * 不是抄一份副本——测的就是线上那段代码。
 *
 * 背景：写给历史的路径有两条（stopSession 里的主动停、proc exit 的自然结束），
 * 正常不会同时命中；但只要有一处漏判，同一场就会被记两遍，3 条历史里两条同场重复，
 * AUTOPICK 的样本就被自己稀释了。所以用标记锁住，并且用单测钉死。
 */

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const R = (p) => path.join(__dirname, p);
const text = fs.readFileSync(R('index.js'), 'utf8');
const i = text.indexOf('const BW_TIERS = [');
const j = text.indexOf('function stopStatusWatch(', i);
if (i < 0 || j < 0) throw new Error('切不出 recordBwHistory 所在段落');
const bwSrc = text.slice(i, j);

const tmpUserData = fs.mkdtempSync(path.join(os.tmpdir(), 'sml-hist-'));
const stubApp = { getPath: () => tmpUserData };
const logs = [];
const api = new Function('fs', 'path', 'app', 'appLog', 'writeRenderLog', bwSrc +
  '\nreturn { bwKeyOf, loadBwHistory, saveBwHistory, recordBwHistory };')
  (fs, path, stubApp, () => {}, (s) => logs.push(s));

const { bwKeyOf, loadBwHistory, recordBwHistory } = api;
const KEY = bwKeyOf('10.126.126.22', 1920, 1080, 60);

let pass = 0;
let fail = 0;
function check(name, cond, detail) {
  if (cond) { pass++; console.log(`PASS  ${name}${detail ? '  ' + detail : ''}`); }
  else { fail++; console.log(`FAIL  ${name}${detail ? '  ' + detail : ''}`); }
}
const mkSess = (extra) => Object.assign({
  bwKey: KEY,
  readySeen: true,
  opts: { bitrate: 10000 },
  vstats: [
    { recv: 8000, req: 7000, au: 601, fr: 601, mx: 0, lost: 0 },
    { recv: 8100, req: 7000, au: 600, fr: 600, mx: 0, lost: 0 }
  ]
}, extra || {});
const savedLines = () => logs.filter((l) => l.includes('history-saved')).length;
const skippedLines = () => logs.filter((l) => l.includes('already_recorded')).length;
const rows = () => (loadBwHistory().entries[KEY] || []);

console.log('--- 同场幂等 ---');

// 1 同一 session 被两条路径各调一次（模拟 stopSession + exit 都跑）
{
  const s = mkSess();
  recordBwHistory(s);            // 路径一：用户在关标签
  recordBwHistory(s);            // 路径二：进程随后退出
  recordBwHistory(s);            // 再来一次也不许写
  check('1 同场只写一条', savedLines() === 1 && rows().length === 1,
    `saved=${savedLines()} rows=${rows().length}`);
  check('2 后两次被标记拦住并留日志', skippedLines() === 2, `skip=${skippedLines()}`);
}

// 3 换一场（新 session 对象、同一 key）应该正常再记一条
{
  const before = rows().length;
  const s2 = mkSess();
  recordBwHistory(s2);
  check('3 新会话照常记一条', rows().length === before + 1 && savedLines() === 2,
    `rows=${rows().length} saved=${savedLines()}`);
}

// 4 没出首帧 / 没 VSTAT 的场次即使被调两次也不该写
{
  const before = rows().length;
  const s3 = mkSess({ readySeen: false });
  recordBwHistory(s3);
  recordBwHistory(s3);
  check('4 未出首帧不写历史', rows().length === before, `rows=${rows().length}`);
  const s4 = mkSess({ vstats: [] });
  recordBwHistory(s4);
  recordBwHistory(s4);
  check('5 无 VSTAT 不写历史', rows().length === before, `rows=${rows().length}`);
  check('6 跳过不占幂等标记', !s4.bwHistoryWritten, `flag=${!!s4.bwHistoryWritten}`);
}

// 7 退化 key 跳过，也不占标记
{
  const s5 = mkSess({ bwKey: '10.126.126.22|0x0@0' });
  recordBwHistory(s5);
  const msgs = logs.filter((l) => l.includes('degenerate_key')).length;
  check('7 退化 key 丢弃', msgs >= 1 && !s5.bwHistoryWritten, `degenerate=${msgs}`);
}

// 8 只留 3 条：连记 5 场，历史上限仍然是 3
{
  for (let k = 0; k < 5; k++) recordBwHistory(mkSess());
  check('8 历史只留 3 条', rows().length === 3, `rows=${rows().length}`);
}

console.log(`\n结果: ${pass} 过 / ${fail} 败 / 共 ${pass + fail} 项`);
console.log(`历史文件: ${path.join(tmpUserData, 'bw-autopick-history.json')}`);
process.exit(fail ? 1 : 0);
