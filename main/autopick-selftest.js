'use strict';

/**
 * 0.3-04 第三刀：AUTOPICK 降档判据的单测（不用 Electron，直接 node 跑）。
 *
 * 跑法：  node main/autopick-selftest.js
 *        node main/autopick-selftest.js --file=main/index.js.bak-20261213-2025   # 拿修前版本跑同一份用例做对比
 *
 * 关键点：**函数体是从 main/index.js 里按原文切出来的**，不是抄一份副本——
 * 这样测的就是线上真正在跑的那段代码（含 mount 里「手动档不介入」那段分支）。
 */

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const R = (p) => path.join(__dirname, p);
const argvFile = (process.argv.find((a) => a.startsWith('--file=')) || '').slice(7);
const SRC_PATH = R(argvFile || 'index.js');
const text = fs.readFileSync(SRC_PATH, 'utf8');

function slice(startMarker, endMarker) {
  const i = text.indexOf(startMarker);
  if (i < 0) throw new Error(`切不出起点: ${startMarker}`);
  const j = text.indexOf(endMarker, i + startMarker.length);
  if (j < 0) throw new Error(`切不出终点: ${endMarker}`);
  return text.slice(i, j);
}

const bwSrc = slice('const BW_TIERS = [', 'function stopStatusWatch(');
const tmpUserData = fs.mkdtempSync(path.join(os.tmpdir(), 'sml-bw-'));
const stubApp = { getPath: () => tmpUserData };
const logs = [];
const build = (src) => new Function('fs', 'path', 'app', 'appLog', 'writeRenderLog', src +
  '\nreturn { BW_TIERS, DAMAGE_THRESHOLD, HINT_DAMAGE, VSTAT_WIN_MS, bwMedian, bwKeyOf, bwNearestTier, bwLargestTierLE, bwSmallestTierGE, loadBwHistory, saveBwHistory, pickAutoBitrate, recordBwHistory, splitVstatWindows };');
const api = build(bwSrc)(fs, path, stubApp, () => {}, (s) => logs.push(s));

const { BW_TIERS, DAMAGE_THRESHOLD, HINT_DAMAGE, VSTAT_WIN_MS, pickAutoBitrate, recordBwHistory, bwKeyOf, loadBwHistory, splitVstatWindows } = api;
const KEY = bwKeyOf('10.126.126.22', 1280, 720, 60);
const H = (rows) => ({ version: 1, entries: { [KEY]: rows } });

let pass = 0;
let fail = 0;
function check(name, cond, detail) {
  if (cond) { pass++; console.log(`PASS  ${name}${detail ? '  ' + detail : ''}`); }
  else { fail++; console.log(`FAIL  ${name}${detail ? '  ' + detail : ''}`); }
}
function pick(rows) {
  return pickAutoBitrate({ host: '10.126.126.22', width: 1280, height: 720, fps: 60, history: H(rows) });
}
function clearHist() {
  try { fs.unlinkSync(path.join(tmpUserData, 'bw-autopick-history.json')); } catch { /* 首次没有文件 */ }
}
/* 真机 6 个满窗（0.3-17 evidence 逐字） */
const REAL_FULL = [
  { asked: 20000, recv: 1044, req: 14988, au: 602, fr: 601, mx: 0, lost: 0, damage: 0 },
  { asked: 20000, recv: 998, req: 14988, au: 599, fr: 599, mx: 0, lost: 0, damage: 0 },
  { asked: 20000, recv: 876, req: 14988, au: 602, fr: 602, mx: 0, lost: 0, damage: 0 },
  { asked: 20000, recv: 1010, req: 14988, au: 601, fr: 601, mx: 0, lost: 0, damage: 0 },
  { asked: 20000, recv: 874, req: 14988, au: 600, fr: 600, mx: 0, lost: 0, damage: 0 },
  { asked: 20000, recv: 997, req: 14988, au: 600, fr: 600, mx: 0, lost: 0, damage: 0 }
];

