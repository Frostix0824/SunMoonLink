'use strict';
/* 0.13.1 卡12 硬门禁：包内 resources/app.asar 条目与关键字扫描（只读）
   用法：node asar_scan_0131.js <app.asar路径> <输出txt> */
const fs = require('fs');
const asar = require('@electron/asar');
const asarPath = process.argv[2];
const out = process.argv[3];
const list = asar.listPackage(asarPath);
const pj = JSON.parse(asar.extractFile(asarPath, 'package.json').toString('utf8'));
const lines = [];
lines.push('asar=' + asarPath);
lines.push('entries=' + list.length);
lines.push('asar package.json version=' + pj.version + ' build.buildVersion=' + (pj.build && pj.build.buildVersion));
const forbidden = ['sml-hotkey', 'sunshine-gui', 'sml13', 'SML13_CARD'];
let allText = '';
for (const e of list) {
  try {
    if (e.endsWith('/')) continue;
    const p = e.replace(/^[\\/]+/, '');
    const buf = asar.extractFile(asarPath, p);
    allText += '\n' + buf.toString('utf8');
  } catch (err) { /* skip unreadable */ }
}
const lower = allText.toLowerCase();
for (const t of forbidden) lines.push('asar_forbidden[' + t + ']=' + lower.includes(t.toLowerCase()));
// 本卡新增能力存在性（非门禁，仅核对打进包的是新外壳）
for (const t of ['kick_all_hotkey', 'applyKickHotkey', 'admission/pause', 'api/runtime/admission']) {
  lines.push('asar_feature[' + t + ']=' + allText.includes(t));
}
const text = lines.join('\r\n');
fs.writeFileSync(out, text, 'utf8');
console.log(text);
