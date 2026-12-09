'use strict';

/**
 * SunMoonLink 主进程入口。
 * 职责：窗口生命周期、系统级能力、配置落盘、窗口控制 IPC。
 * 注意：T03 只负责把界面搬进渲染层，这里不要写串流 / 解码 / 网络逻辑。
 */

const path = require('node:path');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const { spawn } = require('node:child_process');
const { app, BrowserWindow, Menu, ipcMain, shell } = require('electron');
const { createConfigStore } = require('./config');
const { HostManager } = require('./host');
const trayMod = require('./tray');

const APP_TITLE = 'SunMoonLink';
const APP_ICON = path.join(__dirname, '..', 'build', 'icon.ico');

// 开机自启以 `SunMoonLink.exe --tray` 拉起：只驻托盘，不弹主窗口
const startToTray = process.argv.includes('--tray');

let mainWindow = null;
let configStore = null;

/**
 * 写/删 Windows 开机自启（HKCU Run，键名由 Electron 取 app.getName()=SunMoonLink）。
 * 只在打包态落注册表：开发态 process.execPath 是 electron.exe，写进去会污染安装版的 Run 项。
 */
function applyLoginItem(enabled) {
  if (!app.isPackaged) return { ok: true, skipped: 'dev' };
  try {
    app.setLoginItemSettings({
      openAtLogin: !!enabled,
      path: process.execPath,
      args: ['--tray']
    });
    return { ok: true, openAtLogin: !!enabled };
  } catch (e) {
    return { ok: false, error: String(e && e.message) };
  }
}

/* ---------- 阶段 B：被控端（core 以服务运行） ---------- */
let hostManager = null;
let hostWindow = null;
let trayAlive = false;
let trayTimer = null;

function createHostWindow() {
  if (hostWindow && !hostWindow.isDestroyed()) {
    hostWindow.show();
    hostWindow.focus();
    return hostWindow;
  }
  hostWindow = new BrowserWindow({
    width: 900,
    height: 860,
    title: '让别人连我 · SunMoonLink',
    icon: fs.existsSync(APP_ICON) ? APP_ICON : undefined,
    backgroundColor: '#0e1014',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'host-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  hostWindow.once('ready-to-show', () => hostWindow.show());
  hostWindow.on('closed', () => {
    hostWindow = null;
  });
  hostWindow.loadFile(path.join(__dirname, '..', 'app', 'host.html'));
  return hostWindow;
}

async function refreshTray() {
  if (!hostManager) return;
  let status = null;
  let primaryIp = null;
  try {
    status = await hostManager.status();
    primaryIp = (await hostManager.addresses()).primary;
  } catch (e) {
    status = { state: 'error', note: String(e && e.message) };
  }
  trayMod.applyTray({
    icon: APP_ICON,
    status,
    primaryIp,
    onOpenMain: () => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.show();
        mainWindow.focus();
      } else {
        createMainWindow();
      }
    },
    onOpenHost: () => createHostWindow(),
    onStart: async () => {
      await hostManager.start();
      setTimeout(refreshTray, 1500);
    },
    onStop: async () => {
      await hostManager.stop();
      setTimeout(refreshTray, 1500);
    },
    onQuit: () => {
      trayAlive = false;
      if (trayTimer) clearInterval(trayTimer);
      trayMod.destroyTray();
      app.quit();
    }
  });
}

function registerHostIpc() {
  ipcMain.handle('host:status', () => hostManager.status());
  ipcMain.handle('host:start', () => hostManager.start());
  ipcMain.handle('host:stop', () => hostManager.stop());
  ipcMain.handle('host:addresses', () => hostManager.addresses());
  ipcMain.handle('host:identity', () => hostManager.identity());
  ipcMain.handle('host:clients', () => hostManager.clients());
  ipcMain.handle('host:logs', (_e, n) => hostManager.logTail(Number(n) || 120));
  ipcMain.handle('host:pin', async (_e, p) => {
    try {
      return await hostManager.api.savePin(p.pin, p.name);
    } catch (e) {
      return { error: String(e && e.message) };
    }
  });
  ipcMain.handle('host:open-client', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.show();
      mainWindow.focus();
    }
    return true;
  });
  ipcMain.handle('host:close', () => {
    if (hostWindow && !hostWindow.isDestroyed()) hostWindow.close();
  });
}

