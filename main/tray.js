'use strict';

/**
 * 托盘：整个产品只允许有这一个图标。
 * core 以服务方式跑（服务不出现在托盘），基地版 GUI 不打包，所以不存在第二个图标。
 */

const { Tray, Menu, nativeImage } = require('electron');

const STATE_TEXT = {
  running: '运行中',
  stopped: '已停止',
  error: '异常',
  'not-installed': '服务未安装'
};

let tray = null;

function buildMenu({ status, primaryIp, onOpenMain, onOpenHost, onStart, onStop, onQuit }) {
  const state = status ? status.state : 'stopped';
  const text = STATE_TEXT[state] || state;
  return Menu.buildFromTemplate([
    { label: '打开主界面', click: onOpenMain },
    { type: 'separator' },
    { label: `本机是否可被连接：${text}`, enabled: false },
    { label: primaryIp ? `本机地址：${primaryIp}` : '本机地址：未找到', enabled: false },
    {
      label: '让别人连我（配对 / 地址）',
      click: onOpenHost
    },
    { type: 'separator' },
    { label: '启动服务', enabled: state !== 'running' && state !== 'not-installed', click: onStart },
    { label: '停止服务', enabled: state === 'running', click: onStop },
    { type: 'separator' },
    { label: '退出 SunMoonLink', click: onQuit }
  ]);
}

function createTray(opts) {
  if (tray) return tray;
  const img = nativeImage.createFromPath(opts.icon);
  tray = new Tray(img.isEmpty() ? nativeImage.createEmpty() : img);
  tray.setToolTip('SunMoonLink');
  applyTray({ ...opts, status: opts.status });
  return tray;
}

function applyTray(opts) {
  if (!tray) return;
  const state = opts.status ? opts.status.state : 'stopped';
  tray.setToolTip(`SunMoonLink · ${STATE_TEXT[state] || state}${opts.primaryIp ? ' · ' + opts.primaryIp : ''}`);
  tray.setContextMenu(buildMenu(opts));
}

function destroyTray() {
  if (tray) {
    tray.destroy();
    tray = null;
  }
}

module.exports = { createTray, applyTray, destroyTray };