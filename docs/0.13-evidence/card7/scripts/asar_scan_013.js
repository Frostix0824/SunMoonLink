'use strict';
/* 0.13 卡7 硬门禁补充：包内 resources/app.asar 条目扫描 + 包内 package.json 版本 + 关键常量/踢人残留扫描
   用法：node asar_scan_013.js <app.asar路径> <输出txt> */
const fs = require('fs');
const asar = require('@electron/asar');
const asarPath = process.argv[2];
const out = process.argv[3];
const list = asar.listPackage(asarPath);
const pj = JSON.parse(asar.extractFile(asarPath, 'package.json').toString('utf8'));
const idx = asar.extractFile(asarPath, 'app/index.html').toString('utf8').replace(/\s+/g, '');
const mainJs = asar.extractFile(asarPath, 'main/index.js').toString('utf8');
const lines = [];
lines.push('asar=' + asarPath);
lines.push('entries=' + list.length);
for (const e of list) lines.push(e);
lines.push('');
lines.push('asar_sunshine_entries=' + list.filter((x) => /sunshine/i.test(x)).length);
lines.push('asar_gui_entries=' + list.filter((x) => /gui|panel|hotkey|kick/i.test(x)).length);
lines.push('asar package.json version=' + pj.version + ' build.buildVersion=' + (pj.build && pj.build.buildVersion));
lines.push('app/index.html .tabs height:40px=' + /\.tabs\{[^}]*height:40px/.test(idx));
lines.push('app/index.html .rtop height:45px=' + /\.rtop\{[^}]*height:45px/.test(idx));
lines.push('main/index.js UI_BASE_W=1200=' + /const UI_BASE_W = 1200;/.test(mainJs));
lines.push('main/index.js UI_BASE_H=800=' + /const UI_BASE_H = 800;/.test(mainJs));
// 全 asar 内容关键字扫描（踢人/面板残留）
const terms = ['sml_hotkey', 'sml-hotkey', 'kick_all', 'kick_switch', 'kick_all_hotkey', 'kick_all_pause_seconds', '一键踢人'];
let allText = '';
for (const e of list) {
  try {
    if (e.endsWith('/')) continue;
    const p = e.replace(/^[\\/]+/, '');
    const buf = asar.extractFile(asarPath, p);
    allText += '\n' + buf.toString('utf8');
  } catch (err) { /* ignore unreadable */ }
}
for (const t of terms) lines.push('asar_term[' + t + ']=' + allText.includes(t));
const text = lines.join('\r\n');
fs.writeFileSync(out, text, 'utf8');
console.log(text);