/* ---------- T05 阶段 C：串流画面挂进卡片 ----------
 * 只有这一条呈现路径：smcore.exe 自己解码，并把画面作为 overlay 窗口钉在卡片槽位上
 * （和 T04 的 smlrender 用同一套 sml::EmbedHost / Renderer 代码）。主进程只负责：
 * 启动 / 转发 slot 矩形 / 关闭，不碰渲染。
 */
/* 打包后 core 不在 asar 里：由 package.json 的 extraResources 落到 resources\core，
 * 所以安装版必须走 process.resourcesPath；开发时还是直接跑 core/build/Release。
 * 以前这里只认 __dirname/../core/...，进 asar 后 fs.existsSync 永远 false，
 * 表现就是点配对闪一下就报 pair_failed（串流同理）。 */
const STREAM_EXE = app.isPackaged
  ? path.join(process.resourcesPath, 'core', 'smcore.exe')
  : path.join(__dirname, '..', 'core', 'build', 'Release', 'smcore.exe');
/* 运行期要写的东西（日志 / 探针回显）不能再往 core/build 里塞：安装版那里在 Program Files 下（只读），
 * 开发版还是原位置，验收脚本的路径保持不变。 */
const CORE_WORK_DIR = app.isPackaged
  ? path.join(app.getPath('userData'), 'core-build')
  : path.join(__dirname, '..', 'core', 'build');
// 验收脚本用的实时回显文件（页面每 100ms 覆盖写一次，带毫秒时间戳）
const RENDER_PROBE_FILE = path.join(CORE_WORK_DIR, 'testdata', 'slot-rect.json');
const STREAM_LOG = path.join(CORE_WORK_DIR, 'stream-ui.log');
let renderHostHwnd = null;

/* ---------- T07 带宽平分：多会话 ----------
 * 一台设备有几块屏就开几路 smcore，所以主进程不能再只有一个全局 renderProc。
 * 每一路用 key 区分（渲染层传 "tab<id>"），日志、状态、hud、矩形、关闭全部按 key 走。
 */
const sessions = new Map(); // key -> { key, proc, logPath, logFd, hudBuf, statusTimer, lastStatusJSON, opts }

function sessionLogPath(key) {
  if (key === 'default') return STREAM_LOG;
  const safe = String(key).replace(/[^a-zA-Z0-9_-]/g, '_');
  return path.join(path.dirname(STREAM_LOG), `stream-ui.${safe}.log`);
}

