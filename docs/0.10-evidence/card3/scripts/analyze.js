/**
 * 0.10 卡3 取证分析：把渲染层每秒采样（jsonl）与 core 日志里的 VSTAT1 / VSTAT 行对齐，产出：
 *  - 每个采样文件配套的 30 行表格（markdown）
 *  - 30 秒内 10 秒 VSTAT 原文行
 *  - 相邻 10 个 VSTAT1 dec 之和 vs 对应 10 秒 VSTAT fr 的交叉核对
 * 用法： node analyze.js <coreLog> <logsDir>
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const logPath = process.argv[2];
const logsDir = process.argv[3];
const lines = fs.readFileSync(logPath, 'utf8').split(/\r?\n/);

const v1s = [];
const v10s = [];
let pendingVstat = null;
for (const l of lines) {
  let m = /^VSTAT1 win=(\d+) dec=(-?\d+) lost=(-?\d+) mg=(-?\d+) mx=(-?\d+) t=(\d+)/.exec(l);
  if (m) {
    const t = +m[6];
    v1s.push({ raw: l, win: +m[1], dec: +m[2], lost: +m[3], mg: +m[4], mx: +m[5], t });
    if (pendingVstat) { pendingVstat.t = t; pendingVstat = null; }
    continue;
  }
  m = /^VSTAT recv=(\d+) req=(\d+) err=(\d+) gap=(\d+) ses=(\d+) host=(\S+) dec=(\S+) q=(\S+) au=(\d+) fr=(\d+) mg=(-?\d+) lost=(\d+) mx=(-?\d+)/.exec(l);
  if (m) {
    // VSTAT 与紧随其后的 VSTAT1 在同一次 SubmitAu 里打印，用后者的 t 作为 VSTAT 的打印时刻
    const row = { raw: l, recv: +m[1], req: +m[2], au: +m[9], fr: +m[10], mg: +m[11], lost: +m[12], mx: +m[13], t: null };
    v10s.push(row);
    pendingVstat = row;
  }
}

function hhmmss(ms) {
  const d = new Date(ms);
  return d.toLocaleTimeString('zh-CN', { hour12: false }) + '.' + String(d.getMilliseconds()).padStart(3, '0');
}

function pickLatest(rec, off) {
  // 采样时刻 T 时界面手里的是「T 之前最近打印的一行 VSTAT1」（主进程 500ms 节拍推 status）
  let idx = -1;
  for (let j = 0; j < v1s.length; j++) {
    if (v1s[j].t + off <= rec.tms) idx = j; else break;
  }
  return idx;
}

function findOffset(recs) {
  let best = { score: -1, off: 0 };
  // 先按「起点落在哪一条 VSTAT1 附近」粗搜，再在 ±2s 内 10ms 步进精修
  for (let j0 = 0; j0 < v1s.length; j0++) {
    const off0 = recs[0].tms - v1s[j0].t;
    let score = 0;
    for (const r of recs) {
      const j = pickLatest(r, off0);
      if (j >= 0 && v1s[j].dec === r.stat1s.dec) score += 1;
    }
    if (score > best.score) { best = { score, off: off0 }; }
  }
  let scores = [];
  for (let off = best.off - 2000; off <= best.off + 2000; off += 10) {
    let score = 0;
    for (const r of recs) {
      const j = pickLatest(r, off);
      if (j >= 0 && v1s[j].dec === r.stat1s.dec) score += 1;
    }
    scores.push([off, score]);
  }
  const maxScore = Math.max(...scores.map((x) => x[1]));
  const bestOffs = scores.filter((x) => x[1] === maxScore).map((x) => x[0]);
  return { off: Math.round((bestOffs[0] + bestOffs[bestOffs.length - 1]) / 2), maxScore, span: [bestOffs[0], bestOffs[bestOffs.length - 1]] };
}

function report(name, file, pickRange) {
  const recs = fs.readFileSync(path.join(logsDir, file), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  recs.forEach((r) => { r.tms = Date.parse(r.t); });
  const of = findOffset(recs);
  const off = of.off;
  const out = [];
  const i0 = pickRange[0], i1 = pickRange[1];
  let matched = 0;
  const rows = [];
  for (let i = i0; i < i1; i++) {
    const r = recs[i];
    const j = pickLatest(r, off);
    const v = j >= 0 ? v1s[j] : null;
    const ok = !!(v && v.dec === r.stat1s.dec);
    if (ok) matched++;
    rows.push(`| ${i - i0 + 1} | ${r.wall} | ${r.rfps} | ${r.stat1s.dec} | ${v ? '`' + v.raw + '`' : '—'} | ${v ? hhmmss(v.t + off) : '—'} | ${r.frames ? r.frames.fr : '-'} |` + (r.chrome ? ` ${r.chrome.cFps || '-'} |` : '') + ` ${ok ? '是' : '否'} |`);
  }
  out.push(`### ${name}`);
  out.push(`- 采样文件：\`docs/0.10-evidence/card3/logs/${file}\`（每秒一条，共 ${recs.length} 条）`);
  out.push(`- 对齐方式：界面在采样时刻显示的是该时刻之前最近打印的一行 VSTAT1（\`render:status\` 500ms 节拍推送）`);
  out.push(`- 窗口偏移校定：off=${off}ms（可行区间 ${of.span[0]}–${of.span[1]}ms，步进 10ms）；本段 ${i1 - i0} 行中界面读数与配对 VSTAT1 行 dec 完全一致 ${matched}/${i1 - i0}`);
  out.push('');
  out.push('| 秒序号 | 采样本地时间 | 界面 #rFps | 1秒字段 dec1s | 配对 core 日志 VSTAT1 行原文 | 该行 core 时刻≈本地 | 10秒统计 fr（每10秒才变） |' + (recs[0].chrome ? ' chromeWin #cFps |' : '') + ' 与 VSTAT1 一致 |');
  out.push('|---:|---|---|---:|---|---|---:|' + (recs[0].chrome ? '---|' : '') + '---|');
  out.push(...rows);
  // 30 秒内 10 秒 VSTAT 行（按 VSTAT 打印时刻落在 [段首时刻-500, 段末时刻+500]）
  const tStart = v1s[pickLatest(recs[i0], off)].t;
  const tEnd = v1s[pickLatest(recs[i1 - 1], off)].t;
  const v10In = v10s.filter((x) => x.t !== null && x.t >= tStart - 500 && x.t <= tEnd + 500);
  out.push('');
  out.push(`**该段 30 秒内的 10 秒 VSTAT 行（共 ${v10In.length} 行）**：`);
  out.push('```');
  v10In.forEach((x) => out.push(x.raw));
  out.push('```');
  out.push('');
  out.push('**交叉核对：相邻 10 个 VSTAT1 的 dec 之和 vs 对应 10 秒 VSTAT 的 fr**');
  out.push('');
  out.push('| 10秒VSTAT序号 | VSTAT打印时刻t(ms) | 本窗口内 VSTAT1 行数 | 各个 dec | dec之和 | VSTAT fr | 差值(和-fr) |');
  out.push('|---:|---:|---:|---|---:|---:|---:|');
  for (let k = 0; k < v10s.length; k++) {
    if (v10s[k].t === null) continue;
    const tHi = v10s[k].t;
    const tLo = k > 0 && v10s[k - 1].t !== null ? v10s[k - 1].t : -1;
    const grp = v1s.filter((x) => x.t > tLo && x.t <= tHi);
    if (grp.length < 9 || grp.length > 11) continue;
    const sum = grp.reduce((a, x) => a + x.dec, 0);
    out.push(`| ${k + 1} | ${tHi} | ${grp.length} | ${grp.map((x) => x.dec).join('+')} | ${sum} | ${v10s[k].fr} | ${sum - v10s[k].fr} |`);
  }
  out.push('');
  fs.writeFileSync(path.join(logsDir, `table_${name}.md`), out.join('\n'));
  console.log(`wrote table_${name}.md (${name}, matched ${matched}/${i1 - i0}, off=${off}, span=${of.span.join('~')})`);
}

report('window_static', 'window_static_ui.jsonl', [1, 31]);
report('window_moving', 'window_moving_ui.jsonl', [0, 30]);
report('fullscreen_static', 'fullscreen_static_ui.jsonl', [1, 31]);
