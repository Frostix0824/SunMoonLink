'use strict';
/**
 * 0.2-28（0.2-27 安装包审计第 5 条）：把 electron 发行目录里的 debug.log 从打包结果剔除。
 *
 * 来源：node_modules/electron/dist/debug.log —— Electron/crashpad 自己写的启动与崩溃噪音日志
 * （实测 63,210 B / 430 行，0 行含本机路径）。electron-builder 按 electronDist 整目录拷贝，
 * 这个文件就被原样带进了安装包根目录。它不属于本产品，也不该发给用户。
 *
 * 用 afterPack 而不是 files 白名单，是因为它来自 electronDist 整目录拷贝，files 规则管不到。
 */
const fs = require('fs');
const path = require('path');

exports.default = async function afterPack(context) {
  const candidates = [
    path.join(context.appOutDir, 'debug.log'),
    path.join(context.appOutDir, 'resources', 'debug.log'),
  ];
  const removed = [];
  for (const p of candidates) {
    if (fs.existsSync(p)) {
      fs.unlinkSync(p);
      removed.push(p);
    }
  }
  if (removed.length) {
    console.log('[afterPack] removed stray debug.log: ' + removed.join(', '));
  } else {
    console.log('[afterPack] no stray debug.log found');
  }
};