// T07：主进程的 console 平时没人收（用 Start-Process 直接起 electron，没有重定向），
// 所以同一行还要落到文件，才能回答"到底是谁按了停止"。
const writeRenderLog = (line) => {
  console.log(`[render] ${line}`);
  try {
    fs.appendFileSync(
      path.join(CORE_WORK_DIR, 't07-render.log'),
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

function stopStatusWatch(key) {
  const s = sessions.get(key);
  if (s && s.statusTimer) clearInterval(s.statusTimer);
  if (s) {
    s.statusTimer = null;
    s.lastStatusJSON = '';
  }
}

/** 只读日志尾部：串流日志一直涨，以前每 500 ms 同步整份读，文件大了就把主进程按住。
 *  现在异步读最后 64 KB，够解析协商结果和每秒统计行。 */
async function readLogTail(file, maxBytes = 64 * 1024) {
  let fh = null;
  try {
    fh = await fsp.open(file, 'r');
    const st = await fh.stat();
    const len = Math.min(st.size, maxBytes);
    if (len <= 0) return '';
    const buf = Buffer.allocUnsafe(len);
    await fh.read(buf, 0, len, st.size - len);
    return buf.toString('utf8');
  } catch {
    return null;
  } finally {
    if (fh) await fh.close().catch(() => {});
  }
}

function startStatusWatch(key) {
  const s = sessions.get(key);
  if (!s) return;
  stopStatusWatch(key);
  s.statusTimer = setInterval(() => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    const cur = sessions.get(key);
    if (!cur || cur.reading) return;
    cur.reading = true;
    readLogTail(cur.logPath)
      .then((text) => {
        if (text === null) return;
        // 读的过程中这一路可能已经被换掉/关掉了
        if (sessions.get(key) !== cur) return;
        const status = parseStreamStatus(text);
        status.key = key;
        const json = JSON.stringify(status);
        if (json === cur.lastStatusJSON) return;
        cur.lastStatusJSON = json;
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('render:status', status);
      })
      .catch(() => {
        /* 读日志失败下一拍再试 */
      })
      .finally(() => {
        cur.reading = false;
      });
  }, 500);
}

const hwndToHex = (handle) => '0x' + handle.readBigUInt64LE(0).toString(16).toUpperCase();

const renderRectLine = (slot) =>
  `rect ${Math.round(slot.x)} ${Math.round(slot.y)} ${Math.max(1, Math.round(slot.w))} ` +
  `${Math.max(1, Math.round(slot.h))}\n`;

/** 关掉一路渲染子进程：先发 quit（管道 EOF 也会让它自己退），1.5 秒还不走就强杀。 */
let renderExit = Promise.resolve(); // resolves once the running smcore(s) have really exited
let lastMountOpts = null;          // 重连时按上一次的参数重挂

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

function stopSession(key, reason, graceMs = 6000) {
  const s = sessions.get(key);
  if (!s) return Promise.resolve();
  sessions.delete(key);
  if (s.statusTimer) clearInterval(s.statusTimer);
  const p = s.proc;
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
  writeRenderLog(`stop(${key}) (${reason}) pid=${p.pid}`);
  return new Promise((resolve) => {
    p.once('exit', () => {
      clearTimeout(killer);
      resolve();
    });
  });
}

function stopAllSessions(reason, graceMs = 6000) {
  const keys = [...sessions.keys()];
  if (!keys.length) return renderExit;
  renderExit = Promise.all(keys.map((k) => stopSession(k, reason, graceMs))).then(() => undefined);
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
    stopAllSessions('window closed');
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

  // 设置页「开机自动启动」开关：落配置 + 立即写/删 HKCU Run
  ipcMain.handle('app:set-autostart', (_event, enabled) => {
    const on = !!enabled;
    if (configStore) configStore.set({ autoStart: on });
    return applyLoginItem(on);
  });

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
  ipcMain.handle('render:reconnect', async (_event, payload = {}) => {
    const key = (payload && payload.key) || 'default';
    const s = sessions.get(key);
    const base = (s && s.opts) || lastMountOpts || {};
    // 槽位用渲染层刚算的当前矩形：挂载时的旧 slot 可能已经过期（窗口动过、卡片尺寸变了），
    // 拿旧值会让画面停在错误尺寸上（实测重连后尺寸和首次不一致就是这么来的）。
    const opts = { ...base };
    if (payload && payload.slot) opts.slot = payload.slot;
    const host = opts.host || process.env.SML_STREAM_HOST || '';
    await stopSession(key, 'reconnect');
    const freed = await releaseHost(host);
    writeRenderLog(`reconnect(${key}): release(${host}) = ${freed} slot=${JSON.stringify(opts.slot)}`);
    if (!s && !lastMountOpts) return { ok: false, error: '没有上一次的挂载参数' };
    return doMount(opts);
  });

  async function doMount(opts = {}, attempt = 0) {
    const w = win();
    if (!w) return { ok: false, error: 'main window is gone' };
    if (!fs.existsSync(STREAM_EXE)) {
      return { ok: false, error: `smcore.exe not found: ${STREAM_EXE}` };
    }
    const host = opts.host || process.env.SML_STREAM_HOST || '';
    if (!host) return { ok: false, error: '没有主机地址（SML_STREAM_HOST）' };

    // 同一个 key 重复挂载才需要等上一路收尾；别的 key 各自独立，互不影响（多屏并行靠这个）。
    const key = opts.key || 'default';
    await stopSession(key, 'remount');
    // V0.1：设备内恒一路。渲染层切标签时会把上一路断掉，这里再兜一次，防止旧的还没收干净就并发
    // 去打主机（Sunshine 一个实例只接受一路，撞上去就是「还有应用没结束」）。
    const others = [...sessions.keys()].filter((k) => k !== key);
    if (others.length) {
      writeRenderLog(`mount(${key}) 先停掉其它会话: ${others.join(',')}`);
      await Promise.all(others.map((k) => stopSession(k, 'switch')));
    }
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

    /* 带宽平分（设备内）：总预算 ÷ 本设备屏数，主进程算好再传给 smcore。
     * 只按屏数平分，不做多设备动态调整——动态调整必须重挂，会直接断流。
     */
    const totalKbps = Number(opts.bitrateTotal || 0);
    const screens = Math.max(1, Math.round(Number(opts.screenCount) || 1));
    let bitrate = Number(opts.bitrate || 0);
    let share = null;
    if (totalKbps > 0 && screens > 1) {
      bitrate = Math.max(1000, Math.floor(totalKbps / screens));
      share = { totalKbps, screens, perKbps: bitrate };
    }
    if (bitrate > 0) args.push('--bitrate', String(Math.round(bitrate)));
    if (opts.codec && opts.codec !== 'auto') args.push('--codec', String(opts.codec));
    if (Number(opts.color) === 444) args.push('--color', '444');
    if (opts.hdr) args.push('--hdr', 'on');

    // 音频只出一路：已经有别的会话在跑，这一路就关掉音频，否则两份系统音频叠在一起。
    const noAudio = [...sessions.keys()].some((k) => k !== key);
    if (noAudio) args.push('--no-audio');

    const logPath = sessionLogPath(key);
    // 安装版的日志目录在 userData 下，第一次跑还不存在
    try {
      fs.mkdirSync(path.dirname(logPath), { recursive: true });
    } catch {
      /* 建不出来就让下面的 openSync 自己报错 */
    }
    const logFd = fs.openSync(logPath, 'w');
    const proc = spawn(STREAM_EXE, args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true
    });
    const sess = {
      key,
      proc,
      logPath,
      logFd,
      hudBuf: '',
      statusTimer: null,
      lastStatusJSON: '',
      opts: { ...opts, bitrate: bitrate || opts.bitrate, noAudio, share }
    };
    sessions.set(key, sess);

    proc.stdout.on('data', (d) => {
      fs.writeSync(logFd, d);
      // smcore 只在状态变化时打一行 "hud mouse=1 keyboard=0"：
      // mouse = 光标在画面里（能操作，描边亮），keyboard = 键盘在转发（状态行单独写）。
      sess.hudBuf += d.toString('utf8');
      let nl;
      while ((nl = sess.hudBuf.indexOf('\n')) >= 0) {
        const line = sess.hudBuf.slice(0, nl).trim();
        sess.hudBuf = sess.hudBuf.slice(nl + 1);
        const m = /^hud mouse=(\d) keyboard=(\d)$/.exec(line);
        if (m && mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('render:hud', {
            key,
            mouse: m[1] === '1',
            keyboard: m[2] === '1'
          });
        }
        // 主机侧同一时刻只接受一路桌面会话：切换标签时旧会话刚退出，主机的应用状态可能还没回落，
        // 新的 /launch 就会拿到「主机上还有应用没结束」。这属于时序竞争，不是用户错误，
        // 所以自动 release 后再试一次（只一次），失败才判死——切标签不该给用户看报错。
        if (line.includes('主机上还有应用没结束') && !sess.busyHandled) {
          sess.busyHandled = true;
          if (attempt < 1) {
            writeRenderLog(`mount(${key}) 撞上主机未回落，release 后重试一次`);
            setTimeout(async () => {
              await stopSession(key, 'host busy retry');
              await releaseHost(host);
              await doMount({ ...opts, key }, attempt + 1);
            }, 400);
          } else if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('render:status', {
              key,
              connected: false,
              fatal: true,
              reason: '主机同一时刻只允许一路桌面串流，这一路没能启动'
            });
            setTimeout(() => stopSession(key, 'host busy'), 200);
          }
        }
      }
      if (sess.hudBuf.length > 8192) sess.hudBuf = '';
    });
    proc.stderr.on('data', (d) => fs.writeSync(logFd, d));

    proc.on('error', (err) => writeRenderLog(`spawn error(${key}): ${err.message}`));
    startStatusWatch(key);
    proc.on('exit', (code, signal) => {
      writeRenderLog(`exited(${key}) code=${code} signal=${signal}`);
      const cur = sessions.get(key);
      if (cur !== sess) return;   // 已被 stopSession 摘掉，别二次清理
      sessions.delete(key);
      if (sess.statusTimer) clearInterval(sess.statusTimer);
      try {
        fs.closeSync(logFd);
      } catch {
        /* already closed */
      }
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('render:status', { key, connected: false, exited: true });
      }
    });
    writeRenderLog(`mount(${key}) hwnd=${hwnd} slot=${JSON.stringify(slot)} pid=${proc.pid}`);
    writeRenderLog(`args(${key})=${args.join(' ')}`);
    return { ok: true, hwnd, pid: proc.pid, key, bitrate, noAudio, share };
  }

  ipcMain.handle('render:rect', (_event, payload) => {
    const key = (payload && payload.key) || 'default';
    const sess = sessions.get(key);
    if (!sess || !sess.proc.stdin || !sess.proc.stdin.writable) return { ok: false };
    // 渲染层每 100ms 发一次心跳：要么是 {x,y,w,h}，要么带调试信息的 {rect, css, dpr, inner}
    const slot = payload && payload.rect ? payload.rect : payload;
    if (!slot) return { ok: false };
    sess.proc.stdin.write(renderRectLine(slot));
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

  ipcMain.on('render:hover', (_event, payload) => {
    // 悬停判定已改由 C++ 自己算（GetCursorPos + 镜头矩形），这个通道只为兼容旧页面保留。
    const key = (payload && payload.key) || 'default';
    const sess = sessions.get(key);
    if (!sess || !sess.proc.stdin || !sess.proc.stdin.writable) return;
    const on = typeof payload === 'object' ? !!payload.on : !!payload;
    sess.proc.stdin.write(on ? 'hover 1\n' : 'hover 0\n');
  });

  ipcMain.handle('render:unmount', async (_event, info) => {
    const key = (info && info.key) || 'default';
    // T07: 卸载等于断流，把触发点和视图状态落到文件里（主进程 console 平时没人收）。
    try {
      fs.appendFileSync(
        path.join(CORE_WORK_DIR, 't07-unmount.log'),
        `${new Date().toISOString()} key=${key} ${
          info && typeof info === 'object' ? JSON.stringify(info) : String(info || '')
        }\n`
      );
    } catch {
      /* 诊断写失败不影响功能 */
    }
    await stopSession(key, 'unmount');
    return { ok: true, remain: sessions.size };
  });

  /* ---------- 配置读写 ---------- */
  // 同步通道：渲染层要在首次渲染前拿到设置，避免先闪一下默认外观
  ipcMain.on('config:get-sync', (event) => {
    event.returnValue = configStore.get();
  });
  ipcMain.handle('config:get', () => configStore.get());
  ipcMain.handle('config:set', (_event, patch) => configStore.set(patch));
  ipcMain.handle('config:reset', () => configStore.reset());

  /* ---------- T08：设备列表 + 真实配对 ----------
   * 配对不自己实现协议：起一个 smcore --pair，它复用串流那条路走完 5 步。
   * 主进程只做参数校验和退出码翻译，界面拿 code 决定提示哪一种。
   */
  ipcMain.handle('devices:list', () => configStore.listDevices());
  ipcMain.handle('devices:add', (_event, dev) => configStore.addDevice(dev));
  ipcMain.handle('devices:update', (_event, payload) => {
    const p = payload && typeof payload === 'object' ? payload : {};
    return configStore.updateDevice(p.id, p.patch);
  });
  ipcMain.handle('devices:remove', (_event, id) => configStore.removeDevice(id));
  ipcMain.handle('devices:clear', () => configStore.clearDevices());
  ipcMain.handle('devices:pair', (_event, payload) => pairDevice(payload));
  // 用户不想等了：掐掉正在跑的 smcore --pair，让上层立刻拿到 cancelled
  ipcMain.handle('devices:paircancel', () => cancelPair());
}

/* T08：把 smcore --pair 的退出码翻成界面能用的 code。
 * 10 连不上 / 11 主机没响应 / 12 PIN 不对 / 13 主机上有没做完的配对 / 14 其它 */
const PAIR_CODE_BY_EXIT = {
  0: 'ok',
  10: 'unreachable',
  11: 'no_response',
  12: 'pin_wrong',
  13: 'pairing_busy',
  14: 'pair_failed'
};

let pairProc = null;
let pairStop = null;   // 当前这一单的「手动取消」入口，配对结束后清空

/* 界面点取消时调用：立刻结束等待，不调 smcore --cancel（那会抹掉主机上的配对记录） */
function cancelPair() {
  if (!pairStop) return { ok: true, code: 'idle' };
  pairStop();
  return { ok: true, code: 'cancelled' };
}

function pairDevice(payload) {
  const host = String((payload && payload.host) || '').trim();
  const pin = String((payload && payload.pin) || '').trim();
  const name = String((payload && payload.name) || '').trim();
  const isIPv4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/.test(host);

  return new Promise((resolve) => {
    if (!isIPv4) return resolve({ ok: false, code: 'bad_host' });
    if (!pin) return resolve({ ok: false, code: 'bad_pin' });
    if (!fs.existsSync(STREAM_EXE)) return resolve({ ok: false, code: 'pair_failed', error: 'smcore.exe 不存在' });

    // 同一时刻只允许一个配对：上一单没结束就掐掉，避免主机上堆两条待批准请求。
    if (pairProc) {
      try {
        pairProc.kill();
      } catch {
        /* 已经退了 */
      }
      pairProc = null;
    }

    const args = [
      '--pair',
      '--host', host,
      '--pin', pin,
      '--connect-timeout', '5000',   // 连不上要在 5 秒内出结论，不跟系统重传耗 21 秒
      '--pair-timeout', '60',
      '--device-name', name || `SunMoonLink-${host}`
    ];
    let proc;
    try {
      proc = spawn(STREAM_EXE, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    } catch (err) {
      return resolve({ ok: false, code: 'pair_failed', error: String(err && err.message) });
    }
    pairProc = proc;
    let out = '';
    let settled = false;
    const finish = (res) => {
      if (settled) return;
      settled = true;
      pairStop = null;
      if (pairProc === proc) pairProc = null;
      // 留一份最后一次配对的完整输出：界面只给一句提示，排障时得看这个
      try {
        fs.writeFileSync(path.join(path.dirname(STREAM_EXE), 'pair-last.log'),
          `[${new Date().toISOString()}] host=${host} name=${name || '-'} exit=${res.exit ?? '-'} code=${res.code}\n${out}\n`, 'utf8');
      } catch {
        /* 日志写不了不影响结果 */
      }
      resolve(res);
    };
    pairStop = () => {
      try {
        proc.kill();
      } catch {
        /* 已经退了 */
      }
      finish({ ok: false, code: 'cancelled' });
    };
    proc.stdout.on('data', (d) => {
      out += d.toString('utf8');
    });
    proc.stderr.on('data', (d) => {
      out += d.toString('utf8');
    });
    proc.on('error', (err) => finish({ ok: false, code: 'pair_failed', error: String(err && err.message) }));
    proc.on('exit', (code) => {
      const m = out.match(/SMLPAIR result=(\w+)/);
      const result = m ? m[1] : PAIR_CODE_BY_EXIT[code] || 'pair_failed';
      if (result === 'ok' || result === 'already_paired') return finish({ ok: true, code: 'ok', result });
      const mapped = result === 'already_paired' ? 'ok' : result;
      finish({ ok: false, code: mapped, exit: code, detail: out.slice(-400) });
    });
    // 兜底：smcore 自己最长 5 + 60 秒，这里再多给 20 秒
    setTimeout(() => {
      if (settled) return;
      try {
        proc.kill();
      } catch {
        /* 已经退了 */
      }
      finish({ ok: false, code: 'no_response', detail: 'pair process timeout' });
    }, 85000).unref?.();
  });
}

/* ---------- 0.1.3 诊断：主进程事件循环延迟 ----------
 * 界面「每隔一段时间无响应几秒」的根因是主进程被同步调用（powershell 枚举网卡、sc 查服务）按住，
 * 这种卡顿靠肉眼很难复现。这里每 500 ms 打一次点，算实际间隔和期望间隔的差（lag）：
 * 每 30 秒把窗口内的最大值和超标次数写进 userData\loop-lag.log，也能从 IPC diag:lag 现取。
 */
const LAG_SAMPLE_MS = 500;
const lagStats = { max: 0, over50: 0, over200: 0, samples: 0 };
let lagLogPath = '';

function startLoopLagProbe() {
  let last = process.hrtime.bigint();
  const sample = setInterval(() => {
    const now = process.hrtime.bigint();
    const dt = Number(now - last) / 1e6;
    last = now;
    const lag = Math.max(0, dt - LAG_SAMPLE_MS);
    lagStats.samples += 1;
    if (lag > lagStats.max) lagStats.max = lag;
    if (lag > 50) lagStats.over50 += 1;
    if (lag > 200) lagStats.over200 += 1;
  }, LAG_SAMPLE_MS);
  sample.unref?.();

  const flush = setInterval(() => {
    const line =
      `${new Date().toISOString()} samples=${lagStats.samples} max=${lagStats.max.toFixed(1)}ms ` +
      `over50=${lagStats.over50} over200=${lagStats.over200}`;
    try {
      fs.appendFileSync(lagLogPath, line + '\n');
    } catch {
      /* 写不进文件也不影响运行，IPC 还能现取 */
    }
    lagStats.max = 0;
    lagStats.over50 = 0;
    lagStats.over200 = 0;
    lagStats.samples = 0;
  }, 30000);
  flush.unref?.();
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
    lagLogPath = path.join(app.getPath('userData'), 'loop-lag.log');
    startLoopLagProbe();
    registerIpc();
    hostManager = new HostManager({ app });
    registerHostIpc();
    Menu.setApplicationMenu(null); // 无边框窗口不需要系统菜单

    // 首次启动按配置写一次自启（默认开）；setLoginItemSettings 幂等且会自动纠正安装路径
    applyLoginItem(configStore.get().autoStart !== false);

    // --tray（开机自启）只驻托盘，不弹主窗口；托盘菜单可随时打开主界面
    if (!startToTray) createMainWindow();

    // 托盘：唯一图标。状态每 8 秒刷新一次（服务状态 + 本机地址）
    trayMod.createTray({
      icon: APP_ICON,
      status: { state: 'stopped' },
      primaryIp: null,
      onOpenMain: () => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.show();
          mainWindow.focus();
        }
      },
      onOpenHost: () => createHostWindow(),
      onStart: () => hostManager.start().then(() => setTimeout(refreshTray, 1500)),
      onStop: () => hostManager.stop().then(() => setTimeout(refreshTray, 1500)),
      onQuit: () => {
        trayAlive = false;
        if (trayTimer) clearInterval(trayTimer);
        trayMod.destroyTray();
        app.quit();
      }
    });
    trayAlive = true;
    refreshTray();
    trayTimer = setInterval(refreshTray, 8000);

    // 首次运行（core 还没生成过身份）：直接把「让别人连我」摆到前台
    if (hostManager.needsSetup()) createHostWindow();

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
    stopAllSessions('app quit');
    Promise.race([renderExit, new Promise((resolve) => setTimeout(resolve, 8000))]).then(() => {
      if (configStore) configStore.flush();
      app.quit();
    });
  });

  app.on('window-all-closed', () => {
    // 托盘还在就不退出：关窗口只是收起来，退出要从托盘菜单点
    if (trayAlive) return;
    if (process.platform !== 'darwin') app.quit();
  });
}