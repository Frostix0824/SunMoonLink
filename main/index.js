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

// T07：主进程的 console 平时没人收（用 Start-Process 直接起 electron，没有重定向），
// 所以同一行还要落到文件，才能回答"到底是谁按了停止"。
const writeRenderLog = (line) => {
  console.log(`[render] ${line}`);
  try {
    fs.appendFileSync(
      path.join(__dirname, '..', 'core', 'build', 't07-render.log'),
      `${new Date().toISOString()} [render] ${line}\n`
    );
  } catch {
    /* 诊断写失败不影响功能 */
  }
};

/* ---------- T06 任务 6：把 smcore 的日志读回来给界面 ----------
 * 预算（--bitrate，Moonlight 老口径）和实际视频码率（主机扣完 FEC/音频/开销后的上限）是两个数，
 * 界面必须都显示，所以从 smcore 的输出里解析「协商结果」和每秒统计行，别让界面自己猜。
 */
let statusTimer = null;
let lastStatusJSON = '';

function parseStreamStatus(text) {
  const out = {};
  // 格式后面可能跟一档位深（AV1 Main10 / HEVC Main10），用非贪婪兜住再等到「请求」
  const nego = text.match(/协商结果:\s*(\d+)x(\d+)\s+(\d+)fps\s+(.+?)\s*请求\s*(\d+)\s*kbps\s*（主机侧视频上限\s*(\d+)\s*kbps）/);
  if (nego) {
    out.width = Number(nego[1]);
    out.height = Number(nego[2]);
    out.fps = Number(nego[3]);
    out.format = nego[4];
    out.budgetKbps = Number(nego[5]);
    out.videoCapKbps = Number(nego[6]);
  }
  // 统计行：[ 10s] 收到 579 帧 / 解码 579 / 显示 579 / 平均每帧 27400 字节 / 60.0 fps / ...
  const stat = text.match(/平均每帧\s*(\d+)\s*字节\s*\/\s*([\d.]+)\s*fps/);
  if (stat) {
    out.bytesPerFrame = Number(stat[1]);
    out.actualFps = Number(stat[2]);
    out.mbps = Math.round((Number(stat[1]) * 8 * Number(stat[2])) / 1e6 * 100) / 100;
  }
  const pool = text.match(/hw frame pool:\s*\d+x(\d+)\s*(\S+?),\s*\d+/);
  if (pool) out.pool = pool[2];
  // 收帧心跳三态，取最后一次出现的那条（日志是追加的，旧行不能盖住新状态）：
  //   画面暂停（2 秒没帧，输入停发但不补松）/ 画面恢复 / 连接中断（15 秒，补松 + 需重连）
  const mark = { term: text.lastIndexOf('连接中断'), pause: text.lastIndexOf('画面暂停'), resume: text.lastIndexOf('画面恢复') };
  const lastKey = Object.keys(mark).reduce((a, b) => (mark[b] > mark[a] ? b : a), 'term');
  if (mark[lastKey] >= 0) {
    const line = text.slice(mark[lastKey]).split('\n')[0];
    const sec = line.match(/([\d.]+)\s*秒/);
    if (lastKey === 'term') {
      out.connected = false;
      out.paused = false;
      if (sec) out.stallSec = Number(sec[1]);
    } else if (lastKey === 'pause') {
      out.connected = true;
      out.paused = true;
      if (sec) out.pausedSec = Number(sec[1]);
    } else {
      out.connected = true;
      out.paused = false;
    }
  } else if (nego) {
    out.connected = true;
  }
  return out;
}

function stopStatusWatch() {
  if (statusTimer) clearInterval(statusTimer);
  statusTimer = null;
  lastStatusJSON = '';
}

function startStatusWatch() {
  stopStatusWatch();
  statusTimer = setInterval(() => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    let text = '';
    try {
      text = fs.readFileSync(STREAM_LOG, 'utf8');
    } catch {
      return;
    }
    const status = parseStreamStatus(text);
    const json = JSON.stringify(status);
    if (json === lastStatusJSON) return;
    lastStatusJSON = json;
    mainWindow.webContents.send('render:status', status);
  }, 500);
}

const hwndToHex = (handle) => '0x' + handle.readBigUInt64LE(0).toString(16).toUpperCase();

const renderRectLine = (slot) =>
  `rect ${Math.round(slot.x)} ${Math.round(slot.y)} ${Math.max(1, Math.round(slot.w))} ` +
  `${Math.max(1, Math.round(slot.h))}\n`;

/** 关掉渲染子进程：先发 quit（管道 EOF 也会让它自己退），1.5 秒还不走就强杀。 */
let renderExit = Promise.resolve(); // resolves once the running smcore has really exited
let lastMountOpts = null;          // 重连时按上一次的参数重挂
let hudBuf = '';                   // smcore stdout 的行缓冲（只用来摘 hud 状态行）

/** 让主机把上一次的会话放掉（smcore --release），否则下一次挂载会撞 BUSY。 */
function releaseHost(host, timeoutMs = 10000) {
  return new Promise((resolve) => {
    if (!host || !fs.existsSync(STREAM_EXE)) return resolve(false);
    let done = false;
    const finish = (ok) => {
      if (done) return;
      done = true;
      resolve(ok);
    };
    let p;
    try {
      p = spawn(STREAM_EXE, ['--host', host, '--release'], { stdio: 'ignore', windowsHide: true });
    } catch {
      return resolve(false);
    }
    p.on('error', () => finish(false));
    p.on('exit', (code) => finish(code === 0));
    setTimeout(() => {
      try {
        p.kill();
      } catch {
        /* 已经退了 */
      }
      finish(false);
    }, timeoutMs);
  });
}

