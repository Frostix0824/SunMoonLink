'use strict';

/**
 * SunMoonLink 主进程入口。
 * 职责：窗口生命周期、系统级能力、配置落盘、窗口控制 IPC。
 * 注意：T03 只负责把界面搬进渲染层，这里不要写串流 / 解码 / 网络逻辑。
 */

const path = require('node:path');
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const { app, BrowserWindow, Menu, ipcMain, shell } = require('electron');
const { createConfigStore } = require('./config');

const APP_TITLE = 'SunMoonLink';
const APP_ICON = path.join(__dirname, '..', 'build', 'icon.ico');

let mainWindow = null;
let configStore = null;

/* ---------- T05 阶段 C：串流画面挂进卡片 ----------
 * 只有这一条呈现路径：smcore.exe 自己解码，并把画面作为 overlay 窗口钉在卡片槽位上
 * （和 T04 的 smlrender 用同一套 sml::EmbedHost / Renderer 代码）。主进程只负责：
 * 启动 / 转发 slot 矩形 / 关闭，不碰渲染。
 */
const STREAM_EXE = path.join(__dirname, '..', 'core', 'build', 'Release', 'smcore.exe');
// 验收脚本用的实时回显文件（页面每 100ms 覆盖写一次，带毫秒时间戳）
const RENDER_PROBE_FILE = path.join(__dirname, '..', 'core', 'build', 'testdata', 'slot-rect.json');
const STREAM_LOG = path.join(__dirname, '..', 'core', 'build', 'stream-ui.log');
let renderProc = null;
let renderHostHwnd = null;

const writeRenderLog = (line) => console.log(`[render] ${line}`);

const hwndToHex = (handle) => '0x' + handle.readBigUInt64LE(0).toString(16).toUpperCase();

const renderRectLine = (slot) =>
  `rect ${Math.round(slot.x)} ${Math.round(slot.y)} ${Math.max(1, Math.round(slot.w))} ` +
  `${Math.max(1, Math.round(slot.h))}\n`;

/** 关掉渲染子进程：先发 quit（管道 EOF 也会让它自己退），1.5 秒还不走就强杀。 */
let renderExit = Promise.resolve(); // resolves once the running smcore has really exited

function stopRenderer(reason, graceMs = 6000) {
  const p = renderProc;
  if (!p) return renderExit;
  renderProc = null;
  try {
    if (p.stdin && p.stdin.writable) p.stdin.end('quit\n');
  } catch {
    /* already gone */
  }
  // Grace period covers smcore's own teardown (LiStopConnection + /cancel), otherwise the host
  // keeps the app BUSY and the next launch spirals into "主机上还有应用没结束".
  const killer = setTimeout(() => {
    try {
      p.kill();
    } catch {
      /* nothing to kill */
    }
  }, graceMs);
  killer.unref?.();
  renderExit = new Promise((resolve) => {
    p.once('exit', () => {
      clearTimeout(killer);
      resolve();
    });
  });
  writeRenderLog(`stop (${reason}) pid=${p.pid}`);
  return renderExit;
}

function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 1180,
    height: 760,
    minWidth: 960,
    minHeight: 600,
    title: APP_TITLE,
    icon: fs.existsSync(APP_ICON) ? APP_ICON : undefined,
    backgroundColor: '#0e1014',
    show: false,
    frame: false, // 无边框：标题栏由页面自己画，拖动与按钮走 IPC
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, // 渲染层拿不到 Node
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false
    }
  });

  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.on('closed', () => {
    stopRenderer('window closed');
    mainWindow = null;
  });

  // 最大化状态变化 → 通知渲染层换图标
  const pushMaxState = () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    mainWindow.webContents.send('win:maximized', mainWindow.isMaximized());
  };
  mainWindow.on('maximize', pushMaxState);
  mainWindow.on('unmaximize', pushMaxState);
  mainWindow.on('restore', pushMaxState);

  // 关窗前把没落盘的配置刷下去
  mainWindow.on('close', () => {
    if (configStore) configStore.flush();
  });

  // 渲染层里 a[target=_blank] / window.open 一律交给系统浏览器
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://') || url.startsWith('http://')) shell.openExternal(url);
    return { action: 'deny' };
  });

  mainWindow.loadFile(path.join(__dirname, '..', 'app', 'index.html'));

  // 自动化验证钩子：只有显式带 SML_RENDER_AUTOMOUNT=1 时才自动点一次“挂载”
  if (process.env.SML_RENDER_AUTOMOUNT === '1') {
    mainWindow.webContents.once('did-finish-load', () => {
      setTimeout(() => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('render:automount');
        }
      }, 1200);
    });
  }
}

