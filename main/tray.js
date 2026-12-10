'use strict';

/**
 * 托盘：整个产品只允许有这一个图标。
 * core 以服务方式跑（服务不出现在托盘），基地版 GUI 不打包，所以不存在第二个图标。
 *
 * 菜单不提前钉死：右键事件里先等 onBeforeMenu（主进程刷一次状态），再弹最新菜单。
 * 这样状态不用定时器也不会过期。
 */

const { Tray, Menu, nativeImage } = require('electron');

const STATE_TEXT = {
  running: '运行中',
  stopped: '已停止',
  error: '异常',
  'not-installed': '服务未安装'
};

let tray = null;
let lastOpts = null;
let popping = false;

function buildMenu({ status, primaryIp, onOpenMain, onOpenHost, onStart, onStop, onQuit }) {
  const state = status ? status.state : 'stopped';
  const text = STATE_TEXT[state] || state;
  return Menu.buildFromTemplate([
    { label: '打开主界面', click: onOpenMain },
    { type: 'separator' },
    { label: `本机是否可被连接：${text}`, enabled: false },
    { label: primaryIp ? `本机地址：${primaryIp}` : '本机地址：未找到', enabled: false },
    {
      label: '配对…',
      click: onOpenHost
    },
    { type: 'separator' },
    { label: '启动服务', enabled: state !== 'running' && state !== 'not-installed', click: onStart },
    { label: '停止服务', enabled: state === 'running', click: onStop },
    { type: 'separator' },
    { label: '退出 SunMoonLink', click: onQuit }
  ]);
}

/** 右键弹出前刷一次，再用最新 opts 建菜单 */
async function popupMenu() {
  if (!tray || popping) return;
  popping = true;
  try {
    const opts = lastOpts;
    if (opts && typeof opts.onBeforeMenu === 'function') {
      try {
        await opts.onBeforeMenu();
      } catch { /* 取不到状态就用上一次的菜单，别把菜单卡住 */ }
    }
    if (!tray || !lastOpts) return;
    tray.popUpContextMenu(buildMenu(lastOpts));
  } finally {
    popping = false;
  }
}

function createTray(opts) {
  if (tray) return tray;
  const img = nativeImage.createFromPath(opts.icon);
  tray = new Tray(img.isEmpty() ? nativeImage.createEmpty() : img);
  tray.setToolTip('SunMoonLink');
  // 不设 setContextMenu：菜单改成右键时现建，免得弹出一份过期状态
  tray.on('right-click', () => { void popupMenu(); });
  applyTray(opts);
  return tray;
}

function applyTray(opts) {
  lastOpts = opts;
  if (!tray) return;
  const state = opts.status ? opts.status.state : 'stopped';
  tray.setToolTip(`SunMoonLink · ${STATE_TEXT[state] || state}${opts.primaryIp ? ' · ' + opts.primaryIp : ''}`);
}

function destroyTray() {
  if (tray) {
    tray.destroy();
    tray = null;
    lastOpts = null;
  }
}

module.exports = { createTray, applyTray, destroyTray };