function stopRenderer(reason, graceMs = 6000) {
  const p = renderProc;
  stopStatusWatch();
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
    lastMountOpts = opts;
    return doMount(opts);
  });

  /** 重连：先把旧会话从主机上放掉（--release），再挂载。直接连会撞「主机上还有应用没结束」。 */
  ipcMain.handle('render:reconnect', async () => {
    const opts = lastMountOpts || {};
    const host = opts.host || process.env.SML_STREAM_HOST || '';
    await stopRenderer('reconnect');
    const freed = await releaseHost(host);
    writeRenderLog(`reconnect: release(${host}) = ${freed}`);
    if (!lastMountOpts) return { ok: false, error: '没有上一次的挂载参数' };
    return doMount(lastMountOpts);
  });

  async function doMount(opts = {}) {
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
      `${Math.round(slot.x)},${Math.round(slot.y)},${Math.round(slot.w)},${Math.round(slot.h)}`,
      // smcore 的 --seconds 默认 180（跑基准用的），应用里必须显式关掉，
      // 否则任何一次串流都会在整整 3 分钟时被自己停掉、主机返回 FREE。
      '--seconds', '0'
    ];
    const web = opts.web || process.env.SML_STREAM_WEB;
    if (web) args.push('--web', web);
    const seconds = Number(opts.seconds || process.env.SML_STREAM_SECONDS || 0);
    if (seconds > 0) args.push('--seconds', String(seconds));

    // T06 任务 6：界面上的「分辨率 / 帧率 / 码率 / 色彩采样 / 解码器 / HDR」原样交给 smcore。
    // 0 或空 = 不传，用 smcore 自己的默认值（1920x1080 / 60fps / 20000 kbps / 4:2:0 / auto / SDR）。
    const vw = Number(opts.width || 0);
    const vh = Number(opts.height || 0);
    if (vw > 0 && vh > 0) args.push('--width', String(Math.round(vw)), '--height', String(Math.round(vh)));
    const fps = Number(opts.fps || 0);
    if (fps > 0) args.push('--fps', String(Math.round(fps)));
    const bitrate = Number(opts.bitrate || 0);
    if (bitrate > 0) args.push('--bitrate', String(Math.round(bitrate)));
    if (opts.codec && opts.codec !== 'auto') args.push('--codec', String(opts.codec));
    if (Number(opts.color) === 444) args.push('--color', '444');
    if (opts.hdr) args.push('--hdr', 'on');

    const logFd = fs.openSync(STREAM_LOG, 'w');
    hudBuf = '';
    renderProc = spawn(STREAM_EXE, args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true
    });
    renderProc.stdout.on('data', (d) => {
      fs.writeSync(logFd, d);
      // smcore 只在状态变化时打一行 "hud mouse=1 keyboard=0"：
      // mouse = 光标在画面里（能操作，描边亮），keyboard = 键盘在转发（状态行单独写）。
      hudBuf += d.toString('utf8');
      let nl;
      while ((nl = hudBuf.indexOf('\n')) >= 0) {
        const line = hudBuf.slice(0, nl).trim();
        hudBuf = hudBuf.slice(nl + 1);
        const m = /^hud mouse=(\d) keyboard=(\d)$/.exec(line);
        if (m && mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('render:hud', {
            mouse: m[1] === '1',
            keyboard: m[2] === '1'
          });
        }
      }
      if (hudBuf.length > 8192) hudBuf = '';
    });
    renderProc.stderr.on('data', (d) => fs.writeSync(logFd, d));

    renderProc.on('error', (err) => writeRenderLog(`spawn error: ${err.message}`));
    startStatusWatch();
    renderProc.on('exit', (code, signal) => {
      writeRenderLog(`exited code=${code} signal=${signal}`);
      stopStatusWatch();
      try {
        fs.closeSync(logFd);
      } catch {
        /* already closed */
      }
      renderProc = null;
    });
    writeRenderLog(`mount hwnd=${hwnd} slot=${JSON.stringify(slot)} pid=${renderProc.pid}`);
    writeRenderLog(`args=${args.join(' ')}`);
    return { ok: true, hwnd, pid: renderProc.pid };
  }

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

  ipcMain.on('render:hover', (_event, on) => {
    // 任务 B：网页层判断光标在不在画面矩形里，只递一个布尔值；坐标仍由 C++ 用 GetCursorPos 取。
    if (!renderProc || !renderProc.stdin || !renderProc.stdin.writable) return;
    renderProc.stdin.write(on ? 'hover 1\n' : 'hover 0\n');
  });

  ipcMain.handle('render:unmount', (_event, info) => {
    // T07: 卸载等于断流，把触发点和视图状态落到文件里（主进程 console 平时没人收）。
    try {
      fs.appendFileSync(
        path.join(__dirname, '..', 'core', 'build', 't07-unmount.log'),
        `${new Date().toISOString()} ${
          info && typeof info === 'object' ? JSON.stringify(info) : String(info || '')
        }\n`
      );
    } catch {
      /* 诊断写失败不影响功能 */
    }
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