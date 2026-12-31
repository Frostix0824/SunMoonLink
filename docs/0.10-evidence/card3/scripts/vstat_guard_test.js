/**
 * 0.10 卡3 验收 7 防误匹配单测：直接从 main/index.js 原文抠出两条正则与 status 赋值分支，
 * 证明 VSTAT1 行不会被 10 秒 VSTAT 解析器吃掉、也不会污染 status.frames。
 * 用法： node vstat_guard_test.js
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const text = fs.readFileSync(path.join(__dirname, '..', '..', '..', '..', 'main', 'index.js'), 'utf8');

function grabRegex(marker) {
  const i = text.indexOf(marker);
  if (i < 0) throw new Error('找不到: ' + marker);
  const j = text.indexOf(';', i);
  const stmt = text.slice(i, j + 1);
  const m = /^(const \w+ = )(\/.+?\/)\.exec\(line\)\s*;?$/s.exec(stmt.trim());
  if (!m) throw new Error('切不出正则: ' + stmt);
  return { src: stmt.trim(), expr: m[2], decl: m[1] };
}
const vmG = grabRegex('const vm = /^VSTAT recv=');
const v1G = grabRegex('const v1 = /^VSTAT1 win=');
const vm = eval(vmG.expr);
const v1 = eval(v1G.expr);
const vtG = grabRegex('const vt = /\\bau=');
const vxG = grabRegex('const vx = /\\bmx=');
const vt = eval(vtG.expr);
const vx = eval(vxG.expr);

let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { pass++; console.log('PASS  ' + name + (detail ? '  ' + detail : '')); }
  else { fail++; console.log('FAIL  ' + name + (detail ? '  ' + detail : '')); }
}
console.log('10秒正则原文: ' + vmG.src);
console.log('1秒正则原文 : ' + v1G.src);

const line1 = 'VSTAT1 win=1000 dec=62 lost=0 mg=0 mx=0 t=73901';
const line10 = 'VSTAT recv=3038 req=6988 err=0 gap=32 ses=1 host=12.1/22.5/28.5 dec=0.2/0.3/0.4 q=0.9/1.9/2.5 au=630 fr=630 mg=0 lost=0 mx=0 收到=5023 解码=5022 显示=5022 队列峰值=1 帧率=61.9 分辨率=2560x1440';

check('1 VSTAT1 行不被 10 秒解析器匹配', vm.exec(line1) === null);
const m1 = v1.exec(line1);
check('2 VSTAT1 行被 1 秒解析器匹配且字段正确',
  !!m1 && m1[1] === '1000' && m1[2] === '62' && m1[3] === '0' && m1[4] === '0' && m1[5] === '0' && m1[6] === '73901',
  m1 ? JSON.stringify(m1.slice(1)) : 'null');
check('3 10 秒行不被 1 秒解析器匹配', v1.exec(line10) === null);
const m10 = vm.exec(line10);
const mt = vt.exec(line10), mx = vx.exec(line10);
check('4 10 秒行仍被 10 秒解析器匹配（recv/au/fr/lost/mg/mx 照旧）',
  !!m10 && m10[1] === '3038' && !!mt && mt[1] === '630' && mt[2] === '630' && mt[3] === '0' && mt[4] === '0' && !!mx && mx[1] === '0',
  m10 ? JSON.stringify(m10.slice(1)) + ' vt=' + JSON.stringify(mt && mt.slice(1)) + ' mx=' + JSON.stringify(mx && mx[1]) : 'null');

// 模拟 index.js 里同一段分支：VSTAT1 行只进 frames1s，10 秒分支不跑，status.frames 保持上次值
function feed(sess, line) {
  const row = vm.exec(line);
  if (row) {
    const f = { recv: +row[1], req: +row[2] };
    const t = vt.exec(line);
    if (t) { f.au = +t[1]; f.fr = +t[2]; f.mg = +t[3]; f.lost = +t[4]; }
    const x = vx.exec(line);
    if (x) f.mx = +x[1];
    sess.frames = f;
  }
  const v = v1.exec(line);
  if (v) sess.frames1s = { win: +v[1], dec: +v[2], lost: +v[3], mg: +v[4], mx: +v[5], t: +v[6] };
}
const sess = {};
feed(sess, line1);
check('5 只喂 VSTAT1 → frames1s 有值、status.frames 仍为空（不被污染）', !!sess.frames1s && !sess.frames, JSON.stringify(sess));
feed(sess, line10);
const f0 = JSON.stringify(sess.frames);
feed(sess, line1.replace('dec=62', 'dec=65').replace('t=73901', 't=74905'));
check('6 已有 10 秒样本后再喂 VSTAT1 → status.frames 一个字节不变、frames1s 更新为 65',
  JSON.stringify(sess.frames) === f0 && sess.frames1s.dec === 65 && sess.frames1s.t === 74905, 'frames=' + f0 + ' frames1s=' + JSON.stringify(sess.frames1s));

// 10 秒口径常量没被改
check('7 VSTAT_WIN_MS 仍是 10000', /const VSTAT_WIN_MS = 10000;/.test(text));
check('8 10 秒解析正则仍是 /^VSTAT recv=/（VSTAT 后必须空格，天然区分 VSTAT1）', vmG.expr.startsWith('/^VSTAT recv='));

console.log(`\n结果: ${pass} 过 / ${fail} 败 / 共 ${pass + fail} 项`);
process.exit(fail ? 1 : 0);
