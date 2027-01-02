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

function buildMenu({
  status, primaryIp, admission,
  onOpenMain, onOpenHost, onStart, onStop, onQuit,
  onDisconnectSession, onPauseAdmission, onResumeAdmission
}) {
  const state = status ? status.state : 'stopped';
  const text = STATE_TEXT[state] || state;
  const local = !!(admission && admission.ok);
  const paused = local && !!admission.paused && Number(admission.remaining_seconds) > 0;
  const remain = paused ? Math.max(0, Math.round(Number(admission.remaining_seconds) || 0)) : 0;
  const pauseSeconds = (admission && Number(admission.pauseSeconds) > 0)
    ? Math.round(Number(admission.pauseSeconds))
    : 300;

  const items = [
    { label: '打开主界面', click: onOpenMain },
    { type: 'separator' },
    { label: `本机是否可被连接：${text}`, enabled: false },
    { label: primaryIp ? `本机地址：${primaryIp}` : '本机地址：未找到', enabled: false },
    { label: '配对…', click: onOpenHost },
    { type: 'separator' }
  ];

  /* 0.13.1：三项只在本机就是被控端（47990 带本地 token 读得到 /api/runtime/admission）时可用；
     读不到就灰显并注明「本机未在被控」。剩余秒数就地写在菜单项里。 */
  if (local) {
    items.push(
      { label: '断开当前会话', click: onDisconnectSession },
      {
        label: paused ? `暂停接受新连接（已暂停 · 剩余 ${remain} 秒）` : `暂停接受新连接 ${pauseSeconds} 秒`,
        enabled: !paused,
        click: onPauseAdmission
      },
      { label: paused ? `解除暂停（剩余 ${remain} 秒）` : '解除暂停', click: onResumeAdmission }
    );
  } else {
    items.push(
      { label: '断开当前会话', enabled: false, click: onDisconnectSession },
      { label: `暂停接受新连接 ${pauseSeconds} 秒`, enabled: false, click: onPauseAdmission },
      { label: '解除暂停', enabled: false, click: onResumeAdmission },
      { label: '本机未在被控', enabled: false }
    );
  }

  items.push(
    { type: 'separator' },
    { label: '启动服务', enabled: state !== 'running' && state !== 'not-installed', click: onStart },
    { label: '停止服务', enabled: state === 'running', click: onStop },
    { type: 'separator' },
    { label: '退出 SunMoonLink', click: onQuit }
  );
  return Menu.buildFromTemplate(items);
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
  let tip = `SunMoonLink · ${STATE_TEXT[state] || state}${opts.primaryIp ? ' · ' + opts.primaryIp : ''}`;
  const a = opts.admission;
  if (a && a.ok && a.paused && Number(a.remaining_seconds) > 0) {
    tip += ` · 已暂停接受新连接（剩余 ${Math.max(0, Math.round(Number(a.remaining_seconds) || 0))} 秒）`;
  }
  tray.setToolTip(tip);
}

/** 托盘气泡：操作结果贴在托盘上，不往别的页面底部塞提示。 */
function notify(title, content) {
  if (!tray) return false;
  try {
    tray.displayBalloon({ iconType: 'info', title: title || 'SunMoonLink', content: String(content || '') });
    return true;
  } catch {
    return false;
  }
}

function destroyTray() {
  if (tray) {
    tray.destroy();
    tray = null;
    lastOpts = null;
  }
}

module.exports = { createTray, applyTray, destroyTray, notify };
