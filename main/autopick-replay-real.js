'use strict';

/**
 * 0.3-20 T04.2：拿真机历史样本回放 AUTOPICK，对比「修前 / 修后」的选档结果。
 *
 * 跑法：node main/autopick-replay-real.js
 *
 * 做法：把真机日志里的 VSTAT 行原样当成本场统计喂给 recordBwHistory（和真机会话退出时一模一样），
 * 得到历史文件内容，再用 index.js.bak-20261213-0320（修前）和 index.js（修后）各自选一次档。
 * 两份源码都是按原文切函数，不是复刻。
 */

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const R = (p) => path.join(__dirname, p);
const NEW_SRC = fs.readFileSync(R('index.js'), 'utf8');
const OLD_SRC = fs.readFileSync(R('index.js.bak-20261213-0320'), 'utf8');

function slice(text, startMarker, endMarker) {
  const i = text.indexOf(startMarker);
  const j = text.indexOf(endMarker, i + startMarker.length);
  if (i < 0 || j < 0) throw new Error(`切不出 ${startMarker} .. ${endMarker}`);
  return text.slice(i, j);
}
function build(text, userData) {
  const bwSrc = slice(text, 'const BW_TIERS = [', 'function stopStatusWatch(');
  const app = { getPath: () => userData };
  const logs = [];
  const api = new Function('fs', 'path', 'app', 'appLog', 'writeRenderLog', bwSrc +
    '\nreturn { pickAutoBitrate, recordBwHistory, loadBwHistory };')(fs, path, app, () => {}, (s) => logs.push(s));
  return { api, logs };
}

// ---- 真实 VSTAT 行（逐字从日志里读，能读几行读几行） ----
function readVstat(file) {
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf8').split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.startsWith('VSTAT '))
    .map((l) => {
      const m = /recv=(\d+) req=(\d+) err=(\d+) gap=(\d+) ses=(\d+)/.exec(l);
      if (!m) return null;
      const row = { recv: +m[1], req: +m[2], err: +m[3], gap: +m[4], ses: +m[5] };
      const t = /au=(\d+) fr=(\d+) mg=(-?\d+) lost=(\d+)/.exec(l);
      if (t) { row.au = +t[1]; row.fr = +t[2]; row.mg = +t[3]; row.lost = +t[4]; }
      return row;
    })
    .filter(Boolean);
}

const CASES = [
  {
    name: '0.3-16 真机 60s（VSTAT 5 字段，没有 au/fr/lost）',
    file: R('../core/build/vstat-0316-live-new.log'),
    asked: 20000
  },
  {
    name: '0.3-17 真机 60s（6 个 10s 窗口，lost 全 0）',
    file: R('../core/build/t17/real2.log'),
    asked: 20000
  },
  {
    name: '0.3-17 b 情形（人为每 10 个 AU 丢 1 个，回放；假设这是真机一场 20000 起播）',
    file: R('../core/build/t17/loss2.log'),
    asked: 20000
  }
];

const KEYHOST = { host: '10.126.126.22', width: 1280, height: 720, fps: 60 };
let lines = [];
function out(s) { lines.push(s); console.log(s); }

out('===== 0.3-20 T04.2 真机历史回放 =====');
for (const c of CASES) {
  const rows = readVstat(c.file);
  out(`\n【${c.name}】`);
  out(`  样本 ${rows.length} 个窗口：${rows.map((r) => `recv=${r.recv}${r.lost !== undefined ? '/lost=' + r.lost : ''}`).join(', ')}`);
  if (!rows.length) { out('  没有 VSTAT 行，跳过'); continue; }

  // 修前：老代码的老格式历史
  const oldDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sml-old-'));
  const old = build(OLD_SRC, oldDir);
  old.api.recordBwHistory({ readySeen: true, bwKey: `${KEYHOST.host}|1280x720@60`, opts: { bitrate: c.asked }, vstats: rows });
  const oldHist = old.api.loadBwHistory();
  const oldPick = old.api.pickAutoBitrate({ ...KEYHOST, history: oldHist });

  // 修后：新代码的新格式历史
  const newDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sml-new-'));
  const nw = build(NEW_SRC, newDir);
  nw.api.recordBwHistory({ readySeen: true, bwKey: `${KEYHOST.host}|1280x720@60`, opts: { bitrate: c.asked }, vstats: rows });
  const newHist = nw.api.loadBwHistory();
  const newPick = nw.api.pickAutoBitrate({ ...KEYHOST, history: newHist });

  const saved = (oldHist.entries[`${KEYHOST.host}|1280x720@60`] || []).concat(newHist.entries[`${KEYHOST.host}|1280x720@60`] || []);
  out(`  历史行(修后落盘)   ${JSON.stringify(newHist.entries[`${KEYHOST.host}|1280x720@60`] || [])}`);
  out(`  修前(0.3-02b)     chosen=${oldPick.chosen}  reason=${oldPick.reason}`);
  out(`  修后(0.3-20)      chosen=${newPick.chosen}  reason=${newPick.reason}  askedTier=${newPick.askedTier} damage=${newPick.damage === null ? 'na' : newPick.damage}`);
  out(`  判定              ${newPick.chosen === 2000 ? '❌ 满帧流被降到最低档' : '✅ 满帧流没有被降到最低档（' + newPick.chosen + ' kbps）'}`);
}

fs.writeFileSync(R('../docs/0.3-20-evidence/autopick-replay.txt'), lines.join('\n') + '\n');
out('\n（已写入 docs/0.3-20-evidence/autopick-replay.txt）');