console.log(`被测源码: ${SRC_PATH}`);
console.log(`DAMAGE_THRESHOLD=${DAMAGE_THRESHOLD} HINT_DAMAGE=${HINT_DAMAGE} VSTAT_WIN_MS=${VSTAT_WIN_MS}`);
console.log('--- 选档判据（判据只看受损率，阈值 >= 15%）---');

// 1. 无历史 → 默认 10M
{
  const p = pickAutoBitrate({ host: '10.126.126.22', width: 1280, height: 720, fps: 60, history: { version: 1, entries: {} } });
  check('1 无历史→默认 10M', p.chosen === 10000 && p.reason === 'no_history_default_10M', `chosen=${p.chosen} reason=${p.reason}`);
}

// 2. 满帧流（真机 6 窗，fr≈au、recv 小）→ 保持原档
{
  const p = pick(REAL_FULL);
  check('2 满帧流→保持 20000', p.chosen === 20000 && p.reason === 'healthy_keep=20000' && p.damage === 0,
    `chosen=${p.chosen} reason=${p.reason} damage=${p.damage}`);
}

// 3. 【必含】lost=1 不降：丢 1 帧是瞬时抖动，(600+1-599)/(601)=0.003
{
  const p = pick([{ asked: 20000, recv: 2000, req: 14988, au: 600, fr: 599, mx: 0, lost: 1, damage: 0.003 }]);
  check('3 lost=1 不降（0.3% 远不到 15%）', p.chosen === 20000 && p.reason === 'healthy_keep=20000',
    `damage=${p.damage} chosen=${p.chosen} reason=${p.reason}`);
}

// 4. 【必含】damage 恰好 0.15 → 降一档（>= 含等于）
{
  const p = pick([{ asked: 20000, recv: 3000, req: 14988, au: 600, fr: 510, mx: 0, lost: 0, damage: 0.15 }]);
  check('4 damage 恰好 0.15→降一档（>= 含等于）', p.chosen === 10000 && p.reason === 'damage>=0.15_step_down_from=20000',
    `damage=${p.damage} chosen=${p.chosen} reason=${p.reason}`);
}

// 5. 恰好差一点点 0.149 → 不降（边界另一侧，证明不是"差不多就降"）
{
  const p = pick([{ asked: 20000, recv: 3000, req: 14988, au: 600, fr: 511, mx: 0, lost: 0, damage: 0.149 }]);
  check('5 damage 0.149→不降（边界另一侧）', p.chosen === 20000, `damage=${p.damage} chosen=${p.chosen} reason=${p.reason}`);
}

// 6. 真丢包 16.7%（au=600 fr=500 → (600-500)/600=0.1667）→ 降一档
{
  const p = pick([{ asked: 20000, recv: 2500, req: 14988, au: 600, fr: 500, mx: 0, lost: 0, damage: 0.167 }]);
  check('6 受损 16.7%→降一档到 10000', p.chosen === 10000 && p.reason === 'damage>=0.15_step_down_from=20000',
    `damage=${p.damage} chosen=${p.chosen} reason=${p.reason}`);
}

// 7. 已经在最低档还受损 → 停在最低档，不落 0
{
  const p = pick([{ asked: 2000, recv: 1800, req: 2000, au: 600, fr: 500, mx: 0, lost: 0, damage: 0.167 }]);
  check('7 最低档受损→停在 2000 不落 0', p.chosen === 2000 && p.reason === 'damage>=0.15_at_floor=2000', `chosen=${p.chosen} reason=${p.reason}`);
}

// 8. 一次只降一档（不是按比例连降）：40000 受损 → 20000，不是 2000
{
  const p = pick([{ asked: 40000, recv: 9000, req: 32500, au: 600, fr: 480, mx: 0, lost: 0, damage: 0.2 }]);
  check('8 一档一档降（40000→20000）', p.chosen === 20000, `chosen=${p.chosen} reason=${p.reason}`);
}

