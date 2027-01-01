// 0.12-9 补交 任务C：从 card8 干净轮次的 cap.csv 复算黑屏段（200ms 截屏，mean_luma<12 判黑）
// 用法：node C_black_segments.js <trials目录> <输出csv>
const fs = require('fs');
const path = require('path');
const trialsDir = process.argv[2];
const outCsv = process.argv[3];
const clean = [
  'A1_rule4_followhost','A2_rule1_60fps','A3_rule4_followhost','A4_rule1_90fps','A5_rule4_followhost',
  'A6_rule3_120fps','A7_rule3_144fps','A8_rule3_180fps','A9_extra_rule4_followhost',
  'B1_rule2_60fps','B6_rule1_30fps_at50','B7_rule2_60fps_clean','B8_rule1_30fps_at50',
  'B9_rule2_60fps_clean','B10_rule1_30fps_at50'
];
const summaryLines = fs.readFileSync(path.join(trialsDir, '..', 'D_trials_summary.csv'), 'utf8').trim().split(/\r?\n/);
const head = summaryLines[0].split(',');
const summary = {};
for (const ln of summaryLines.slice(1)) {
  const cells = ln.split(',');
  const row = {}; head.forEach((h, i) => row[h.replace(/"/g, '')] = (cells[i] || '').replace(/"/g, ''));
  summary[row.Id] = row;
}
function cst(ms) { return new Date(ms + 8 * 3600 * 1000).toISOString().slice(11, 23); }
const out = ['id,rule,want,before,t0_local,dark_frames,first_dark_ms,last_dark_ms,first_good_ms,duration_ms,dark_start_local,last_dark_local,first_good_local,mean_luma_min,mean_luma_max'];
for (const id of clean) {
  const row = summary[id];
  const poll = fs.readFileSync(path.join(trialsDir, id, 'poll.jsonl'), 'utf8').trim().split(/\r?\n/);
  let t0 = null;
  for (const ln of poll) {
    const m = ln.match(/"trigger":"(\{.*?\})"/);
    if (m) { const tr = JSON.parse(m[1].replace(/\\"/g, '"')); t0 = tr.t0; break; }
  }
  const lines = fs.readFileSync(path.join(trialsDir, id, 'cap.csv'), 'utf8').trim().split(/\r?\n/);
  const rows = lines.slice(1).map(l => { const c = l.split(','); return { t: +c[0], m: +c[1] }; });
  const dark = rows.filter(r => r.m < 12);
  const firstDark = dark[0].t, lastDark = dark[dark.length - 1].t;
  const firstGoodRow = rows.find(r => r.t > lastDark && r.m >= 12);
  const firstGood = firstGoodRow ? firstGoodRow.t : '';
  out.push([
    id, row.Rule, row.Want, row.Before,
    t0 ? cst(t0) : '', dark.length, firstDark, lastDark, firstGood,
    firstGood !== '' ? firstGood - firstDark : '',
    t0 ? cst(t0 + firstDark) : '', t0 ? cst(t0 + lastDark) : '', t0 && firstGood !== '' ? cst(t0 + firstGood) : '',
    Math.min(...dark.map(r => r.m)).toFixed(1), Math.max(...dark.map(r => r.m)).toFixed(1)
  ].join(','));
}
fs.writeFileSync(outCsv, out.join('\n') + '\n', 'utf8');
console.log(out.join('\n'));