/** 主进程与渲染层之间的 IPC 注册（统一 "域:动作" 命名） */
function registerIpc() {
  ipcMain.handle('app:info', () => ({
    name: app.getName(),
    version: app.getVersion(),
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
    platform: process.platform,
    arch: process.arch,
    packaged: app.isPackaged
  }));

  /* ---------- 窗口控制 ---------- */
  const win = () => (mainWindow && !mainWindow.isDestroyed() ? mainWindow : null);

  ipcMain.handle('win:minimize', () => {
    const w = win();
    if (w) w.minimize();
  });

  ipcMain.handle('win:toggle-maximize', () => {
    const w = win();
    if (!w) return false;
    if (w.isMaximized()) w.unmaximize();
    else w.maximize();
    return w.isMaximized();
  });

  ipcMain.handle('win:close', () => {
    const w = win();
    if (w) w.close();
  });

  ipcMain.handle('win:is-maximized', () => {
    const w = win();
    return !!(w && w.isMaximized());
  });

  /* ---------- T05 阶段 C：串流画面挂进卡片 ---------- */
  ipcMain.handle('render:mount', async (_event, opts = {}) => {
    const w = win();
    if (!w) return { ok: false, error: 'main window is gone' };
    if (!fs.existsSync(STREAM_EXE)) {
      return { ok: false, error: `smcore.exe not found: ${STREAM_EXE}` };
    }
    const host = opts.host || process.env.SML_STREAM_HOST || '';
    if (!host) return { ok: false, error: '没有主机地址（SML_STREAM_HOST）' };

    // Wait for the previous smcore to finish its own teardown, or the host answers the next
    // /launch with "还有应用没结束".
    await stopRenderer('remount');
    const hwnd = hwndToHex(w.getNativeWindowHandle());
    renderHostHwnd = hwnd;
    const slot = opts.slot || { x: 0, y: 0, w: 320, h: 180 };

    const args = [
      '--host', host,
      '--pin', opts.pin || process.env.SML_STREAM_PIN || '1234',
      '--child-of', hwnd,
      '--slot-rect',
      `${Math.round(slot.x)},${Math.round(slot.y)},${Math.round(slot.w)},${Math.round(slot.h)}`
    ];
    const web = opts.web || process.env.SML_STREAM_WEB;
    if (web) args.push('--web', web);
    const seconds = Number(opts.seconds || process.env.SML_STREAM_SECONDS || 0);
    if (seconds > 0) args.push('--seconds', String(seconds));

    const logFd = fs.openSync(STREAM_LOG, 'w');
    renderProc = spawn(STREAM_EXE, args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true
    });
    renderProc.stdout.on('data', (d) => fs.writeSync(logFd, d));
    renderProc.stderr.on('data', (d) => fs.writeSync(logFd, d));

    renderProc.on('error', (err) => writeRenderLog(`spawn error: ${err.message}`));
    renderProc.on('exit', (code, signal) => {
      writeRenderLog(`exited code=${code} signal=${signal}`);
      try {
        fs.closeSync(logFd);
      } catch {
        /* already closed */
      }
      renderProc = null;
    });
    writeRenderLog(`mount hwnd=${hwnd} slot=${JSON.stringify(slot)} pid=${renderProc.pid}`);
    return { ok: true, hwnd, pid: renderProc.pid };
  });

  ipcMain.handle('render:rect', (_event, payload) => {
    if (!renderProc || !renderProc.stdin || !renderProc.stdin.writable) return { ok: false };
    // 渲染层每 100ms 发一次心跳：要么是 {x,y,w,h}，要么带调试信息的 {rect, css, dpr, inner}
    const slot = payload && payload.rect ? payload.rect : payload;
    if (!slot) return { ok: false };
    renderProc.stdin.write(renderRectLine(slot));
    if (payload && payload.rect) {
      // 实时回显给验收脚本：带时间戳，脚本只认 100ms 内的那条
      try {
        fs.writeFileSync(
          RENDER_PROBE_FILE,
          JSON.stringify({ t: Date.now(), ...payload, hwnd: renderHostHwnd })
        );
      } catch (err) {
        writeRenderLog(`probe write failed: ${err.message}`);
      }
    }
    return { ok: true };
  });

  ipcMain.handle('render:unmount', () => {
    stopRenderer('unmount');
    return { ok: true };
  });

  /* ---------- 配置读写 ---------- */
  // 同步通道：渲染层要在首次渲染前拿到设置，避免先闪一下默认外观
  ipcMain.on('config:get-sync', (event) => {
    event.returnValue = configStore.get();
  });
  ipcMain.handle('config:get', () => configStore.get());
  ipcMain.handle('config:set', (_event, patch) => configStore.set(patch));
  ipcMain.handle('config:reset', () => configStore.reset());
}

// 单实例：重复启动时聚焦已有窗口
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    configStore = createConfigStore(app.getPath('userData'));
    registerIpc();
    Menu.setApplicationMenu(null); // 无边框窗口不需要系统菜单
    createMainWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
    });
  });

  let quitReady = false;
  app.on('before-quit', (event) => {
    if (quitReady) {
      if (configStore) configStore.flush();
      return;
    }
    quitReady = true;
    // Holding the quit for a moment is the only way smcore gets to run its own teardown
    // (LiStopConnection + /cancel). Killing the child on quit leaves the host BUSY.
    event.preventDefault();
    stopRenderer('app quit');
    Promise.race([renderExit, new Promise((resolve) => setTimeout(resolve, 8000))]).then(() => {
      if (configStore) configStore.flush();
      app.quit();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}