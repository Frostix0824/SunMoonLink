'use strict';
/**
 * 0.7-B：VddAssistant 退场（不再编译、不再入包）。
 *
 * 旧版这个脚本负责出包前强制编译 tools/vdd-assistant/VddAssistant.exe 并校验它进了包。
 * 0.7-B 起：
 *   - 新安装不再安装 SMLVddAssistant 服务，安装包内不得出现 VddAssistant.exe / resources/vdd-assistant；
 *   - 旧源码暂留在仓库（0.7-F 再拆），但不再参与构建；
 *   - 本脚本保留为「负向守卫」：check 模式只做一件事——确认包里/载荷目录里没有 VddAssistant 与 MttVDD 残留。
 *
 * 用法：
 *   node tools/build-vdd-assistant.js                 源目录负向检查（无 VddAssistant.exe 要求，直接通过）
 *   node tools/build-vdd-assistant.js --check-packed dist/win-unpacked
 * 退出码：0 = 干净；1 = 发现禁止入包的旧组件。
 */
const fs = require('fs');
const path = require('path');

const repoRoot = path.resolve(__dirname, '..');
const TAG = '[vdd-assistant-retired]';
const args = process.argv.slice(2);
const packedIdx = args.indexOf('--check-packed');

function scanForbidden(rootDir) {
  const hits = [];
  const walk = (dir) => {
    let ents = [];
    try {
      ents = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of ents) {
      const full = path.join(dir, ent.name);
      const rel = path.relative(rootDir, full).replace(/\\/g, '/');
      if (ent.isDirectory()) {
        if (ent.name.toLowerCase() === 'vdd-assistant') hits.push(rel + '/');
        walk(full);
      } else if (/^VddAssistant\.exe$/i.test(ent.name) || /^MttVDD/i.test(ent.name)) {
        hits.push(rel);
      }
    }
  };
  walk(rootDir);
  return hits;
}

if (packedIdx >= 0) {
  const target = args[packedIdx + 1] ? path.resolve(args[packedIdx + 1]) : path.join(repoRoot, 'dist', 'win-unpacked');
  if (!fs.existsSync(target)) {
    console.error(TAG + ' FAIL 打包目录不存在：' + target);
    process.exit(1);
  }
  const hits = scanForbidden(target);
  if (hits.length) {
    console.error(TAG + ' FAIL 包里出现已退场的旧组件（0.7-B 起只允许 ZakoVDD）：');
    for (const h of hits) console.error('  ' + h);
    process.exit(1);
  }
  console.log(TAG + ' OK 包内无 VddAssistant / MttVDD（VddAssistant 已于 0.7-B 退场）: ' + target);
  process.exit(0);
}

// 默认模式：旧的编译校验已取消；只报告退场状态并检查 installer/vdd 里没有混入旧组件。
const vddDir = path.join(repoRoot, 'installer', 'vdd');
const hits = fs.existsSync(vddDir) ? scanForbidden(vddDir) : [];
if (hits.length) {
  console.error(TAG + ' FAIL installer/vdd 里混入旧组件：' + hits.join(', '));
  process.exit(1);
}
console.log(TAG + ' OK VddAssistant 已退场：不再编译/不再入包（旧源码留待 0.7-F 拆分）');
process.exit(0);