'use strict';
/**
 * 0.3-34：出包前的 host 二进制闸门（硬拦截，不是警告）。
 *
 * 背景：host/sunshine.exe 是 311MB 预编译二进制，靠手工拷进 host/，而 host/ 整个目录被
 * .gitignore 的 /host/ 排除 —— 这个进包的二进制不受版本控制，谁在哪台机出包用的就是那台机
 * 当下那份。踩过一次：实装 / 仓库 / 出包三处一度分属 0.2.0 与 0.2-27（差别是有没有
 * /sml/peercheck），行为完全不同。
 *
 * 现在出包流程（npm run dist / npm run pack）第一步就跑这里：
 *   1. 从 tools/host-manifest.json 取 active 指向的那条记录；
 *   2. 比对 host/sunshine.exe 的字节大小与 SHA256；
 *   3. 不一致 → 打印期望值与实际值，exit 1（electron-builder 根本不会启动）；
 *   4. 实际内容对不上清单里任何一条 → 报「未登记的 host 二进制」，同样 exit 1；
 *   5. 一致 → 打一行校验通过，带上实际 SHA256。
 *
 * 用法：node tools/verify-host.js [--quiet-on-ok]
 * 退出码：0 = 通过；1 = 拦截。
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const repoRoot = path.resolve(__dirname, '..');
const manifestPath = path.join(__dirname, 'host-manifest.json');
const TAG = '[host-check]';

function fail(lines) {
  console.error(TAG + ' FAIL ' + lines[0]);
  for (const l of lines.slice(1)) console.error(TAG + '      ' + l);
  console.error(TAG + ' 已中止出包：host 二进制没通过校验，安装包没有开始生成。');
  process.exit(1);
}

function sha256(file) {
  const h = crypto.createHash('sha256');
  const fd = fs.openSync(file, 'r');
  const buf = Buffer.allocUnsafe(4 * 1024 * 1024);
  try {
    let n;
    while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) h.update(buf.subarray(0, n));
  } finally {
    fs.closeSync(fd);
  }
  return h.digest('hex').toUpperCase();
}

function fmt(n) {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

let manifest;
try {
  manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
} catch (e) {
  fail(['读不出清单 ' + manifestPath + '：' + e.message]);
}

const entries = Array.isArray(manifest.entries) ? manifest.entries : [];
const relPath = manifest.binaryRelPath || 'host/sunshine.exe';
const binPath = path.join(repoRoot, relPath);

if (!fs.existsSync(binPath)) {
  fail([
    '找不到 host 二进制：' + relPath,
    '出包必须有 ' + relPath + '（二进制不入库，需要手工从基线构建里拷进来）',
  ]);
}

// 1) 取 active 那条
const activeId = manifest.active;
const active = entries.find((e) => e.id === activeId);
if (!active) {
  const ids = entries.map((e) => e.id).join(', ') || '(空)';
  fail([
    '未登记的 host 二进制：清单里没有 active 指向的条目',
    '清单 active = ' + JSON.stringify(activeId) + '，现有条目：' + ids,
    '清单文件：tools/host-manifest.json',
  ]);
}

const actualBytes = fs.statSync(binPath).size;
const actualSha = sha256(binPath);

// 2) 大小
if (actualBytes !== active.bytes) {
  fail([
    'host 二进制大小不符：' + relPath,
    '期望 ' + fmt(active.bytes) + ' 字节，实际 ' + fmt(actualBytes) + ' 字节（差 ' + fmt(actualBytes - active.bytes) + '）',
    '期望条目 ' + active.id + '（' + active.applicableVersion + '）',
  ]);
}

// 3) SHA256
if (actualSha !== String(active.sha256).toUpperCase()) {
  const other = entries.find((e) => String(e.sha256).toUpperCase() === actualSha && e.id !== active.id);
  const lines = [
    'host 二进制哈希不符：' + relPath,
    '期望 ' + String(active.sha256).toUpperCase() + '（' + active.id + ' / ' + active.applicableVersion + '）',
    '实际 ' + actualSha,
  ];
  if (other) {
    lines.push('注意：实际内容等于清单里的 ' + other.id + '（' + other.applicableVersion + '），不是当前该用的 ' + active.id);
    lines.push('如果本次确实要换成 ' + other.id + '，改 tools/host-manifest.json 的 active 字段，别偷偷替换二进制。');
  } else {
    lines.push('实际内容对不上清单里任何一条 —— 未登记的 host 二进制，先登记再出包。');
  }
  fail(lines);
}

// 4) 通过
if (!process.argv.includes('--quiet-on-ok')) {
  console.log(
    TAG + ' OK host 校验通过 size=' + fmt(actualBytes) + ' bytes sha256=' + actualSha +
    ' entry=' + active.id + '（' + active.applicableVersion + '，peercheck=' + (active.customInterfaces && active.customInterfaces.peercheck ? '有' : '无') + '）'
  );
}
process.exit(0);