// 9. 老记录（只有 damage，没有 lost）0.001 → 不再因为"有一点受损"就降
{
  const p = pick([{ recv: 1176, req: 14988, ratio: 0.078, damage: 0.001 }, { recv: 1152, req: 14988, ratio: 0.077, damage: 0.001 }]);
  check('9 老记录 0.001→保持 20000', p.askedTier === 20000 && p.chosen === 20000, `askedTier=${p.askedTier} chosen=${p.chosen} reason=${p.reason}`);
}

// 10. 老记录连 damage 都没有 → 没证据就不降
{
  const p = pick([{ recv: 4300, req: 5388, ratio: 0.8 }]);
  check('10 老记录无 damage→不降（askedTier=10000）', p.askedTier === 10000 && p.chosen === 10000 && p.reason === 'no_damage_keep=10000',
    `askedTier=${p.askedTier} chosen=${p.chosen} reason=${p.reason}`);
}

// 11. 历史里没有请求值（离线回放 req=0）→ 回默认 10M
{
  const p = pick([{ asked: 0, recv: 1573, req: 0, au: 601, fr: 584, mx: 0, lost: 0, damage: 0.03 }]);
  check('11 无请求值→默认 10M', p.chosen === 10000 && p.reason === 'no_asked_tier_default_10M', `chosen=${p.chosen} reason=${p.reason}`);
}

// 12. 两处门槛同一个常量、同一个式子（0.3-15 提示 vs 自动档降档）
{
  check('12 降档阈值与提示阈值同一个常量 0.15', DAMAGE_THRESHOLD === 0.15 && HINT_DAMAGE === DAMAGE_THRESHOLD,
    `DAMAGE_THRESHOLD=${DAMAGE_THRESHOLD} HINT_DAMAGE=${HINT_DAMAGE}`);
}

console.log('--- 半窗（窗口时长 < 80% 整窗）：不进历史、不参与判定 ---');

// 13. 【必含】half_window_skip：2 个满窗 + 1 个 4.2s 半窗（lost=3）
{
  clearHist();
  logs.length = 0;
  const t0 = 1000000;
  const rows = [
    { recv: 3000, req: 14988, au: 600, fr: 600, mx: 0, lost: 0, at: t0 + 10000 },
    { recv: 3000, req: 14988, au: 600, fr: 600, mx: 0, lost: 0, at: t0 + 20000 },
    { recv: 2500, req: 14988, au: 300, fr: 297, mx: 0, lost: 3, at: t0 + 24200 }  // 关标签：4.2 s 的半窗
  ];
  recordBwHistory({ readySeen: true, bwKey: KEY, opts: { bitrate: 10000 }, vstats: rows, vstatStartAt: t0 });
  const saved = loadBwHistory();
  const rec = (saved.entries[KEY] || [])[0] || {};
  const skipLine = logs.find((l) => l.includes('reason=partial_window')) || '';
  check('13 half_window_skip：落盘的那条里没有 lost=3', !!rec && rec.lost === 0 && rec.damage === 0,
    `历史行 lost=${rec.lost} damage=${rec.damage}`);
  check('14 half_window_skip：日志打 history-skip reason=partial_window', /history-skip reason=partial_window/.test(skipLine) && /win_ms=4200/.test(skipLine),
    `log="${skipLine}"`);
  const p = pickAutoBitrate({ host: '10.126.126.22', width: 1280, height: 720, fps: 60, history: saved });
  check('15 半窗之后下一场不降档', p.chosen === 10000 && p.reason === 'healthy_keep=10000', `chosen=${p.chosen} reason=${p.reason} damage=${p.damage}`);
}

// 16. 整场只有一个半窗（会话不足一个完整窗口）→ 不写历史，宁可少一条
{
  clearHist();
  logs.length = 0;
  const t0 = 1000000;
  recordBwHistory({ readySeen: true, bwKey: KEY, opts: { bitrate: 10000 }, vstats: [{ recv: 2500, req: 14988, au: 300, fr: 297, mx: 0, lost: 3, at: t0 + 4200 }], vstatStartAt: t0 });
  const saved = loadBwHistory();
  check('16 只有半窗→不落盘（entries 为空）', !(saved.entries[KEY] || []).length && logs.some((l) => l.includes('reason=partial_window')),
    `entries=${(saved.entries[KEY] || []).length} log=${logs.filter((l) => l.includes('history-skip')).join(' | ')}`);
}

