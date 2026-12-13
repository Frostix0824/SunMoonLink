'use strict';

/**
 * 0.3-20 T04.1：AUTOPICK 选档判据纯函数单测（不用 Electron，直接 node 跑）。
 *
 * 跑法：  node main/autopick-selftest.js
 *        node main/autopick-selftest.js --file=main/index.js.bak-20261213-0320   # 拿旧版跑同一份历史做对比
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

// ---- 从源码里切出 0.3-02b/0.3-20 那一段纯函数，喂给桩件运行 ----
const bwSrc = slice('const BW_TIERS = [', 'function stopStatusWatch(');
const tmpUserData = fs.mkdtempSync(path.join(os.tmpdir(), 'sml-bw-'));
const stubApp = { getPath: () => tmpUserData };
const logs = [];
const build = (src) => new Function('fs', 'path', 'app', 'appLog', 'writeRenderLog', src +
  '\nreturn { BW_TIERS, bwMedian, bwKeyOf, bwNearestTier, bwLargestTierLE, bwSmallestTierGE, loadBwHistory, saveBwHistory, pickAutoBitrate, recordBwHistory };');
const api = build(bwSrc)(fs, path, stubApp, () => {}, (s) => logs.push(s));

const { BW_TIERS, pickAutoBitrate, recordBwHistory, bwKeyOf, loadBwHistory } = api;
const KEY = bwKeyOf('10.126.126.22', 1280, 720, 60);
const H = (rows) => ({ version: 1, entries: { [KEY]: rows } });

// 真机样本（docs/0.3-17-evidence 的 6 行 VSTAT，逐字）：recv 与 fr/lost 都取真值
const REAL_0317 = [
  { asked: 20000, recv: 1044, req: 14988, au: 602, fr: 601, mg: 0, lost: 0, damage: 0 },
  { asked: 20000, recv: 998, req: 14988, au: 599, fr: 599, mg: 0, lost: 0, damage: 0 },
  { asked: 20000, recv: 876, req: 14988, au: 602, fr: 602, mg: 0, lost: 0, damage: 0 },
  { asked: 20000, recv: 1010, req: 14988, au: 601, fr: 601, mg: 0, lost: 0, damage: 0 },
  { asked: 20000, recv: 874, req: 14988, au: 600, fr: 600, mg: 0, lost: 0, damage: 0 },
  { asked: 20000, recv: 997, req: 14988, au: 600, fr: 600, mg: 0, lost: 0, damage: 0 }
];

let pass = 0;
let fail = 0;
function check(name, cond, detail) {
  if (cond) { pass++; console.log(`PASS  ${name}${detail ? '  ' + detail : ''}`); }
  else { fail++; console.log(`FAIL  ${name}${detail ? '  ' + detail : ''}`); }
}
function pick(rows) {
  return pickAutoBitrate({ host: '10.126.126.22', width: 1280, height: 720, fps: 60, history: H(rows) });
}

console.log(`被测源码: ${SRC_PATH}`);
console.log('--- 8 项纯函数用例 ---');

// 1. 无历史 → 默认 10M
{
  const p = pickAutoBitrate({ host: '10.126.126.22', width: 1280, height: 720, fps: 60, history: { version: 1, entries: {} } });
  check('1 无历史→默认 10M', p.chosen === 10000 && p.reason === 'no_history_default_10M', `chosen=${p.chosen} reason=${p.reason}`);
}

// 2. a) 满帧低码（fr≈au、recv 小）→ 不得降档
{
  const p = pick(REAL_0317);
  check('2 (a) 满帧低码不降档', p.chosen === 20000 && p.reason === 'healthy_keep=20000' && p.damage === 0,
    `chosen=${p.chosen} reason=${p.reason} recvEsKbps=${p.recvEsKbps}`);
}

// 3. b) 真丢包（lost>0，0.3-17 b 情形：au=541 fr=526 lost=60）→ 应降档，且只降一档
{
  const p = pick([{ asked: 20000, recv: 1448, req: 14988, au: 541, fr: 526, mg: 0, lost: 60, damage: 0.102 }]);
  check('3 (b) 真丢包→降一档', p.chosen === 10000 && p.reason === 'lost>0_step_down_from=20000', `chosen=${p.chosen} reason=${p.reason}`);
}

// 4. b2) 已经在最低档还丢帧 → 停在最低档，不落 0
{
  const p = pick([{ asked: 2000, recv: 900, req: 2000, au: 500, fr: 450, mg: 0, lost: 90, damage: 0.167 }]);
  check('4 (b2) 最低档丢帧不落 0', p.chosen === 2000 && p.reason === 'lost>0_at_floor=2000', `chosen=${p.chosen} reason=${p.reason}`);
}

// 5. c) 无历史 → 默认 10M（与 1 独立成条，验收要求点名这一条）
{
  const p = pickAutoBitrate({ host: '10.126.126.22', width: 1280, height: 720, fps: 60, history: null });
  check('5 (c) 无历史(history=null)→默认 10M', p.chosen === 10000 && p.reason === 'no_history_default_10M', `chosen=${p.chosen} reason=${p.reason}`);
}

// 6. 老记录（只有 recv/req/ratio，没有 asked/lost）→ 用记账上限反推原档位，满帧不降
{
  const p = pick([{ recv: 1176, req: 14988, ratio: 0.078 }, { recv: 1152, req: 14988, ratio: 0.077 }]);
  check('6 老记录反推档位=20000 且不降', p.askedTier === 20000 && p.chosen === 20000, `askedTier=${p.askedTier} chosen=${p.chosen} reason=${p.reason}`);
}

// 7. 老记录有受损（无 lost 字段，只有 damage>0）→ 反推档位后降一档
{
  const p = pick([{ recv: 4300, req: 5388, ratio: 0.8, damage: 0.12 }]);
  check('7 老记录受损→反推 10000 降一档 5000', p.askedTier === 10000 && p.chosen === 5000, `askedTier=${p.askedTier} chosen=${p.chosen} reason=${p.reason}`);
}

// 8. 历史里没有任何请求值（离线回放 req=0）→ 不拿实收猜能力，回默认 10M
{
  const p = pick([{ asked: 0, recv: 1573, req: 0, au: 601, fr: 584, lost: 0, damage: 0 }]);
  check('8 无请求值→默认 10M', p.chosen === 10000 && p.reason === 'no_asked_tier_default_10M', `chosen=${p.chosen} reason=${p.reason}`);
}

console.log('--- 手动档红线（mount 里的真实分支，原文切出来跑）---');
{
  const mountSrc = slice('const totalKbps = Number(opts.bitrateTotal || 0);', '/* 0.2-23：本机记录过');
  const runMount = new Function('opts', 'vw', 'vh', 'fps', 'host', 'key', 'args', 'bwKeyOf', 'pickAutoBitrate', 'loadBwHistory', 'writeRenderLog',
    `${mountSrc}\nreturn { bitrate, share };`);
  const mkArgs = () => [];
  const runManual = (b) => {
    const args = mkArgs();
    const out = runMount({ bitrate: b, width: 1280, height: 720, fps: 60 }, 1280, 720, 60, '10.126.126.22', 'k', args, bwKeyOf, pickAutoBitrate, loadBwHistory, (s) => logs.push(s));
    return { out, args, log: logs[logs.length - 1] || '' };
  };
  logs.length = 0;
  const m20 = runManual(20000);
  check('9 (d) 手动 20M→skipped=manual 且 --bitrate 20000 原样',
    m20.log.startsWith('AUTOPICK skipped=manual') && m20.out.bitrate === 20000 && m20.args.join(' ') === '--bitrate 20000',
    `log="${m20.log}" args="${m20.args.join(' ')}"`);

  logs.length = 0;
  const m40 = runManual(40000);
  check('10 (d2) 手动 40M→原样透传，不被封顶',
    m40.log.startsWith('AUTOPICK skipped=manual') && m40.out.bitrate === 40000 && m40.args.join(' ') === '--bitrate 40000',
    `log="${m40.log}" args="${m40.args.join(' ')}"`);

  logs.length = 0;
  const autoNoHist = (() => {
    const args = mkArgs();
    const out = runMount({ width: 1280, height: 720, fps: 60 }, 1280, 720, 60, '10.126.126.22', 'k', args, bwKeyOf, pickAutoBitrate, loadBwHistory, (s) => logs.push(s));
    return { out, args, log: logs[logs.length - 1] || '' };
  })();
  check('11 自动档无历史→10M 起播', autoNoHist.out.bitrate === 10000 && autoNoHist.args.join(' ') === '--bitrate 10000',
    `args="${autoNoHist.args.join(' ')}" log="${autoNoHist.log}"`);
}

console.log('--- recordBwHistory 落盘（口径字段 + 每 key 最近 3 条）---');
{
  const histFile = path.join(tmpUserData, 'bw-autopick-history.json');
  try { fs.unlinkSync(histFile); } catch { /* 首次没有文件 */ }
  const mkSess = (asked, n) => ({
    readySeen: true,
    bwKey: KEY,
    opts: { bitrate: asked },
    vstats: [
      { recv: 1044 + n, req: 14988, err: 0, gap: 38, ses: 1, au: 602, fr: 601, mg: 0, lost: 0 },
      { recv: 998 + n, req: 14988, err: 0, gap: 37, ses: 1, au: 599, fr: 599, mg: 0, lost: 0 }
    ]
  });
  for (let i = 0; i < 4; i++) recordBwHistory(mkSess(20000, i));
  const saved = loadBwHistory();
  const rows = saved.entries[KEY] || [];
  const lastRow = rows[rows.length - 1] || {};
  /* 0.3-15 v2：损伤率 = (au+mx+lost−fr)/(au+mx+lost)。两行合起来 (602+599−601−599)/(602+599)
     = 1/1201 → 0.001（解码流水线尾巴，不是丢帧）。 */
  check('12 落盘含 asked/damage/unit，且只留 3 条',
    rows.length === 3 && lastRow.asked === 20000 && lastRow.damage === 0.001 && lastRow.lost === 0 && String(saved.unit || '').includes('解码前视频AU字节'),
    `n=${rows.length} asked=${lastRow.asked} damage=${lastRow.damage} unit="${saved.unit}"`);
  // 读回再选档：真机 6 行样本落盘后应当仍是 20000
  const p2 = pickAutoBitrate({ host: '10.126.126.22', width: 1280, height: 720, fps: 60, history: saved });
  check('13 落盘再选档仍是 20000', p2.chosen === 20000, `chosen=${p2.chosen} reason=${p2.reason}`);
}

console.log(`\n结果: ${pass} 过 / ${fail} 败 / 共 ${pass + fail} 项`);
process.exit(fail ? 1 : 0);
