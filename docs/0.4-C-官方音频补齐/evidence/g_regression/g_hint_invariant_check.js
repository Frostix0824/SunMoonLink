'use strict';
// 0.4-C 不变量证据脚本：从 main/index.js 原文切出超发提示判定段（不改产品代码），直接跑真实线上函数。
const fs = require('fs');
const text = fs.readFileSync('D:/dev/SunMoonLink/main/index.js', 'utf8');
function slice(a, b) { const i = text.indexOf(a); const j = text.indexOf(b, i + a.length); if (i < 0 || j < 0) throw new Error('slice fail ' + a); return text.slice(i, j); }
const constSrc = slice('const DAMAGE_THRESHOLD = 0.15;', 'function bwMedian(nums) {');
const bwMedianSrc = slice('function bwMedian(nums) {', 'function bwLargestTierLE(');
const hintSrc = slice('const HINT_WIN_MS = 60000;', 'function stopStatusWatch(');
const sent = []; const logs = [];
const stubWindow = { isDestroyed: () => false, webContents: { send: (ch, p) => sent.push({ ch, p }) } };
const api = new Function('mainWindow', 'writeRenderLog', constSrc + '\n' + bwMedianSrc + '\n' + hintSrc + '\nreturn { vstatDamage, noteVstatDamage, HINT_WIN_MS, HINT_MIN_WINDOWS, HINT_DAMAGE, HINT_COOLDOWN_MS };')(stubWindow, (s) => logs.push(s));
const { vstatDamage, noteVstatDamage, HINT_WIN_MS, HINT_MIN_WINDOWS, HINT_DAMAGE, HINT_COOLDOWN_MS } = api;
let pass = 0, fail = 0;
function check(name, cond, detail) { if (cond) { pass++; console.log('PASS  ' + name + (detail ? '  ' + detail : '')); } else { fail++; console.log('FAIL  ' + name + (detail ? '  ' + detail : '')); } }
const row = (au, fr, mx, lost = 0) => ({ au, fr, mx, lost });
let fakeNow = 0; const realNow = Date.now; Date.now = () => fakeNow;
function feed(sess, rows, step = 10000) { for (const r of rows) { fakeNow += step; noteVstatDamage(sess, r); } }
check('常量：HINT_WIN_MS=60000 / HINT_MIN_WINDOWS=3 / HINT_DAMAGE=0.15 / HINT_COOLDOWN_MS=120000', HINT_WIN_MS === 60000 && HINT_MIN_WINDOWS === 3 && HINT_DAMAGE === 0.15 && HINT_COOLDOWN_MS === 120000, `win=${HINT_WIN_MS} min=${HINT_MIN_WINDOWS} dmg=${HINT_DAMAGE} cool=${HINT_COOLDOWN_MS}`);
{ sent.length = 0; logs.length = 0; fakeNow = 0; const s = { key: 'clean' }; feed(s, [0,1,2,3,4,5].map(() => row(601, 601, 0))); check('干净流 6 窗不提示', sent.length === 0, `sent=${sent.length}`); }
{ sent.length = 0; logs.length = 0; fakeNow = 0; const s = { key: 'merged' }; const m = row(601, 590, 525); feed(s, [m, m, m]); const first = sent[0] && sent[0].p; check('受损 47.6% 第 3 窗提示一次', sent.length === 1 && first && first.windows === 3 && Math.abs(first.damageMed - 0.476) < 0.001, `sent=${sent.length} med=${first && first.damageMed}`); feed(s, [m, m, m]); check('120 秒冷却内不重复提示', sent.length === 1 && logs.some(x => x.includes('skip=cooldown')), `sent=${sent.length}`); fakeNow += 130000; feed(s, [m, m, m]); check('冷却后可再次提示', sent.length === 2, `sent=${sent.length}`); check('只写 sess.dmgWindows/hintAt，不含 bitrate 字段', !Object.keys(s).some(k => /bitrate/i.test(k)), `keys=${Object.keys(s).join(',')}`); }
{ sent.length = 0; logs.length = 0; fakeNow = 0; const s = { key: 'edge15' }; feed(s, [row(600, 510, 0), row(600, 510, 0), row(600, 510, 0)]); check('恰好 15% 按 ≥ 触发', sent.length === 1 && Math.abs(sent[0].p.damageMed - 0.15) < 1e-9, `sent=${sent.length} med=${sent[0] && sent[0].p.damageMed}`); }
{ const s2 = { key: 'below15' }; sent.length = 0; fakeNow = 0; feed(s2, [row(600, 511, 0), row(600, 511, 0), row(600, 511, 0)]); check('14.83% 不触发', sent.length === 0, `sent=${sent.length}`); }
check('判定段无 bitrate 赋值/写回（只提示不改码率）', !/\.bitrate\s*=/.test(hintSrc) && /bitrateUnchanged=1/.test(hintSrc), 'regex .bitrate= none');
Date.now = realNow;
console.log(`结果: ${pass} 过 / ${fail} 败 / 共 ${pass + fail} 项`);
process.exit(fail ? 1 : 0);