// 17. 全是满窗（每窗 10s）→ 照常落盘，一条历史不多不少
{
  clearHist();
  logs.length = 0;
  const t0 = 1000000;
  const rows = REAL_FULL.map((r, i) => ({ ...r, at: t0 + 10000 * (i + 1) }));
  recordBwHistory({ readySeen: true, bwKey: KEY, opts: { bitrate: 20000 }, vstats: rows, vstatStartAt: t0 });
  const saved = loadBwHistory();
  check('17 全满窗→正常落盘且无 skip 行', (saved.entries[KEY] || []).length === 1 && !logs.some((l) => l.includes('partial_window')),
    `n=${(saved.entries[KEY] || []).length} log=${logs.filter((l) => l.includes('history-saved')).join(' | ')}`);
}

// 18. 老样本没有 at（0.3-17 那批落盘行）→ 当完整窗口，不许被误杀
{
  const sp = splitVstatWindows({ vstatStartAt: 1000000 }, [{ recv: 1044, req: 14988, au: 602, fr: 601, lost: 0 }]);
  check('18 无 at 的老样本→当完整窗口', sp.usable.length === 1 && sp.partial.length === 0, `usable=${sp.usable.length} partial=${sp.partial.length}`);
}

console.log('--- 手动档红线 + 起播只选一次（mount 里的真实分支，原文切出来跑）---');
{
  const mountSrc = slice('const totalKbps = Number(opts.bitrateTotal || 0);', '/* 0.2-23：本机记录过');
  let pickCalls = 0;
  const runMount = new Function('opts', 'vw', 'vh', 'fps', 'host', 'key', 'args', 'bwKeyOf', 'pickAutoBitrate', 'loadBwHistory', 'writeRenderLog',
    `${mountSrc}\nreturn { bitrate, share };`);
  const countingPick = (a) => { pickCalls++; return pickAutoBitrate(a); };
  const runManual = (b) => {
    const args = [];
    const out = runMount({ bitrate: b, width: 1280, height: 720, fps: 60 }, 1280, 720, 60, '10.126.126.22', 'k', args, bwKeyOf, countingPick, loadBwHistory, (s) => logs.push(s));
    return { out, args, log: logs[logs.length - 1] || '' };
  };
  logs.length = 0;
  const m20 = runManual(20000);
  check('19 手动 20M→skipped=manual 且 --bitrate 20000 原样',
    m20.log.startsWith('AUTOPICK skipped=manual') && m20.out.bitrate === 20000 && m20.args.join(' ') === '--bitrate 20000',
    `log="${m20.log}" args="${m20.args.join(' ')}"`);
  logs.length = 0;
  const m40 = runManual(40000);
  check('20 手动 40M→原样透传，不被封顶',
    m40.log.startsWith('AUTOPICK skipped=manual') && m40.out.bitrate === 40000 && m40.args.join(' ') === '--bitrate 40000',
    `log="${m40.log}" args="${m40.args.join(' ')}"`);
  check('21 手动档一次都没调选档函数', pickCalls === 0, `pickCalls=${pickCalls}`);

  logs.length = 0;
  pickCalls = 0;
  const args = [];
  const auto = runMount({ width: 1280, height: 720, fps: 60 }, 1280, 720, 60, '10.126.126.22', 'k', args, bwKeyOf, countingPick, loadBwHistory, (s) => logs.push(s));
  check('22 自动档起播只选一次（pickCalls===1）', pickCalls === 1 && auto.bitrate > 0, `pickCalls=${pickCalls} bitrate=${auto.bitrate}`);
}

console.log(`\n结果: ${pass} 过 / ${fail} 败 / 共 ${pass + fail} 项`);
process.exit(fail ? 1 : 0);
