'use strict';

/**
 * SunMoonLink 主进程入口。
 * 职责：窗口生命周期、系统级能力、配置落盘、窗口控制 IPC。
 * 注意：T03 只负责把界面搬进渲染层，这里不要写串流 / 解码 / 网络逻辑。
 */

const path = require('node:path');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const https = require('node:https');
const http = require('node:http');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { app, BrowserWindow, Menu, ipcMain, shell, screen, globalShortcut, dialog } = require('electron');
const { createConfigStore, DEFAULT_PAIRING_PASSWORD } = require('./config');
const peerState = require('./peer-state');
const { HostManager } = require('./host');
const systemInfo = require('./system-info');
const trayMod = require('./tray');

const APP_TITLE = 'SunMoonLink';
const APP_ICON = path.join(__dirname, '..', 'build', 'icon.ico');

/* ---------- 0.1.3-03：统一日志目录 %APPDATA%\SunMoonLink\logs ----------
 * 四类文件：app-YYYYMMDD.log（主进程）/ renderer-YYYYMMDD.log（渲染进程 warning+）/
 * core-default-YYYYMMDD.log（每路串流 core 的 stdout，原 stream-ui*.log）/
 * core-pair-YYYYMMDD.log（每次配对完整输出，原写 resources\core\pair-last.log，
 * 安装版在 Program Files 下只读、try/catch 静默失败，实际从未落盘）。
 * 只追加小字符串，不引第三方库；按天切、启动清 7 天前、单文件 10MB 截断。
 * 注意：core 热路径（stdout data）不走 appendLogFile，用 sess.logBytes 计数，避免每块同步 stat。 */
const LOG_DIR = path.join(app.getPath('userData'), 'logs');
const LOG_KEEP_DAYS = 7;
const LOG_MAX_BYTES = 10 * 1024 * 1024;
const LOG_STARTUP_ROTATE_BYTES = 20 * 1024 * 1024;
let lastPairResult = null;

function dayStamp(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`;
}
function logFilePath(prefix) {
  return path.join(LOG_DIR, `${prefix}-${dayStamp()}.log`);
}

/** 脱敏：已知 PIN/token 等精确值 + 常见键值形态 + PEM 私钥正文。日志里绝不落 PIN/token/私钥。 */
function redactSecrets(text, extra = []) {
  if (text === null || text === undefined) return text;
  let s = String(text);
  for (const secret of extra) {
    if (secret && String(secret).length >= 4) s = s.split(String(secret)).join('****');
  }
  s = s.replace(/(--pin\s+)([^"\s,}&]+)/gi, '$1****');
  s = s.replace(/("?pin"?\s*[=:]\s*)("?)([^"\s,}&]+)\2/gi, '$1$2****$2');
  s = s.replace(/(token|authorization|bearer|client[_-]?key|private[_-]?key|secret|password)\s*[=:]\s*("?)([^"\s,}&]+)\2/gi,
    (_m, k, q, v) => `${k}=${q}****${q}`);
  s = s.replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
    '[PEM PRIVATE KEY REDACTED]');
  return s;
}

/** 真轮转：当前文件改名 <name>.1（已有 .1 先删）。同步执行（Node 单线程），
 *  stat→unlink→rename 之间不会有第二个写入者插进来；调用方随后写新文件。 */
function rotateLogFile(file) {
  try {
    const backup = `${file}.1`;
    try { fs.unlinkSync(backup); } catch { /* 没有旧 .1 */ }
    fs.renameSync(file, backup);
    return true;
  } catch {
    return false;
  }
}

function appendLogFile(file, line) {
  try {
    fs.mkdirSync(LOG_DIR, { recursive: true });
    let size = 0;
    try { size = fs.statSync(file).size; } catch { /* 新文件 */ }
    if (size > LOG_MAX_BYTES) {
      if (!rotateLogFile(file)) return;  // 改名失败（占用/权限）：退化为不写，别把日志写爆
      fs.appendFileSync(file,
        `[${new Date().toISOString()}] [INFO] 日志超过 10MB，已轮转至 ${path.basename(file)}.1\n`);
    }
    fs.appendFileSync(file, line);
  } catch {
    /* 日志写失败不影响功能 */
  }
}

function appLog(level, msg, extraSecrets) {
  const line = `[${new Date().toISOString()}] [${level}] ${redactSecrets(msg, extraSecrets)}\n`;
  appendLogFile(logFilePath('app'), line);
  if (level === 'ERROR' || level === 'WARN') console.log(line.trim());
}

function rendererLog(level, msg) {
  appendLogFile(logFilePath('renderer'),
    `[${new Date().toISOString()}] [${level}] ${redactSecrets(msg)}\n`);
}

/** 启动时清理：7 天前的标准按天日志删除；任何 >20MB 的 *.log（含非标准命名，如
 *  app-20261210.big.log）一律轮转成 .1；历史 .1 备份按 mtime 清 7 天前的。小文件不碰。 */
function cleanupOldLogs() {
  try {
    if (!fs.existsSync(LOG_DIR)) return;
    const cutoff = Date.now() - LOG_KEEP_DAYS * 86400000;
    for (const f of fs.readdirSync(LOG_DIR)) {
      const full = path.join(LOG_DIR, f);
      let st;
      try { st = fs.statSync(full); } catch { continue; }
      if (!st.isFile()) continue;
      const m = f.match(/^(app|renderer|core-pair|core-default|core-[A-Za-z0-9_-]+)-(\d{8})\.log$/);
      if (m) {
        const d = m[2];
        const t = new Date(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6, 8)).getTime();
        if (Number.isFinite(t) && t < cutoff) {
          try { fs.unlinkSync(full); } catch { /* 删不掉就算了 */ }
          continue;
        }
      }
      if (f.endsWith('.log') && st.size > LOG_STARTUP_ROTATE_BYTES) {
        rotateLogFile(full);  // 非标准命名的大文件也轮转，避免残留
        continue;
      }
      if (f.endsWith('.log.1') && st.mtimeMs < cutoff) {
        try { fs.unlinkSync(full); } catch { /* ignore */ }
      }
    }
  } catch { /* 清理失败不影响启动 */ }
}

/** Electron 45 的 console-message 回调签名改成 (event, details)，老写法收到的是对象，两种都兜住。 */
function attachRendererLogging(win, tag) {
  win.webContents.on('console-message', (_event, ...rest) => {
    let level = 0;
    let message = '';
    let line = 0;
    let sourceId = '';
    if (rest.length === 1 && rest[0] && typeof rest[0] === 'object') {
      const d = rest[0];
      level = d.level || 0;
      message = d.message || '';
      line = d.lineNumber || 0;
      sourceId = d.sourceId || '';
    } else if (rest.length >= 3) {
      [level, message, line, sourceId] = rest;
    }
    if (typeof level === 'number' && level < 2) return; // 只收 warning(2) 及以上，避免刷屏
    rendererLog(level >= 3 ? 'ERROR' : 'WARN', `[${tag}] ${message} (${sourceId}:${line})`);
  });
}

process.on('uncaughtException', (e) => {
  try { appLog('ERROR', `uncaughtException: ${(e && e.stack) || e}`); } catch { /* ignore */ }
});
process.on('unhandledRejection', (reason) => {
  try { appLog('ERROR', `unhandledRejection: ${(reason && reason.stack) || reason}`); } catch { /* ignore */ }
});

// 开机自启以 `SunMoonLink.exe --tray` 拉起：只驻托盘，不弹主窗口
const startToTray = process.argv.includes('--tray');

let mainWindow = null;
let configStore = null;

/* ---------- 0.11 卡2：多窗化基础——每宿主窗口一份 HostCtx ----------
   0.2-18 的独立置顶菜单窗（menuWin）、0.3-07 的全屏浮层窗（chromeWin）、以及
   0.10 卡9 的置顶/前台判定状态，原先都是「模块级全局一份、写死 mainWindow」；
   多宿主窗口下会串窗。这里全部收进 HostCtx：每个宿主窗口（主窗 + 测试/后续真窗口）
   各带自己的一份菜单窗/浮层窗/槽位/置顶状态，生命周期跟宿主走。
   main 中不再存在跨宿主共享的 menuWin/chromeWin 及其状态。 */
const hosts = new Map();          // ctx.id -> HostCtx
let hostSeq = 0;
let mainCtx = null;
/* registerIpc 内赋真实实现：按宿主重定位浮层槽位 / 前台恢复后重放最近一次 chrome:sync */
let repositionChromeSlotImpl = () => {};
let resyncChromeAfterRestoreImpl = () => false;
let applyChromeSyncImpl = () => ({ ok: false });
let hideChromeWindowImpl = () => {};

function createHostCtx(win, opts = {}) {
  const isMain = !!opts.isMain;
  const id = isMain ? 'main' : ('h' + (++hostSeq));
  const ctx = {
    id,
    isMain,
    // 0.11-H 卡9：拖出成真独立窗口（承载主宿主里既有的一路会话，不新建会话）
    isDetached: !!opts.detached,
    detachedKey: '',
    detachedMeta: null,
    // 0.11-I 卡10：独立窗口自己的全屏态（borderless）与「正在应用窗口形态」抑制窗（setBounds 期间的 move 不算用户拖窗）
    detachedFs: false,
    detachedInitBounds: null,
    dragMergeSuppressUntil: 0,
    win,
    closing: false,
    /* 独立置顶菜单窗（0.2-18；0.11 卡2 每宿主一份） */
    menuWin: null,
    menuWinReady: false,
    menuWinPending: null,
    /* 全屏浮层窗（0.3-07；0.11 卡2 每宿主一份） */
    chromeWin: null,
    chromeReady: false,
    chromeSlots: new Map(),
    chromePosMode: 'display',
    chromeSlotKeyCur: '',
    chromeOverState: false,
    chromeCursorPoll: 0,
    lastChromeSyncPayload: null,
    resyncChromeAfterRestore: null,
    repositionChromeSlot: () => {},
    chromeHiddenForMinimize: false,
    /* 0.10 卡9 置顶/前台判定（每宿主一份） */
    topmostOwnedNow: true,
    topmostBlurTimer: null,
    mainTopmostBeforeYield: null,
    topmostRestoring: false,
    menuDetachedForYield: false,
    /* 宿主自身窗口形态（0.3-07 屏幕模式）与界面缩放（0.2-14） */
    winFormSaved: null,
    uiScale: UI_SCALE_MIN,
    uiScaleDisplayId: null,
    menuBlurHooked: false
  };
  win.__hostCtx = ctx;
  hosts.set(id, ctx);
  if (isMain) mainCtx = ctx;
  return ctx;
}

function hostAlive(ctx) {
  return !!(ctx && !ctx.closing && ctx.win && !ctx.win.isDestroyed());
}

/* 只发给某个宿主自己的渲染进程；宿主不在/正在关闭/其 webContents 已销毁 → 不发（返回 false）。
   明确判 isDestroyed，不靠 try/catch 掩盖 destroyed 时序。 */
function hostSend(ctx, channel, ...args) {
  if (!hostAlive(ctx)) return false;
  const wc = ctx.win.webContents;
  if (!wc || wc.isDestroyed()) return false;
  wc.send(channel, ...args);
  return true;
}

function hostMenuSend(ctx, channel, ...args) {
  if (!hostAlive(ctx)) return false;
  const mw = ctx.menuWin;
  if (!mw || mw.isDestroyed()) return false;
  const wc = mw.webContents;
  if (!wc || wc.isDestroyed()) return false;
  wc.send(channel, ...args);
  return true;
}

function hostChromeSend(ctx, channel, ...args) {
  if (!hostAlive(ctx)) return false;
  const cw = ctx.chromeWin;
  if (!cw || cw.isDestroyed()) return false;
  const wc = cw.webContents;
  if (!wc || wc.isDestroyed()) return false;
  wc.send(channel, ...args);
  return true;
}

function ctxOfWin(w) {
  if (!w) return null;
  return w.__hostCtx || null;
}

/* IPC：event.sender 反查所属宿主（主窗/菜单窗/浮层窗都带 __hostCtx） */
function ctxOfSender(sender) {
  if (!sender || sender.isDestroyed()) return null;
  return ctxOfWin(BrowserWindow.fromWebContents(sender));
}
function ctxOfEvent(event) {
  return ctxOfSender(event && event.sender);
}

function forEachHost(fn) {
  for (const ctx of [...hosts.values()]) {
    if (hostAlive(ctx)) fn(ctx);
  }
}

/* 应用级广播（设备列表/探活这类全应用共享事实，不是菜单/浮层状态） */
function broadcastHosts(channel, ...args) {
  forEachHost((ctx) => hostSend(ctx, channel, ...args));
}

/* 会话 key 按宿主隔离：主宿主保持原名（tab1 等，日志/脚本口径不变）；
   第二宿主起内部加 `<ctxId>|` 前缀，避免两个窗口各自的 tab1 在 sessions Map 里相撞。
   渲染层只看到自己的原始 key（wireKey 去掉前缀）。 */
function skey(ctx, rawKey) {
  const k = String(rawKey || 'default');
  return (ctx && !ctx.isMain) ? (ctx.id + '|' + k) : k;
}
function wireKey(internalKey) {
  const m = /^(h\d+)\|(.*)$/.exec(String(internalKey || ''));
  return m ? m[2] : String(internalKey || '');
}
/* 0.11-H 卡9：标签拖出成真独立窗口时，会话在 sessions 里的内部 key 不改名（主宿主还是 tab5），
   只把宿主 ctx 换成独立窗口 ctx（sess.ctx + transferredKeys）。这样 core 的 stdout 闭包、状态轮询、
   自动重连任务里捕获的 key 全都不用动；独立窗口渲染层报上来的 rawKey 原样就是内部 key。 */
const transferredKeys = new Map(); // internalKey -> ctx（拖出窗口期间有效；合回/关窗时清掉）
function ctxOfKey(internalKey) {
  const k = String(internalKey || '');
  if (transferredKeys.has(k)) return transferredKeys.get(k);
  const m = /^(h\d+)\|/.exec(k);
  if (m && hosts.has(m[1])) return hosts.get(m[1]);
  return mainCtx;
}
/* 渲染层 rawKey → 内部 key：拖出窗口（isDetached）承载的是主宿主里已有的会话，内部 key 保持不变。 */
function keyForCtx(ctx, rawKey) {
  const rk = String(rawKey || 'default');
  if (ctx && ctx.isDetached) return rk;
  return skey(ctx, rk);
}

/* ---------- 0.10 卡9：置顶/浮层的统一判据——当前前台 HWND 是否属于本进程的自有窗口 ----------
   前台 HWND 是系统级事实（core 每 10ms 查 GetForegroundWindow()，只在变化时打一行
   `FG hwnd=0x........`），与所有宿主的窗口（宿主窗 / 各自菜单窗 / 各自浮层窗）比对：
     · 命中某个宿主自己的窗口 → 该宿主 ours（置顶保持/恢复），其它宿主 away（让位）；
     · 一个都不命中 → 所有宿主同步降级（blur 里当场做 + 先摘 menuWin owner 再降级）；
     · 前台 HWND=0（短暂为空）→ 不算别人家，不翻转（等下一拍）；
     · 尚未收到过 FG 行（未串流/老 core）→ 退回卡7 的 getFocusedWindow() 判据。
   恢复路径：FG 行变回自有 HWND 即恢复；另外在自家窗口发生鼠标按下（core 既有 uipage/uifocus/UIMENU
   行 + 浮层/菜单既有 IPC 入口）也立即判一次（双保险，复用既有输入事件通道，不新造通道）。
   保留卡7：blur 同步判一次 + 90ms 复核、500ms 仅必要时兜底巡检、每次翻转一行日志（含前台 HWND）。 */
const TOPMOST_BLUR_RECHECK_MS = 90;   // blur 后的短延迟复核（毫秒）
const TOPMOST_PATROL_MS = 500;        // 兜底巡检间隔（毫秒）
let topmostPatrolTimer = 0;           // 500ms 兜底巡检定时器（全局一个，按需汇总所有宿主）
let topmostPatrolTicks = 0;           // 巡检真正执行判定的累计次数（取证抄数用）
let topmostFgKnown = false;           // 已收到过 core 的 FG 行（卡9）
let topmostFgHwnd = null;             // 最近一次 core 上报的前台 HWND（BigInt）（卡9）
let topmostFgHex = 'none';            // 最近一次 core 上报的前台 HWND（日志用十六进制串）

function ownWindowAlive(w) {
  return !!w && !w.isDestroyed();
}

/* 自有窗口在日志/判据里的 tag：主宿主沿用 main/menu/chrome，其它宿主用 `<id>` / `<id>-menu` / `<id>-chrome` */
function ownWinTag(ctx, kind) {
  if (!ctx) return kind;
  if (ctx.isMain) return kind;
  return ctx.id + '-' + kind;
}

function ownWinTagOfWindow(w) {
  if (!w) return 'other';
  for (const ctx of hosts.values()) {
    if (ctx.win === w) return ctx.isMain ? 'main' : ctx.id;
    if (ctx.menuWin === w) return ownWinTag(ctx, 'menu');
    if (ctx.chromeWin === w) return ownWinTag(ctx, 'chrome');
  }
  return 'other';
}

function topmostFgTag(fw) {
  if (!fw) return 'none';
  return ownWinTagOfWindow(fw);
}

/* 0.10 卡9：取自有窗口的 HWND（BigInt）；窗口不存在/已销毁返回 null */
function ownWindowHwndBig(w) {
  if (!ownWindowAlive(w)) return null;
  try { return BigInt(hwndToHex(w.getNativeWindowHandle())); } catch { return null; }
}

/* 前台 HWND 命中哪个宿主：{ tag, ctx }；都不命中 → { tag:'other', ctx:null }；空 → { tag:'none', ctx:null } */
function ownHwndHitOf(h) {
  if (h === null || h === undefined) return { tag: 'none', ctx: null };
  for (const ctx of hosts.values()) {
    const kinds = [['main', ctx.win], ['menu', ctx.menuWin], ['chrome', ctx.chromeWin]];
    for (const [kind, w] of kinds) {
      if (!ownWindowAlive(w)) continue;
      const hw = ownWindowHwndBig(w);
      if (hw !== null && h === hw) return { tag: ownWinTag(ctx, kind), ctx };
    }
  }
  return { tag: 'other', ctx: null };
}

/* 把一个前台 HWND 归到某宿主/other */
function ownHwndTagOf(h) {
  return ownHwndHitOf(h).tag;
}

/* 0.10 卡9：判定当前宿主的前台事实。优先用 core 上报的前台 HWND（真事实）；没收到过 FG 行才退回卡7 的 Electron 焦点。 */
function topmostForegroundFact(ctx) {
  if (topmostFgKnown) {
    if (topmostFgHwnd === null || topmostFgHwnd === 0n) {
      return { hold: true, ours: ctx.topmostOwnedNow, tag: 'none', hwnd: topmostFgHex };
    }
    const hit = ownHwndHitOf(topmostFgHwnd);
    const ours = hit.ctx === ctx;
    return { hold: false, ours, tag: hit.ctx === ctx ? ownWinTag(ctx, 'main') : hit.tag, hwnd: topmostFgHex };
  }
  const fw = BrowserWindow.getFocusedWindow();
  const hit = ownHwndHitOf(ownWindowHwndBig(fw));
  const ours = hit.ctx === ctx;
  return { hold: false, ours, tag: hit.ctx === ctx ? ownWinTag(ctx, 'main') : hit.tag, hwnd: 'n/a' };
}

function topmostStateTag(v) {
  return v === true ? 'ours' : v === false ? 'away' : 'init';
}

/* core stdout 的 `FG hwnd=0x........` 行入口（core 只在变化时打；这里再兜一道只认变化）。 */
function onCoreForegroundHwnd(hexStr) {
  let h;
  try { h = BigInt('0x' + String(hexStr || '')); } catch { return; }
  if (topmostFgKnown && h === topmostFgHwnd) return;
  topmostFgKnown = true;
  topmostFgHwnd = h;
  topmostFgHex = '0x' + h.toString(16).toUpperCase();
  refreshTopmostByForeground('fg');
}

function resetTopmostFgFact() {
  topmostFgKnown = false;
  topmostFgHwnd = null;
  topmostFgHex = 'none';
}

/* 0.10 卡9 双保险：自家窗口上发生鼠标按下（复用既有输入事件通道，不新造通道）→ 立即按前台 HWND 事实判一次。
   这里只「提前触发判定」，判据仍严格用前台 HWND 事实。 */
function noteOwnWindowInput(tag) {
  return refreshTopmostByForeground('owninput:' + tag);
}

function stopHostTimers(ctx) {
  if (!ctx) return;
  if (ctx.topmostBlurTimer) { clearTimeout(ctx.topmostBlurTimer); ctx.topmostBlurTimer = null; }
  if (ctx.chromeCursorPoll) { clearInterval(ctx.chromeCursorPoll); ctx.chromeCursorPoll = 0; }
}

/* 撤置顶 / 恢复 成对执行，按该宿主各窗实际状态幂等执行（重复巡检不会重复动手）：
   切走：menuWin 走 hideMenuWindow(ctx) 收起，并沿用既有 render:menu-blur 通知渲染层清菜单态/复位菜单闸；
         chromeWin 只取消置顶、保留可见；
         宿主窗口 setAlwaysOnTop(false)（先记下它原本的置顶位）。
   回来：宿主窗按让位前记录原样恢复；chromeWin 恢复 'screen-saver' 并按最近一次 chrome:sync 重下一遍；
         menuWin 只恢复层级留给下次打开（绝不自动重开菜单）。 */
function refreshHostTopmost(ctx, trigger, v) {
  if (!hostAlive(ctx)) return null;
  const m = ctx.win;
  if (v.hold) {
    if (trigger === 'fg') {
      writeRenderLog(`TOPMOST hold trigger=${trigger} host=${ctx.id} fgHwnd=${v.hwnd} verdict=hold`
        + ` state=${topmostStateTag(ctx.topmostOwnedNow)}->${topmostStateTag(ctx.topmostOwnedNow)} (前台为空不算别人家)`);
    }
    return { ours: ctx.topmostOwnedNow, fg: 'none', hold: true, changed: false, actions: [] };
  }
  const ours = v.ours;
  const prev = ctx.topmostOwnedNow;
  const actions = [];
  const menuWin = ctx.menuWin;
  const chromeWin = ctx.chromeWin;
  if (ours) {
    ctx.topmostOwnedNow = true;
    if (ctx.mainTopmostBeforeYield !== null) {
      const want = !!ctx.mainTopmostBeforeYield;
      ctx.mainTopmostBeforeYield = null;
      try {
        if (m.isAlwaysOnTop() !== want) { m.setAlwaysOnTop(want); actions.push('mainTopmost=' + (want ? 1 : 0)); }
      } catch { /* 窗口已销毁 */ }
    }
    if (ownWindowAlive(menuWin)) {
      // 0.10 卡7：menuWin 是宿主窗的 owned 窗（parent）。Windows 上对 owned 的 topmost 窗调 setAlwaysOnTop(false)
      // 会把 owner 一起顶到普通层最顶。让位时先把 menuWin 从 owner 上摘下（setParentWindow(null)），再降级；
      // 隐藏状态下摘 owner 不影响任何可见层级。回到自己窗口时再挂回宿主窗。
      if (ctx.menuDetachedForYield) {
        try { menuWin.setParentWindow(m); actions.push('menuAttach=1'); } catch { /* 忽略 */ }
        ctx.menuDetachedForYield = false;
      }
      try {
        if (!menuWin.isAlwaysOnTop()) { menuWin.setAlwaysOnTop(true, 'screen-saver'); actions.push('menuTopmost=1'); }
      } catch { /* 窗口已销毁 */ }
    }
    if (ownWindowAlive(chromeWin)) {
      try {
        if (!chromeWin.isAlwaysOnTop()) { chromeWin.setAlwaysOnTop(true, 'screen-saver'); actions.push('chromeTopmost=1'); }
      } catch { /* 窗口已销毁 */ }
      // 从「已让位」回到前台：按最近一次 chrome:sync 重新同步一次，状态栏/悬浮球/中央提示框照旧重新下发
      if (prev === false) {
        try {
          ctx.topmostRestoring = true;
          try { if (resyncChromeAfterRestoreImpl(ctx)) actions.push('chromeResync=1'); } finally { ctx.topmostRestoring = false; }
        } catch { /* 忽略 */ }
      }
    }
  } else {
    ctx.topmostOwnedNow = false;
    if (ctx.mainTopmostBeforeYield === null) {
      try { ctx.mainTopmostBeforeYield = m.isAlwaysOnTop(); } catch { ctx.mainTopmostBeforeYield = false; }
    }
    try {
      if (m.isAlwaysOnTop()) { m.setAlwaysOnTop(false); actions.push('mainTopmost=0'); }
    } catch { /* 忽略 */ }
    if (ownWindowAlive(menuWin)) {
      if (menuWin.isVisible()) {
        // 走既有收起路径（hideMenuWindow(ctx)）；再发既有的 render:menu-blur：渲染层走 dismissMenuByOutside 清菜单态/复位菜单闸
        hideMenuWindow(ctx);
        actions.push('menuHide=1');
        hostSend(ctx, 'render:menu-blur');
      }
      try {
        if (menuWin.isAlwaysOnTop()) {
          // 先摘 owner 再降级：owned 的 topmost 窗直接降级会把 owner 顶到普通层最顶、反压住刚激活的第三方窗口
          try {
            if (menuWin.getParentWindow && menuWin.getParentWindow()) {
              menuWin.setParentWindow(null);
              ctx.menuDetachedForYield = true;
              actions.push('menuDetach=1');
            }
          } catch { /* 忽略 */ }
          menuWin.setAlwaysOnTop(false);
          actions.push('menuTopmost=0');
        }
      } catch { /* 忽略 */ }
    }
    if (ownWindowAlive(chromeWin)) {
      try {
        if (chromeWin.isAlwaysOnTop()) { chromeWin.setAlwaysOnTop(false); actions.push('chromeTopmost=0'); }
      } catch { /* 忽略 */ }
    }
  }
  const changed = prev !== ctx.topmostOwnedNow;
  // 巡检 500ms / 自家输入复核：只在判定翻转或真的动了窗口时才留一行，其余时刻不刷日志。
  // fg 行由 core 只在 HWND 变化时打，每次变化都留一行读数（含前台 HWND 与判定结果）。
  const quiet = trigger === 'patrol' || trigger.startsWith('owninput:');
  if (quiet && !changed && !actions.length) return { ours, fg: v.tag, changed, actions };
  writeRenderLog(`TOPMOST verdict=${ours ? 'ours' : 'away'} trigger=${trigger} host=${ctx.id} fg=${v.tag} fgHwnd=${v.hwnd}`
    + ` state=${topmostStateTag(prev)}->${topmostStateTag(ctx.topmostOwnedNow)}`
    + ` menuVis=${ownWindowAlive(menuWin) && menuWin.isVisible() ? 1 : 0}`
    + ` chromeVis=${ownWindowAlive(chromeWin) && chromeWin.isVisible() ? 1 : 0}`
    + ` chromeTop=${ownWindowAlive(chromeWin) && chromeWin.isAlwaysOnTop() ? 1 : 0}`
    + ` mainTop=${m.isAlwaysOnTop() ? 1 : 0}`
    + ` actions=${actions.join('+') || 'none'}`
    + (trigger === 'patrol' ? ` patrolTicks=${topmostPatrolTicks}` : ''));
  return { ours, fg: v.tag, changed, actions };
}

function refreshTopmostByForeground(trigger) {
  let last = null;
  for (const ctx of [...hosts.values()]) {
    if (!hostAlive(ctx)) continue;
    const v = topmostForegroundFact(ctx);
    last = refreshHostTopmost(ctx, trigger, v);
  }
  return last;
}

/* 失焦处理（所有可聚焦的自有窗共用；chromeWin 是 focusable:false，不挂）：
   ① 失焦瞬间先按统一判据当场判一次——赶在新前台窗口被系统抬升之前让位；
   ② 再做一次 90ms 短延迟复核；留一行 blur 记录。 */
function onOwnWindowBlur(ctx, winTag) {
  writeRenderLog(`TOPMOST blur win=${winTag} host=${ctx.id} recheck=${TOPMOST_BLUR_RECHECK_MS}ms`);
  refreshTopmostByForeground('blur:' + winTag);
  if (ctx.topmostBlurTimer) clearTimeout(ctx.topmostBlurTimer);
  ctx.topmostBlurTimer = setTimeout(() => {
    ctx.topmostBlurTimer = null;
    if (!hostAlive(ctx)) return;
    refreshTopmostByForeground('blur-recheck:' + winTag);
  }, TOPMOST_BLUR_RECHECK_MS);
  ctx.topmostBlurTimer.unref?.();
}

/* 所有可聚焦的自有窗口挂同一条失焦处理；chromeWin 是 focusable:false，不挂 */
function hookTopmostWatch(ctx, win, tag) {
  if (!ownWindowAlive(win) || win.__topmostWatchHooked) return;
  win.__topmostWatchHooked = true;
  if (!win.__hostCtx) win.__hostCtx = ctx;
  win.on('blur', () => onOwnWindowBlur(ctx, tag));
  win.on('focus', () => refreshTopmostByForeground('focus:' + tag));
}

/* 兜底巡检早退条件：该宿主「已让位待恢复 / 菜单窗可见 / 浮层窗可见」时才查 */
function topmostWatchNeeded(ctx) {
  if (!hostAlive(ctx)) return false;
  if (ctx.topmostOwnedNow === false) return true;
  if (ownWindowAlive(ctx.menuWin) && ctx.menuWin.isVisible()) return true;
  if (ownWindowAlive(ctx.chromeWin) && ctx.chromeWin.isVisible()) return true;
  return false;
}

function startTopmostPatrol() {
  if (topmostPatrolTimer) return;
  topmostPatrolTimer = setInterval(() => {
    let anyAlive = false;
    let needed = false;
    for (const ctx of hosts.values()) {
      if (!hostAlive(ctx)) continue;
      anyAlive = true;
      if (topmostWatchNeeded(ctx)) needed = true;
    }
    if (!anyAlive) { stopTopmostWatch(); return; }
    if (!needed) return;
    topmostPatrolTicks += 1;
    refreshTopmostByForeground('patrol');
  }, TOPMOST_PATROL_MS);
  topmostPatrolTimer.unref?.();
  writeRenderLog(`TOPMOST patrol start interval=${TOPMOST_PATROL_MS}ms`);
}

function stopTopmostWatch() {
  if (topmostPatrolTimer) { clearInterval(topmostPatrolTimer); topmostPatrolTimer = 0; }
  for (const ctx of hosts.values()) {
    if (ctx.topmostBlurTimer) { clearTimeout(ctx.topmostBlurTimer); ctx.topmostBlurTimer = null; }
  }
}

  /* ---------- 0.3-07 修订：全屏退出的唯一入口 =「切换全屏」快捷键 ----------
     键位来自设置页那一份配置（opt('kFull')），页面每次加载/改键都会把最终键位推过来，
     这里按它注册系统级快捷键：独占（已删）以外的场景也能在任意焦点下退出全屏，
     改键立即生效，不需要重启。 */
  let fullHotkeyAccel = null;
  let fullHotkeyExprCur = 'Ctrl + Alt + F';   // 0.11-I 卡10：设置页推来的当前键位原文（独立窗口提示用）
  const FULL_HOTKEY_DEFAULT = 'Control+Alt+F';

  /* 0.11-I 卡10：全局「切换全屏」快捷键发给哪个宿主——优先当前前台/聚焦的自有窗口所属宿主
     （独立窗口聚焦时只切独立窗口的全屏，主窗聚焦时只切主窗；互不顶掉/抢焦点），拿不到再回落主窗。 */
  function focusHostCtxForHotkey() {
    try {
      const fw = BrowserWindow.getFocusedWindow();
      if (fw) {
        const hitF = ownHwndHitOf(ownWindowHwndBig(fw));
        if (hitF && hitF.ctx && hostAlive(hitF.ctx)) return hitF.ctx;
      }
    } catch { /* 忽略 */ }
    if (topmostFgKnown && topmostFgHwnd !== null && topmostFgHwnd !== 0n) {
      const hit = ownHwndHitOf(topmostFgHwnd);
      if (hit && hit.ctx && hostAlive(hit.ctx)) return hit.ctx;
    }
    return hostAlive(mainCtx) ? mainCtx : null;
  }

  function accelFromHotkey(expr) {
    const toks = String(expr || '').split('+').map((s) => s.trim()).filter(Boolean);
    if (toks.length < 2) return null;
    const key = toks.pop();
    const mods = [];
    for (const t of toks) {
      const s = t.toLowerCase();
      if ((s === 'ctrl' || s === 'control') && !mods.includes('Control')) mods.push('Control');
      else if (s === 'alt' && !mods.includes('Alt')) mods.push('Alt');
      else if (s === 'shift' && !mods.includes('Shift')) mods.push('Shift');
      else if ((s === 'win' || s === 'meta') && !mods.includes('Super')) mods.push('Super');
      else return null;
    }
    const named = {
      space: 'Space', tab: 'Tab', backspace: 'Backspace', delete: 'Delete', insert: 'Insert',
      home: 'Home', end: 'End', pageup: 'PageUp', pagedown: 'PageDown',
      up: 'Up', down: 'Down', left: 'Left', right: 'Right', enter: 'Enter', escape: 'Escape'
    };
    let k = null;
    if (/^[a-z0-9]$/i.test(key)) k = key.toUpperCase();
    else if (/^f([1-9]|1[0-9]|2[0-4])$/i.test(key)) k = key.toUpperCase();
    else if (named[key.toLowerCase()]) k = named[key.toLowerCase()];
    if (!k) return null;
    return [...mods, k].join('+');
  }

  function registerFullHotkey(expr, source) {
    const accel = accelFromHotkey(expr);
    fullHotkeyExprCur = String(expr || '').trim() || 'Ctrl + Alt + F';
    for (const a of [fullHotkeyAccel, FULL_HOTKEY_DEFAULT]) {
      if (!a) continue;
      try { globalShortcut.unregister(a); } catch { /* 未注册 */ }
    }
    fullHotkeyAccel = null;
    if (!accel) {
      appLog('WARN', `切换全屏快捷键不可用（配置值「${expr || ''}」无法解析），已停用全局注册`);
      return { ok: false, accel: null, reason: 'invalid' };
    }
    let ok = false;
    try {
      ok = globalShortcut.register(accel, () => {
        const target = focusHostCtxForHotkey();
        if (target) hostSend(target, 'hotkey:full');
      });
    } catch (e) {
      appLog('WARN', `全局快捷键 ${accel} 注册异常: ${e && e.message}`);
    }
    if (ok) fullHotkeyAccel = accel;
    else appLog('WARN', `全局快捷键 ${accel} 注册失败（可能被别的程序占用）`);
    appLog('INFO', `切换全屏快捷键 -> ${accel}（${ok ? '已注册' : '注册失败'}，来源 ${source || 'page'}）`);
    return { ok, accel, reason: ok ? '' : 'occupied' };
  }

/* 0.10 卡5：窗内菜单去投影后只留 1px 细描边，留白从 14 收到 1（刚好容下描边与圆角缩放取整误差，
   开出的窗矩形与菜单外框每边差值 1px ≤ 2px）。 */
const MENU_WIN_MARGIN = 1; // 菜单描边/圆角留白（CSS px，随主窗 zoom 缩放）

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
let trayAlive = false;

/* ---------- 0.3-48 卡 1：关窗必须退干净 ----------
 * 收尾预算只有这一份：先让 smcore 自己走完 teardown（LiStopConnection + /cancel，主机才看得到
 * session_stop），最多等 QUIT_GRACE_MS；到点还没退掉就强退，绝不留在那儿当幽灵进程。 */
const QUIT_GRACE_MS = 5000;
let quitReady = false;    // before-quit 只做一轮收尾，第二轮直接放行
let quitDeadline = null;  // 强退兜底定时器
let quitReason = 'app quit'; // 取证口径：关窗退出必须留 why=session_stop:window closed

/**
 * 0.2-09：全应用只有一个主窗口。托盘「配对…」与首次运行都走这里：
 * 确保主窗口存在并前置，再通知渲染层打开「+」弹窗。
 * segment: 'client' = 连接其他设备（上半段）；'host' = 允许其他设备连接（下半段）。
 */
function openPairDialog(segment = 'client', firstRun = false, opts = {}) {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createMainWindow();
  }
  const win = mainWindow;
  if (!win) return;
  win.show();
  win.focus();
  const focus = opts && opts.focus ? String(opts.focus) : '';
  const send = () => {
    if (!win.isDestroyed()) win.webContents.send('ui:open-pair', { segment, firstRun, focus });
  };
  if (win.webContents.isLoading()) {
    win.webContents.once('did-finish-load', send);
  } else {
    send();
  }
}

/**
 * 0.3-45 A1b：升级后首次启动，若配对密码仍是默认 0000，弹一次原生对话框。
 * 正文固定「还在使用默认配对密码」，按钮「保持」「修改」。
 * 只弹一次（弹前先落 defaultPasswordPrompted）、不阻塞启动（异步 Promise，不 await）。
 * 「保持」→ 落标记不再弹；「修改」→ 打开「允许其他设备连接」面板并聚焦密码框。
 * 密码已非 0000 时直接返回，不弹。
 */
function maybePromptDefaultPairingPassword() {
  if (!configStore) return;
  let cfg;
  try {
    cfg = configStore.get();
  } catch {
    return;
  }
  if (cfg.defaultPasswordPrompted === true) return;
  if (cfg.pairingPassword !== DEFAULT_PAIRING_PASSWORD) return;

  // 先落标记：无论用户点保持/修改/Esc，都只弹这一次。
  try {
    configStore.set({ defaultPasswordPrompted: true });
  } catch (e) {
    appLog('WARN', `默认密码提示标记落盘失败: ${e && e.message}`);
  }

  const parent = mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
  dialog.showMessageBox(parent, {
    type: 'question',
    title: '配对密码安全提示',
    message: '还在使用默认配对密码',
    detail: '默认密码 0000 容易被同网段设备尝试。建议改成 4–16 位字母数字组合；也可以保持默认，之后随时在「允许其他设备连接」里修改。',
    buttons: ['保持', '修改'],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
    modal: true
  }).then(({ response }) => {
    if (response === 1) {
      // 修改：打开「+」弹窗的被控端（host）面板，渲染层聚焦配对密码输入框
      openPairDialog('host', false, { focus: 'pairPwd' });
    }
    // response === 0（保持 / 关闭）：标记已落盘，不再弹
  }).catch(() => { /* 对话框被系统关闭等，不影响启动 */ });
}

/* 托盘菜单项。onBeforeMenu 在右键弹出前调用：托盘状态靠事件刷新，不做周期轮询 */
function trayOpts({ status, primaryIp, admission }) {
  return {
    icon: APP_ICON,
    status,
    primaryIp,
    admission: admission || null,
    onBeforeMenu: () => refreshTray(),
    onOpenMain: () => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.show();
        mainWindow.focus();
      } else {
        createMainWindow();
      }
    },
    onOpenHost: () => openPairDialog('host'),
    onStart: async () => {
      await hostManager.start();
      refreshTraySoon();
      pushPairingSecret('托盘启动');
    },
    onStop: async () => {
      await hostManager.stop();
      refreshTraySoon();
    },
    /* 0.13.1：本机被控端三项（托盘菜单就地反馈，结果用托盘气泡报出来） */
    onDisconnectSession: () => { void trayActionDisconnect(); },
    onPauseAdmission: () => { void trayActionPause(); },
    onResumeAdmission: () => { void trayActionResume(); },
    onQuit: () => {
      trayAlive = false;
      stopAdmissionTimer();
      trayMod.destroyTray();
      app.quit();
    }
  };
}

/* 0.13.1：托盘三项的落地反馈与剩余秒数轮询 */
let trayAdmission = { ok: false, paused: false, remaining_seconds: 0, pauseSeconds: 300 };
let trayAdmissionTimer = null;
let trayLastStatus = null;
let trayLastIp = null;

function trayNotify(msg) {
  appLog('INFO', `TRAY: ${msg}`);
  try { trayMod.notify('SunMoonLink', msg); } catch { /* 气泡失败不影响操作 */ }
}

function stopAdmissionTimer() {
  if (trayAdmissionTimer) {
    clearInterval(trayAdmissionTimer);
    trayAdmissionTimer = null;
  }
}

function startAdmissionTimer() {
  if (trayAdmissionTimer) return;
  trayAdmissionTimer = setInterval(async () => {
    if (!hostManager) return;
    const a0 = await hostManager.admissionStatus();
    const pauseSeconds = (trayAdmission && trayAdmission.pauseSeconds) || 300;
    if (!a0.ok) {
      stopAdmissionTimer();
      trayAdmission = { ok: false, paused: false, remaining_seconds: 0, pauseSeconds };
    } else if (!a0.paused || a0.remaining_seconds <= 0) {
      // 到点/解除后归零复位，不把旧秒数留在托盘上
      trayAdmission = { ok: true, paused: false, remaining_seconds: 0, pauseSeconds };
    } else {
      trayAdmission = { ok: true, paused: true, remaining_seconds: a0.remaining_seconds, pauseSeconds };
    }
    trayMod.applyTray(trayOpts({ status: trayLastStatus, primaryIp: trayLastIp, admission: trayAdmission }));
  }, 1000);
  if (trayAdmissionTimer.unref) trayAdmissionTimer.unref();
}

/* 服务起停后 core 还要几百毫秒才就位，延后刷一次就够，不是轮询 */
function refreshTraySoon(ms = 1500) {
  setTimeout(refreshTray, ms);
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
  trayLastStatus = status;
  trayLastIp = primaryIp;
  let pauseSeconds = (trayAdmission && trayAdmission.pauseSeconds) || 300;
  try {
    const cfg = hostManager.kickHotkeyStatus();
    if (cfg && Number(cfg.pauseSeconds) > 0) pauseSeconds = Number(cfg.pauseSeconds);
  } catch { /* 读不到配置就按 300 秒显示 */ }
  let a0 = { ok: false, paused: false, remaining_seconds: 0 };
  if (status && status.state === 'running') {
    a0 = await hostManager.admissionStatus();
  }
  trayAdmission = {
    ok: !!(a0 && a0.ok),
    paused: !!(a0 && a0.ok && a0.paused),
    remaining_seconds: (a0 && a0.ok && a0.paused) ? Math.max(0, Number(a0.remaining_seconds) || 0) : 0,
    pauseSeconds
  };
  if (trayAdmission.ok) startAdmissionTimer();
  else stopAdmissionTimer();
  trayMod.applyTray(trayOpts({ status, primaryIp, admission: trayAdmission }));
}

async function trayActionDisconnect() {
  if (!hostManager) return;
  const r = await hostManager.stopSessions();
  if (!r.ok) {
    trayNotify(`断开当前会话失败：${r.error || '未知原因'}`);
  } else if (r.none) {
    trayNotify('当前没有连接可断开');
  } else {
    trayNotify(`已断开当前会话（${r.stopped} 路）`);
  }
  await refreshTray();
}

async function trayActionPause() {
  if (!hostManager) return;
  const r = await hostManager.admissionPause();
  if (!r.ok) {
    trayNotify(`暂停接受新连接失败：${r.error || '未知原因'}`);
  } else {
    const secs = Math.max(0, Math.round(Number(r.remaining_seconds) || 0));
    trayNotify(secs > 0 ? `已暂停接受新连接，剩余 ${secs} 秒` : '已暂停接受新连接');
  }
  await refreshTray();
}

async function trayActionResume() {
  if (!hostManager) return;
  const cur = await hostManager.admissionStatus();
  if (cur.ok && !cur.paused) {
    trayNotify('当前没有暂停，不用解除');
    await refreshTray();
    return;
  }
  const r = await hostManager.admissionResume();
  if (!r.ok) {
    trayNotify(`解除暂停失败：${r.error || '未知原因'}`);
  } else {
    trayNotify('已解除暂停，可以重新连接了');
  }
  await refreshTray();
}

/* ---------- 0.2-20：设备列表推送订阅（core → 主进程 → 渲染层） ----------
 * core 在 47990 上开了 SSE GET /api/clients/events，只在信任名单变化时发一行
 * data: {"kind":"devicesChanged"}（配对接受成功 / /sml/unpair 删成功 / RemoveClient 删成功）。
 * 为什么在主进程订阅：47990 是自签证书，渲染层直接 fetch 会撞证书校验；
 * 这里用 https.request + agent:false（0.2-20 那个坑：全局 agent 复用被服务端
 * 关掉的 socket，第一次请求必 ECONNRESET）+ rejectUnauthorized:false + 本地 token 头。
 * 只解析 data: 行 —— ": ping" 保活行到这里就被丢掉，它绝不触发刷新。
 * 断线只许三次退避（1s / 3s / 9s），全失败就彻底停，之后只靠窗口 focus 兜底。
 * 这个模块没有任何定时读取：除了这三次重连，不存在周期动作。 */
const DEV_EVENTS_PATH = '/api/clients/events';
const DEV_EVENTS_BACKOFF_MS = [1000, 3000, 9000];
let devEventsReq = null;
let devEventsTimer = null;
let devEventsFails = 0; // 连续失败次数，连上就清零
let devEventsGiveUp = false; // 三次全失败：彻底停手，不再有任何连接尝试
let devEventsConnectCount = 0;
let devEventsEventCount = 0;
let devSyncReads = 0;
/* 0.2-23 通道 B：窗口离开/回到前台的时间点。探活只由这些事件触发，没有任何周期任务。 */
let lastBlurAt = 0;
let firstForegroundDone = false;
let clientsListReads = 0;

function devEventsNotify() {
  devEventsEventCount += 1;
  appLog('INFO', `SMLDevEvents: event received kind=devicesChanged n=${devEventsEventCount}`);
  broadcastHosts('devices:changed');
}

/** 连不上 / 断了：按 1s、3s、9s 各再试一次；三次都失败就彻底停。 */
function devEventsSchedule(reason) {
  if (devEventsGiveUp) return;
  if (devEventsFails >= DEV_EVENTS_BACKOFF_MS.length) {
    devEventsGiveUp = true;
    appLog('ERROR', `SMLDevEvents: give up after ${devEventsFails} failed reconnect(s) (${reason})`);
    return;
  }
  const delay = DEV_EVENTS_BACKOFF_MS[devEventsFails];
  devEventsFails += 1;
  appLog('WARN', `SMLDevEvents: reconnect ${devEventsFails} attempt in ${delay}ms (${reason})`);
  devEventsTimer = setTimeout(() => {
    devEventsTimer = null;
    devEventsConnect();
  }, delay);
  if (devEventsTimer.unref) devEventsTimer.unref();
}

function devEventsConnect() {
  if (devEventsGiveUp) return;
  if (!hostManager || !hostManager.api) return;
  const token = hostManager.api.refreshToken();
  const port = hostManager.api.port;
  devEventsConnectCount += 1;
  // 单次连接里只允许结算一次：error / end / 非 200 三条路都汇到 settle
  let settled = false;
  const settle = (why, { connected = false } = {}) => {
    if (settled) return;
    settled = true;
    devEventsReq = null;
    if (connected) {
      devEventsFails = 0;
      appLog('WARN', `SMLDevEvents: stream closed (${why})`);
    }
    devEventsSchedule(why);
  };

  let req;
  try {
    req = https.request(
      {
        host: '127.0.0.1',
        port,
        path: DEV_EVENTS_PATH,
        method: 'GET',
        agent: false,
        rejectUnauthorized: false,
        headers: {
          'X-Sunshine-Local-Token': token,
          Accept: 'text/event-stream',
          'Cache-Control': 'no-cache'
        }
      },
      (res) => {
        if (res.statusCode !== 200) {
          if (res.statusCode === 401) hostManager.api.refreshToken(true); // token 刚轮换，下一次用新的
          res.resume();
          settle(`http_${res.statusCode}`);
          return;
        }
        devEventsFails = 0;
        appLog('INFO', `SMLDevEvents: connected n=${devEventsConnectCount} (${res.statusCode})`);
        res.setEncoding('utf8');
        let buf = '';
        res.on('data', (chunk) => {
          buf += chunk;
          // 只留一行的余量；正常一条事件几十字节，防御性截断就够了
          if (buf.length > 8192) buf = buf.slice(-4096);
          const lines = buf.split('\n');
          buf = lines.pop() || ''; // 最后一行可能是半条，留到下一次
          for (const line of lines) {
            const t = line.trim();
            if (!t.startsWith('data:')) continue; // ": ping" 保活在这里被丢掉
            try {
              const ev = JSON.parse(t.slice(5).trim());
              if (ev && ev.kind === 'devicesChanged') devEventsNotify();
            } catch {
              /* 不是 JSON 的 data 行一律忽略 */
            }
          }
        });
        res.on('end', () => settle('end', { connected: true }));
        res.on('aborted', () => settle('aborted', { connected: true }));
        res.on('error', (e) => settle(String((e && e.code) || (e && e.message) || 'error'), { connected: true }));
      }
    );
  } catch (e) {
    settle(`request_failed:${e && e.message}`);
    return;
  }

  devEventsReq = req;
  req.on('error', (e) => settle(String((e && e.code) || (e && e.message) || 'error')));
  req.end();
}

/** 退出时只断开，不重连。 */
function devEventsStop() {
  devEventsGiveUp = true;
  if (devEventsTimer) {
    clearTimeout(devEventsTimer);
    devEventsTimer = null;
  }
  if (devEventsReq) {
    try {
      devEventsReq.destroy();
    } catch {
      /* 已经关了 */
    }
    devEventsReq = null;
  }
}

function registerHostIpc() {
  ipcMain.handle('host:status', () => hostManager.status());
  ipcMain.handle('host:start', async () => {
    const r = await hostManager.start();
    appLog(r.ok ? 'INFO' : 'ERROR', `host:start 结果 ok=${r.ok} out=${String(r.out || '').slice(0, 200)}`);
    if (r.ok) {
      pushPairingSecret('服务启动');
      refreshTraySoon();
    }
    return r;
  });
  ipcMain.handle('host:stop', async () => {
    const r = await hostManager.stop();
    appLog(r.ok ? 'INFO' : 'ERROR', `host:stop 结果 ok=${r.ok} out=${String(r.out || '').slice(0, 200)}`);
    if (r.ok) refreshTraySoon();
    return r;
  });
  ipcMain.handle('host:addresses', () => hostManager.addresses());
  ipcMain.handle('host:identity', () => hostManager.identity());
  /* 0.2-15：授权客户端列表（47990 /api/clients/list）。该 fork 的字段名是 named_certs，
     每项带 name / uuid / streaming（streaming=true 就是「这台正连着」）。
     本机页的被控中横幅与左栏「其它设备」都吃这一份，不另造查询。 */
  ipcMain.handle('host:clients', async () => {
    try {
      const r = await hostManager.api.clients();
      clientsListReads += 1;
      const list = (r && (r.named_certs || r.named_devices || r.clients)) || [];
      return list.map((c) => ({
        name: String((c && c.name) || '').slice(0, 64),
        uuid: String((c && c.uuid) || '').slice(0, 64),
        streaming: !!(c && c.streaming),
        last_seen: (c && c.last_seen) || null
      }));
    } catch (e) {
      appLog('WARN', `host:clients 读取失败 ${e && e.message}`);
      return [];
    }
  });
  ipcMain.handle('host:logs', (_e, n) => hostManager.logTail(Number(n) || 120));
  /* 0.3-41 收尾小改：左栏「其它设备」在主机网页端没起来（confighttp 没监听 47990）时不许一片空白。
     单独给一个「网页端通不通」的探针，故意不改 host:clients 的返回形状（它返回数组，别让老调用方踩坑）。
     已知限制：设备列表/配对清理/关闭兜底这三处仍依赖 /api/*，进 backlog，本卡不动架构。 */
  ipcMain.handle('host:clients-state', async () => {
    try {
      await hostManager.api.clients();
      return { ok: true };
    } catch (e) {
      appLog('WARN', `host:clients-state 读取失败 ${e && e.message}`);
      return { ok: false, error: String((e && e.message) || '') };
    }
  });
  ipcMain.handle('host:pin', async (_e, p) => {
    try {
      const r = await hostManager.api.savePin(p.pin, p.name);
      // 绝不记录 PIN 本身，只记提交动作与结果
      appLog('INFO', `host:pin 提交 name=${(p && p.name) || '-'} 结果=${r && r.status ? 'ok' : 'fail'}`);
      return r;
    } catch (e) {
      appLog('ERROR', `host:pin 异常: ${e && e.message}`);
      return { error: String(e && e.message) };
    }
  });
  /* 0.7-C C5：host:displays / host:save-display（旧「本机选屏」写 output_name+三个 no_operation 的旁路）已移除，
     物理屏选择改为每次会话走官方 launch 参数 display_name=<device_id>（/displays 现读 device_id 校验）。 */

  /* ---------- 0.3-04 第二刀：编码加速（本机被控端） ----------
     这个设置控制的是本机当被控端时 core 用哪一族编码器（写进 sunshine.conf 的 encoder）。
     每一步的 ENCODER try/selected 都由主进程落盘（logs\*.log），不静默换家族。 */
  ipcMain.handle('host:encoder-status', async () => {
    try {
      const st = await hostManager.encoderStatus();
      return st;
    } catch (e) {
      appLog('ERROR', `host:encoder-status 失败 ${e && e.message}`);
      return { ok: false, error: String(e && e.message) };
    }
  });

  ipcMain.handle('host:encoder-apply', async (_e, family) => {
    try {
      const r = await hostManager.applyEncoderFamily(String(family || 'auto'));
      for (const line of (r.logLines || [])) appLog('INFO', line);
      if (r.ok) {
        /* 记住的永远是「现在实际在用的那一族」：选 AMF 实测不可用、回退到 NVENC 时，
           配置里就记 nvenc —— 界面下次打开显示的是现实，不是当初点的那个。回退过程已在
           toast 与 ENCODER 日志里写清，不需要靠下拉框再表达一次。 */
        if (configStore) configStore.set({ encFamily: r.fellBack ? r.selected : String(family || 'auto') });
        appLog('INFO', `ENCODER apply requested=${r.requested} selected=${r.selected} fallback=${r.fellBack} restarted=${r.restarted}`);
      } else {
        appLog('ERROR', `ENCODER apply 失败 requested=${family} ${r.error}`);
      }
      return r;
    } catch (e) {
      appLog('ERROR', `host:encoder-apply 异常 ${e && e.message}`);
      return { ok: false, error: String(e && e.message), logLines: [] };
    }
  });
  ipcMain.handle('host:open-client', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.show();
      mainWindow.focus();
    }
    return true;
  });
  /* 0.13.1：设置页「踢人键」读写本机主机配置（只走本机回环，接远程主机时不会碰它） */
  ipcMain.handle('host:kick-hotkey-status', () => {
    try {
      return hostManager.kickHotkeyStatus();
    } catch (e) {
      return { ok: false, value: '', pauseSeconds: 300, error: String((e && e.message) || e) };
    }
  });
  ipcMain.handle('host:kick-hotkey-apply', async (_e, value) => {
    try {
      const r = await hostManager.applyKickHotkey(value);
      appLog(r.ok ? 'INFO' : 'ERROR', `KICKHOTKEY apply ok=${r.ok} changed=${r.changed ? 1 : 0}${r.ok ? '' : ' error=' + r.error}`);
      return r;
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    }
  });
  ipcMain.handle('host:close', () => {
    // 0.2-09：独立被控窗口已删；通道名保留，改为关主窗口（走现有收托盘逻辑）。
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.close();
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

/* ---------- 0.4-C：声道能力探测（面板「声道」三档置灰的唯一依据） ----------
 * 跑一次 smcore.exe --audio-probe：官方 SDL 渲染路径逐档试开 2/6/8 声道（result），
 * 并用 WASAPI GetMixFormat 读本机默认播放端点当前混音格式声道数（mixCh）。
 * 结果缓存 15 秒；只探测、不驻留设备、不写配置。探测失败 / 缺字段一律 ok:false（界面不置灰）。 */
let audioCapsCache = null;
let audioCapsAt = 0;
const AUDIO_CAPS_TTL_MS = 15000;
function probeLocalAudioCaps(force) {
  const now = Date.now();
  if (!force && audioCapsCache && now - audioCapsAt < AUDIO_CAPS_TTL_MS) return Promise.resolve(audioCapsCache);
  return new Promise((resolve) => {
    if (!fs.existsSync(STREAM_EXE)) {
      resolve({ ok: false, error: `smcore.exe not found: ${STREAM_EXE}`, tiers: {} });
      return;
    }
    let out = '';
    let done = false;
    const p = spawn(STREAM_EXE, ['--audio-probe'], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    const finish = (res) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (res && res.ok) { audioCapsCache = res; audioCapsAt = Date.now(); }
      else { audioCapsCache = null; audioCapsAt = 0; }
      resolve(res);
    };
    const timer = setTimeout(() => {
      try { p.kill(); } catch (_) { /* ignore */ }
      finish({ ok: false, error: 'audio-probe timeout', tiers: {} });
    }, 8000);
    p.stdout.on('data', (d) => { out += d.toString('utf8'); });
    p.stderr.on('data', (d) => { out += d.toString('utf8'); });
    p.on('error', (err) => finish({ ok: false, error: String((err && err.message) || err), tiers: {} }));
    p.on('close', (code) => {
      const tiers = {};
      let mixCh = 0;
      for (const line of out.split(/\r?\n/)) {
        const m = /^AUDIOCAP\s+tier=(\S+).*?\bresult=(\S+)\s+cap=(\S+)\s+mixCh=(\d+)\b.*?\breason="([^"]*)"/.exec(line);
        if (m) {
          tiers[m[1]] = { result: m[2], cap: m[3], mixCh: Number(m[4]), reason: m[5] };
          continue;
        }
        const mm = /^AUDIOCAP\s+probe=start\b.*?\bmixCh=(\d+)/.exec(line);
        if (mm) mixCh = Number(mm[1]);
      }
      const ok = code === 0 && !!tiers.stereo;
      const res = { ok, exit: code, mixCh, tiers, at: Date.now() };
      if (!ok) appLog('WARN', `audio:caps probe 失败 exit=${code} raw=${out.slice(-300)}`);
      else appLog('INFO', `audio:caps probe exit=0 mixCh=${mixCh} tiers=${Object.keys(tiers).map((k) => `${k}:${tiers[k].result}/${tiers[k].cap}`).join(',')}`);
      finish(res);
    });
  });
}
ipcMain.handle('audio:caps', (_e, payload = {}) => probeLocalAudioCaps(!!(payload && payload.force)));
/* 0.11-E 卡6：设备级静音 setter 通道（本卡只用脚本/开发通道调用它取证，界面上不加任何静音/音量按钮）。 */
ipcMain.handle('audio:set-device-muted', (_e, payload = {}) => {
  const p = payload && typeof payload === 'object' ? payload : {};
  return setDeviceAudioMuted(p.devId, !!p.muted, String(p.by || 'ipc'));
});
ipcMain.handle('audio:device-states', () => audioChannelStates());

/* ---------- T07 带宽平分：多会话 ----------
 * 一台设备有几块屏就开几路 smcore，所以主进程不能再只有一个全局 renderProc。
 * 每一路用 key 区分（渲染层传 "tab<id>"），日志、状态、hud、矩形、关闭全部按 key 走。
 */
const sessions = new Map(); // key -> { key, proc, logPath, logFd, hudBuf, statusTimer, lastStatusJSON, opts, stopReason }
/* 0.3-48：还活着的串流子进程名单。停会话时会先把会话从 sessions 摘掉再等它退，
   所以 sessions 不能当「要杀谁」的名单用；强退按这一份清，确保一个 smcore 都不留。 */
const sessionProcs = new Set();

// 串流子进程退出码 → 界面 reason（0.1.3-07）。21=初始化超时/未出帧，主进程据此给界面发 init_timeout。
// 0.3-06y / 0.5-B4：24=用户指定了单一编码、主机连能退档的家族都没报（core 的编码预检退到底）。
// 0.5-B4 起显式编码允许按 av1→hevc→h264 退一档并提示一次，24 只在这条链全空时出现。
const STREAM_EXIT_REASON_BY_CODE = { 21: 'init_timeout', 23: 'session_lost', 24: 'codec_unsupported' };

/* 0.3-24：初始化超时的原因（core 的 detail= 字段）。退出码 21 只说"超时"，
   但"网络没到数据"和"解码没出帧"要能分开，否则用户和我们都不知道去查哪一头。
   0.3-36：加 no_session —— RTSP 会话根本没建起来，跟视频数据无关，别再笼统说「网络没到数据」。 */
const STREAM_INIT_DETAIL_TEXT = {
  no_session: '连不上主机（RTSP 会话没建立），先查主机是否在线/端口是否通',
  no_data: '会话已建立，但没收到任何视频数据（视频数据没到）',
  no_decode: '视频包收到了，但解码没出帧（解码器侧）',
  timeout_15s: '15 秒内没完成初始化'
};
/** 从 core 日志里把 detail= 抠出来。退出码 21 时 core 后面还要打十几行收尾，3 行尾巴不够。 */
function readCoreInitDetail(logPath) {
  const tail = readCoreLogTail(logPath, 40);
  const m = tail.match(/detail=(no_session|no_data|no_decode|timeout_15s)/);
  const detail = m ? m[1] : '';
  return { detail, text: STREAM_INIT_DETAIL_TEXT[detail] || '' };
}

/* 0.3-06y / 0.5-B4 / 0.5-B5：core 的单一编码分支（--codec 指定了单一编码、主机 codecModes 里没有）
   已经改成「预检」：按 av1 → hevc → h264 固定链退一档并打 precheck 行，不是撞墙后重试。
   退出码 24 现在只在「整条链都没有可用家族」时出现（主机起手固定报 SCM_H264，实际不可达）。
   这里把那个编码名读出来给界面/日志，别让用户看到「exit code 24」还得自己去翻 core 日志。 */
const CODEC_FAMILY_TEXT = { av1: 'AV1', hevc: 'HEVC（H.265）', h264: 'H.264' };
function readCodecPrecheckRequested(logPath) {
  const tail = readCoreLogTail(logPath, 40);
  const m = tail.match(/CODEC precheck requested=(av1|hevc|h264) host_support=no/);
  return m ? m[1] : '';
}
function codecFailText(fam) {
  const req = fam ? `所选编码 ${CODEC_FAMILY_TEXT[fam] || fam}` : '所选编码';
  return `主机不支持任何可用编码（${req} 也不在主机能力里），会话已终止`;
}

/* ---------- 0.5-B5：主机编码能力缓存（"记忆"，键=主机证书指纹） ----------
   三条红线（跟 core/界面同一口径，别越界）：
     1) 只在 core 实时读不到 codecModes 时兜底 —— 传 --codec-caps-cache 就这一条用途；
     2) 不许用它永久置灰设置页任何编码档位（设置页三档永远可选）；
     3) 不许把它当「这台主机不支持 X」的判决：每次连上都用真实读数覆盖它（refreshHostCapsFromLog）。
   键必须是证书指纹（sha256 去冒号小写），绝不用 IP —— IP 会变（同一台机换网段仍要命中同一条）。 */
function deviceCertFp(host) {
  if (!configStore || !host) return '';
  try {
    const hit = configStore.listDevices().find((d) => d && d.host === host && d.certFp);
    return hit ? hit.certFp : '';
  } catch {
    return '';
  }
}

/** 起会话前按设备指纹取缓存；拿不到指纹 / 没有缓存就不传，只走实时值。 */
function codecCapsArgs(host, fpOverride) {
  const fp = fpOverride || deviceCertFp(host);
  if (!fp || !configStore) return [];
  let caps = {};
  try { caps = configStore.hostCaps() || {}; } catch { caps = {}; }
  const hit = fp ? caps[fp] : null;
  if (!hit || !hit.codecModes) return [];
  const age = hit.at ? Math.max(0, Math.round((Date.now() - hit.at) / 1000)) : 0;
  return ['--codec-caps-cache', `0x${hit.codecModes.toString(16)}`,
          '--codec-caps-fp', fp, '--codec-caps-age', String(age)];
}

/* 0.5-B5：老设备（配对时这一版还没有 certFp）补写指纹。
   来源是主机自己的 client.crt —— GET /sml/client-cert，已配对客户端可读；
   这跟配对响应里的 client_cert 是同一个文件，所以两条路径算出来的 fp 一定一致。
   拿不到（主机不给 / 网络不通 / 还没配对）就返回空：这次不写缓存、不传 --codec-caps-cache。 */
function fetchPeerCertPem(host, timeout = 6000) {
  return new Promise((resolve) => {
    const id = localIdentity();
    if (!id) return resolve('');
    let req;
    try {
      req = https.request({
        host, port: PAIR_PORT, path: '/sml/client-cert', method: 'GET',
        rejectUnauthorized: false, cert: id.cert, key: id.key, timeout, agent: false
      }, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          if (res.statusCode !== 200) return resolve('');
          const text = Buffer.concat(chunks).toString('utf8');
          resolve(text.includes('BEGIN CERTIFICATE') ? text : '');
        });
      });
    } catch {
      return resolve('');
    }
    req.on('timeout', () => req.destroy(new Error('peer timeout')));
    req.on('error', () => resolve(''));
    req.end();
  });
}

/** 会话起来了：用真实读数覆盖一次缓存。
    真实读数 = core 从 /serverinfo 读到的 codecModes（「主机 : … appversion=…, … codecModes=0x…」那一行）。
    从缓存兜底取值的场次 core 会打 `CODEC caps from cache`——那种场次没有真实值，跳过，别拿旧值覆盖旧值。 */
function refreshHostCapsFromLog(sess, text) {
  if (!configStore || !sess) return;
  const fp = sess.certFp || '';
  if (!fp) return;
  const blob = String(text || '');
  if (/CODEC caps from cache/.test(blob)) return;
  const m = /appversion=([^,)]*),.*?codecModes=0x([0-9a-fA-F]+)/.exec(blob);
  if (!m) return;
  const modes = parseInt(m[2], 16);
  if (!Number.isFinite(modes) || modes <= 0) return;
  let oldVal = 0;
  try {
    const hit = (configStore.hostCaps() || {})[fp];
    oldVal = hit && hit.codecModes ? hit.codecModes : 0;
  } catch { oldVal = 0; }
  const oldTxt = oldVal ? `0x${oldVal.toString(16)}` : 'none';
  configStore.setHostCap(fp, { codecModes: modes, appVersion: String(m[1] || '').trim(), at: Date.now() });
  appLog('INFO', `CAPS refresh fp=${fp} codecModes=${oldTxt} -> 0x${modes.toString(16)} key=${sess.key}`);
}

/* 0.3-24：core 的就绪口径改成「解码出第 1 帧」（不再要求已经显示）。
   两行都认，是为了让装着的旧 core 也能被正确识别；新 core 只会打「第 1 帧已解码」。 */
const STREAM_READY_MARKS = ['就绪：第 1 帧已解码', '就绪：第 1 帧已显示'];
function coreSaysReady(text) {
  return STREAM_READY_MARKS.some((m) => text.includes(m));
}

/* ---------- 0.2-04：自动重连状态机 ----------
 * 分类先于重试：sess.stopReason 只在主进程主动停会话时打（user/reconnect），
 * 意外丢失由退出码 + core 日志显式标记（心跳「连接中断」、主机优雅终止「连接断开 (code 0)」）判定，
 * 重连逻辑只看这些标记，不许靠猜。可重连 = 网络断 / 被控端服务重启 / 会话被踢 / 心跳 15s 终止；
 * 不可重连 = 用户主动、证书/PIN 被拒、主机没应用、主机主动关应用（code 0 优雅终止）。
 * 退避 2s → 5s → 10s，最多 3 次；setTimeout + cancelled 标记，不用 setInterval。 */
/* 0.3-06l：退避按卡面固定 1s → 2s → 5s → 10s → 10s，最多 5 次；5 次仍失败才判死。
   原来 2/5/10 三次的窗口太短：云主机整机冻结 3.7/10 秒那次，第三次尝试正好卡在冻结里。 */
const RECONNECT_MAX_ATTEMPTS = 5;
const RECONNECT_DELAYS_MS = [1000, 2000, 5000, 10000, 10000];
const RECONNECT_READY_TIMEOUT_MS = 20000; // 单次尝试等首帧/协商的上限（AMD 编码器重建偶尔要多等 1-2s）
/* 0.2-23：AV1 判死窗口。从日志出现「协商结果 … AV1」起算，5 秒内没等到「第 1 帧已显示」
   就判本机解码不可用。只认首帧，不拿「连接建立」当成功。 */
const AV1_FIRST_FRAME_MS = 5000;
const reconnectJobs = new Map(); // key -> { key, cancelled, timer, attempt, reason, inFlight, readyTimer, readyReject }
/* 0.11-F 卡7：标签已被关掉（unmount）/用户点了取消重连的 key。只要 key 在这个集合里，
 * startAutoReconnect 一律不再起新任务——否则在飞的那次尝试挂起来的进程、或还没退干净的旧进程
 * 上报的 termCode，会在关标签之后重新拉起一个「界面里没有标签」的幽灵会话占着主机。
 * 只有显式 render:mount（重新开标签）或手动 render:reconnect 才会把这个 key 放出来。 */
const reconnectClosedKeys = new Set();
const lastOptsByKey = new Map(); // key -> 最近一次挂载参数（会话被摘掉后重连仍有参数可用）

/** 主进程主动停会话的原因 → sess.stopReason。只有 'reconnect' 是重连流程自己停旧路，
 *  其余（关标签/切标签/重挂/关窗/退出/内部 busy 重试）一律算 user：不许触发自动重连。 */
function stopReasonFor(reason) {
  return reason === 'reconnect' ? 'reconnect' : 'user';
}

function sendReconnectEvent(key, phase, extra = {}) {
  const ctx = ctxOfKey(key);
  hostSend(ctx, 'render:reconnect', { key: wireKey(key), phase, ...extra });
}

/** 取消某一路正在跑的自动重连计时器（手动点重连 / 点取消按钮都走这里）。
 *  正在飞的那次尝试不硬杀：它回来后看到 cancelled 会自行停手，手动流程随后 stopSession 收旧进程。 */
function cancelAutoReconnect(key) {
  const job = reconnectJobs.get(key);
  if (!job) return false;
  job.cancelled = true;
  if (job.timer) clearTimeout(job.timer);
  if (job.readyTimer) clearTimeout(job.readyTimer);
  if (job.readyReject) { try { job.readyReject(new Error('cancelled')); } catch { /* ignore */ } }
  reconnectJobs.delete(key);
  writeRenderLog(`reconnect(${key}) 自动流程已取消（attempt=${job.attempt}）`);
  sendReconnectEvent(key, 'cancelled', { attempt: job.attempt });
  return true;
}

function sessionLogPath(key) {
  const safe = String(key || 'default').replace(/[^a-zA-Z0-9_-]/g, '_');
  if (app.isPackaged) {
    // 安装版统一进 logs\：default 路叫 core-default-YYYYMMDD.log，其它路 core-<key>-YYYYMMDD.log
    const name = safe === 'default'
      ? `core-default-${dayStamp()}.log`
      : `core-${safe}-${dayStamp()}.log`;
    return path.join(LOG_DIR, name);
  }
  // 开发态保持 core/build 原位置（stream-ui*.log），验收脚本的固定路径不变
  if (safe === 'default') return STREAM_LOG;
  return path.join(path.dirname(STREAM_LOG), `stream-ui.${safe}.log`);
}

/** core stdout/stderr 落盘：脱敏 + 单文件 10MB 真轮转（热路径只做计数，不每块 stat）。
 *  跨阈值时关旧 fd → 改名 .1 → 开新 fd，后续块写新文件；sess.logFd 始终指向当前 fd。 */
function writeCoreChunk(sess, logFd, chunk, pin) {
  if (sess.logTruncated) return;
  const buf = Buffer.from(redactSecrets(chunk.toString('utf8'), [pin]), 'utf8');
  if (sess.logBytes + buf.length > LOG_MAX_BYTES) {
    try { fs.closeSync(logFd); } catch { /* 已关 */ }
    if (rotateLogFile(sess.logPath)) {
      try {
        sess.logFd = fs.openSync(sess.logPath, 'w');
        sess.logBytes = 0;
        fs.writeSync(sess.logFd,
          `[${new Date().toISOString()}] [INFO] 日志超过 10MB，已轮转至 ${path.basename(sess.logPath)}.1\n`);
      } catch {
        sess.logTruncated = true;
        return;
      }
    } else {
      sess.logTruncated = true;
      return;
    }
  }
  try {
    fs.writeSync(sess.logFd, buf);
  } catch { /* ignore */ }
  sess.logBytes += buf.length;
}

/** 同步读 core 日志最后 n 行（进程退出时用，文件可能刚被轮转/关闭）。最多读尾部 8KB。 */
function readCoreLogTail(file, lines = 3) {
  try {
    const st = fs.statSync(file);
    const len = Math.min(st.size, 8192);
    const fd = fs.openSync(file, 'r');
    try {
      const buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, st.size - len);
      const rows = buf.toString('utf8').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      return rows.slice(-lines).join(' | ');
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return '';
  }
}

// T07：主进程的 console 平时没人收（用 Start-Process 直接起 electron，没有重定向），
// 所以同一行还要落到文件，才能回答"到底是谁按了停止"。
let renderLogDirReady = false;
const writeRenderLog = (line) => {
  console.log(`[render] ${line}`);
  try {
    /* 安装版 CORE_WORK_DIR 在 userData 下，首次可能还不存在——不建目录，append 会静默失败，
       于是「拒绝开始会话 / 恢复失败」这类必须留痕的行反而写不进去。 */
    if (!renderLogDirReady) {
      fs.mkdirSync(CORE_WORK_DIR, { recursive: true });
      renderLogDirReady = true;
    }
    fs.appendFileSync(
      path.join(CORE_WORK_DIR, 't07-render.log'),
      `${new Date().toISOString()} [render] ${line}\n`
    );
  } catch {
    /* 诊断写失败不影响功能 */
  }
};

/* ---------- 0.11-E 卡6：设备级音频通道骨架 ----------
 * 口径（枫思拍定）：音频不绑某一路视频会话/标签/宿主窗口/渲染页，按「被控设备（设备记录 id）」一条独立通道：
 *   该设备还有任意一块屏在串流，通道就开着；所有屏都关掉，通道才关。
 *   切标签 / 切屏 / 某路隐藏压档 / 某路掉线重连，一律不动通道：不重开、不重挂、不静音通道。
 * 通道对象：{ devId, volume, channels, muted(本机扬声器静音，默认 false), spk(哪条接扬声器，默认全接=1),
 *             ownerKey(当前发声会话), sessions(Set<会话key>) }
 * muted 语义：本机扬声器不出声 —— 不影响远端主机、不关通道、不重开音频；仍协商、仍解码，只是不输出。
 * 实现上就是「发声会话 spk=0」：给该通道下所有 core 发 stdin `audiosink 0`，通道对象与解码路径完全不动。
 */
const audioChannels = new Map(); // devId -> channel

function audioChannelLog(ch, fields) {
  const line = `AUDIOCH dev=${ch.devId} ${fields}`;
  writeRenderLog(line);
  appLog('INFO', line);
}

/** 设备级音频状态所在的 devId：优先渲染层带来的设备记录 id（opts.devId），
 *  缺了按 host 在设备记录里找；都找不到才退到 host:<host> 兜底（不拿 IP 当主键）。 */
function audioDevIdForSession(opts, host) {
  const want = String((opts && opts.devId) || '').trim();
  let list = [];
  try { list = configStore ? configStore.listDevices() : []; } catch { list = []; }
  if (want) {
    const hit = list.find((x) => x && x.id === want);
    return hit ? hit.id : want;
  }
  const byHost = list.find((x) => x && !x.self && String(x.host || '') === String(host || ''));
  return byHost ? byHost.id : `host:${host || 'unknown'}`;
}

function audioDeviceRecord(devId) {
  try {
    return (configStore ? configStore.listDevices() : []).find((x) => x && x.id === devId) || null;
  } catch { return null; }
}

function audioDeviceMutedFromStore(devId) {
  const d = audioDeviceRecord(devId);
  return !!(d && d.audioMuted);
}

/* 「哪条接扬声器」的唯一开关函数：默认全接（每台设备的通道都出声，多设备并行各播各的）。
   将来若要改成「只播当前正在看的那台设备」，只改这一个函数（例如比对当前聚焦设备的 devId），
   绝不许靠关闭/重开别的设备通道来切换。 */
function audioSpeakerSwitch(ch) {
  return !!ch && ch.spk !== 0;
}

/** 当前发声会话此刻是否真的在往本机扬声器出声（owner 且通道未静音且开关函数放行）。 */
function audioOwnerSpk(ch) {
  if (!ch || ch.muted) return 0;
  if (!audioSpeakerSwitch(ch)) return 0;
  if (!ch.ownerKey || !ch.sessions.has(ch.ownerKey)) return 0;
  return 1;
}

/** 同一设备多块屏时挑「当前可见/正在看」的那块屏发声：
 *  - 有可见会话（没 hide、最近一次 rect 非 0×0）→ 可见里最近被看到的那一路；
 *  - 都隐藏（例如去设置页）→ 不许静音通道：保留当前 owner（还在线就继续 spk=1，只是没人听），
 *    当前 owner 没了就挑一个仍在线的会话继续 spk=1；
 *  - 没有任何在线会话 → 空（通道随后销毁）。 */
function audioPickOwner(ch) {
  const members = [...ch.sessions].map((k) => sessions.get(k)).filter(Boolean);
  if (!members.length) return '';
  const vis = members.filter((s) => !s.audioHidden && s.audioRectVisible !== false);
  if (vis.length) {
    let best = vis[0];
    for (const s of vis) {
      if ((Number(s.audioVisibleAt) || 0) > (Number(best.audioVisibleAt) || 0)) best = s;
    }
    return best.key;
  }
  if (ch.sessions.has(ch.ownerKey) && sessions.has(ch.ownerKey)) return ch.ownerKey;
  let best = '';
  let bestAt = -1;
  for (const s of members) {
    const at = Number(s.audioJoinAt) || 0;
    if (at >= bestAt) { bestAt = at; best = s.key; }
  }
  return best;
}

/** 按当前通道状态重算 owner + 把 audiosink 0|1 下发给各会话（只在该会话值变化时写 stdin）。
 *  只写入「本机是否出声」开关，不关进程、不重连、不重挂、不动通道对象与解码路径。 */
function audioApplyChannel(ch) {
  const oldOwner = ch.ownerKey || '';
  const newOwner = audioPickOwner(ch);
  if (newOwner !== oldOwner) {
    ch.ownerKey = newOwner;
    // 只在发声会话真正换人时记 route（首次 open 由 join 的 open 行代表，不重复记 from=-）
    if (oldOwner && newOwner) {
      audioChannelLog(ch, `action=route from=${oldOwner} to=${newOwner}`);
    }
  }
  ch.ownerKey = newOwner || '';
  const spkOn = audioOwnerSpk(ch) === 1;
  for (const key of ch.sessions) {
    const sess = sessions.get(key);
    if (!sess || !sess.proc || !sess.proc.stdin || !sess.proc.stdin.writable) continue;
    const wantSink = (spkOn && key === ch.ownerKey) ? 1 : 0;
    if (sess.audioSinkApplied === wantSink) continue;
    try { sess.proc.stdin.write(wantSink ? 'audiosink 1\n' : 'audiosink 0\n'); } catch { /* 管道已关，忽略 */ }
    sess.audioSinkApplied = wantSink;
  }
}

function audioChannelStates() {
  const out = [];
  for (const ch of audioChannels.values()) {
    out.push({
      devId: ch.devId,
      muted: !!ch.muted,
      volume: ch.volume,
      channels: ch.channels,
      spk: audioOwnerSpk(ch) ? 1 : 0,
      spkAllowed: audioSpeakerSwitch(ch) ? 1 : 0,
      ownerKey: ch.ownerKey,
      sessions: ch.sessions.size,
      sessionKeys: [...ch.sessions]
    });
  }
  return out;
}

function audioBroadcastState(ch) {
  try {
    broadcastHosts('audio:device-state', {
      devId: ch.devId,
      muted: !!ch.muted,
      spk: audioOwnerSpk(ch) ? 1 : 0,
      ownerKey: ch.ownerKey,
      sessions: ch.sessions.size,
      volume: ch.volume,
      channels: ch.channels
    });
  } catch { /* 没有宿主窗口时忽略 */ }
}

/** 会话挂上来了：设备没通道就 open（muted 从设备记录读，重连回来的会话直接继承该设备 muted），
 *  已有通道就 join（用通道当前 muted，不重置）。 */
function audioChannelJoin(sess) {
  const devId = sess && sess.audioDevId;
  if (!devId) return;
  let ch = audioChannels.get(devId);
  if (!ch) {
    const cAll = configStore ? configStore.get() : null;
    const cOpts = (cAll && cAll.opts) || {};
    const cTg = (cAll && cAll.tg) || {};
    const cRd = (cAll && cAll.rd) || {};
    let vol = Number(cRd.vol);
    if (!Number.isFinite(vol)) vol = 100;
    vol = Math.max(0, Math.min(100, Math.round(vol)));
    const chLabel = String(cOpts.aChannels || '');
    ch = {
      devId,
      volume: vol,
      channels: chLabel === '5.1' ? '5.1' : (chLabel === '7.1' ? '7.1' : 'stereo'),
      muted: audioDeviceMutedFromStore(devId),
      spk: 1,                 // 哪条接扬声器：默认全接（audioSpeakerSwitch）
      ownerKey: '',
      sessions: new Set()
    };
    audioChannels.set(devId, ch);
    ch.sessions.add(sess.key);
    sess.audioSinkApplied = null;
    audioApplyChannel(ch);
    audioChannelLog(ch, `action=open owner=${ch.ownerKey || sess.key} spk=${audioOwnerSpk(ch)} sessions=${ch.sessions.size}`);
  } else {
    ch.sessions.add(sess.key);
    sess.audioSinkApplied = null;
    audioApplyChannel(ch);
    audioChannelLog(ch, `action=join owner=${sess.key} spk=${audioOwnerSpk(ch)} sessions=${ch.sessions.size}`);
  }
  audioBroadcastState(ch);
}

/** 会话退出了（主动停 / 掉线退出 / 关标签 / 重连前停机）：从通道摘掉；
 *  该设备最后一个会话退出时才销毁通道（close）。中间任何情况下通道对象不动。 */
function audioChannelLeave(sess) {
  if (!sess || sess.audioLeft) return;
  const devId = sess.audioDevId;
  if (!devId) return;
  const ch = audioChannels.get(devId);
  if (!ch) { sess.audioLeft = true; return; }
  if (!ch.sessions.delete(sess.key)) { sess.audioLeft = true; return; }
  sess.audioLeft = true;
  if (ch.sessions.size === 0) {
    ch.ownerKey = '';
    audioChannels.delete(devId);
    audioChannelLog(ch, `action=close owner=${sess.key} spk=0 sessions=0`);
  } else {
    audioApplyChannel(ch);
    audioChannelLog(ch, `action=leave owner=${sess.key} spk=${audioOwnerSpk(ch)} sessions=${ch.sessions.size}`);
  }
  audioBroadcastState(ch);
}

/** 可见性/隐藏态变了：重算发声会话（不碰通道生命周期）。 */
function audioNoteVisibility(sess) {
  if (!sess || !sess.audioDevId) return;
  const ch = audioChannels.get(sess.audioDevId);
  if (!ch || !ch.sessions.has(sess.key)) return;
  const before = ch.ownerKey;
  const mutedBefore = ch.muted;
  audioApplyChannel(ch);
  if (ch.ownerKey !== before || ch.muted !== mutedBefore) audioBroadcastState(ch);
}

/** 设备级静音 setter（IPC `audio:set-device-muted {devId, muted, by?}` 的唯一实现；本卡不加入口按钮）。
 *  muted 是设备级单一状态：改一次立刻对同一设备所有会话/标签/窗口生效并广播到全部宿主窗口，同时落设备记录。 */
function setDeviceAudioMuted(devId, muted, by) {
  const id = String(devId || '').trim();
  const on = !!muted;
  if (!id) return { ok: false, error: 'missing devId' };
  const ch = audioChannels.get(id);
  const prev = ch ? !!ch.muted : audioDeviceMutedFromStore(id);
  const rec = audioDeviceRecord(id);
  if (rec && configStore) {
    try { configStore.updateDevice(id, { audioMuted: on }); } catch { /* 落盘失败不影响本次会话内静音 */ }
  }
  if (ch) {
    ch.muted = on;
    audioApplyChannel(ch);
    if (prev !== on) {
      audioChannelLog(ch, `action=mute ${on ? 'on' : 'off'} by=${String(by || 'setter').replace(/\s+/g, '_')} sessions=${ch.sessions.size}`);
    }
    audioBroadcastState(ch);
  }
  return { ok: true, devId: id, muted: on, changed: prev !== on, active: !!ch, persisted: !!rec };
}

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
  // 0.2-04：core 的 OnConnectionTerminated 会打「连接断开 (code N)」。
  // code=0 是主机侧优雅终止（Limelight.h：通常=主机上的应用退出，如 /api/apps/close），
  // 非 0 是网络/崩溃/服务重启。取最后一次（日志追加，旧行不能盖新状态）。
  const termMatches = [...text.matchAll(/连接断开 \(code (-?\d+)\)/g)];
  if (termMatches.length) {
    out.termCode = Number(termMatches[termMatches.length - 1][1]);
    out.hostClosed = out.termCode === 0;
  }
  return out;
}

/* ---------- 0.3-17：给界面用的「本窗口帧统计」（只读，纯展示） ----------
 * 口径写死在 docs/0.3-17-统计展示口径.md，这里只做换算，不做任何判断：
 *   有效刷新 fps = fr / 窗口秒数（fr = core 的解码出帧数，不是 au、更不是字节推算）
 *   合并占比     = mx / au（mx = picsSum - picsParsed，合并多出来的帧数；au 是本窗口到达的 AU 数）
 *   合并 AU 个数 = mg（core 数得出来的合并 AU 个数），mg/mx < 0 表示这一窗没有样本（例如 AV1）
 * 返回 null = 这一窗没有任何可展示的样本，界面显示「—」，绝不补 0。
 */
function framesOfRow(row) {
  if (!row) return null;
  const fr = Number(row.fr);
  const winMs = Number(row.winMs) || 0;
  if (!Number.isFinite(fr) || fr < 0 || winMs <= 0) return null;
  const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : null);
  const au = num(row.au);
  const mg0 = num(row.mg);
  const mx0 = num(row.mx);
  const lost = num(row.lost);
  const mg = mg0 !== null && mg0 >= 0 ? mg0 : null;   // -1 = 没有样本，不转成 0
  const mx = mx0 !== null && mx0 >= 0 ? mx0 : null;
  /* 0.10 卡4：主机侧处理耗时均值（10 秒 VSTAT 的 host=avg/p95/max 中的 avg；不含网络往返）。
     老 core / 没有样本时是 null，界面显示「—」，绝不给写死数字。 */
  const hostAvg0 = Number(row.hostAvg);
  const hostAvg = (row.hostAvg !== undefined && row.hostAvg !== null && Number.isFinite(hostAvg0) && hostAvg0 >= 0) ? hostAvg0 : null;
  return {
    win: Number((winMs / 1000).toFixed(1)),
    fps: Number(((fr * 1000) / winMs).toFixed(1)),   // 有效刷新 fps（fr 口径）
    au,
    fr,
    mg,
    mx,
    lost,
    shown: num(row.shownWin),
    queuePeak: num(row.queuePeak),
    hostAvg,
    res: row.res || null,
    // 合并占比只在「au 有值、mx 有样本」时给；否则 null（界面显示「—」）
    mergeRatio: au !== null && au > 0 && mx !== null ? Number((mx / au).toFixed(3)) : null,
    at: Number(row.at) || 0
  };
}

/* ================= 0.3-20：自动档选档判据（0.3-02b T02 的判据修正） =================
 * 只作用于「自动」档（opts.bitrate 为空/0）。手动档/自定义档（opts.bitrate>0）是红线：
 * 永不介入、不封顶、原值透传。自动档只在起播时选一次，会话内不调整
 * （会话中改码率=重 ANNOUNCE 重连约 2s，频繁自降比不调更糟）。
 *
 * 先把 VSTAT 两个数的口径写死（0.3-20 T01 查证，详见 docs/0.3-20-recv口径与选档判据.md）：
 *   recv = 本窗口「解码前视频 AU 字节」× 8 / 窗口毫秒 = kbps。数的是客户端真正到手的
 *          Annex-B 视频载荷，不含 FEC 冗余、RTP/UDP 头、音频，比线上真实占用略低几个百分点。
 *          （不是字节当比特，也不是按秒/按 10 秒的窗口错位：同一场的 5 s 行「平均每帧 2014 字节」
 *           与 recv=1044 kbps 完全对得上。）
 *   req  = g_videoCapKbps = --bitrate 经 Sunshine 记账（×0.8 −512 −500）后的「主机侧视频上限」。
 *          它是「最多允许编码器用多少」，不是「这一场应该收到多少」：主机编码器是 CBR 但
 *          cbr_padding=false（Sunshine-Foundation src/video.cpp），内容简单时只发需要的字节，
 *          不补齐到上限。
 * 所以 recv/req 量的是「内容占了多少预算」，不是「链路够不够」：静止桌面 720p60 只要 ~1 Mbps，
 * 比值恒 7%，旧判据（<0.85 就降档）会把每一场自动档都压到最低档。这是 0.3-20 要修的病。
 *
 * 新判据（0.3-04 第三刀统一口径后）只用两个事实，不用任何经验系数（不再出现 0.85 / 60% 这类拍出来的系数）：
 *   1) asked：上一场真正请求的档位（自动档=上次选出来的档，手动档=用户选的值）；
 *   2) damage：上一场的受损率 = (au + mx + lost − fr) / (au + mx + lost)，与 0.3-15 提示**同一条式子、同一个阈值**。
 * 上一场受损率 < 15% → 沿用 asked 档，不降；≥ 15%（含等于）→ 只降一档，降到底就停。
 * 丢掉「lost>0 就降」的老判据：丢 1 帧是一次瞬时抖动，不构成"链路不足"，3/600 = 0.5% 远够不上 15%。
 * 另外，时长不足一个完整统计窗口 80% 的半窗不进历史、也不参与判定（见 splitVstatWindows）：
 * 关标签几乎都停在半窗上，拿那半截数据拽下一场，才会一场一场降到底。
 * 历史只存成功会话（出过首帧且有 VSTAT），按 被控IP+分辨率+帧率 分 key，最近 3 条。
 */
const BW_TIERS = [2000, 5000, 10000, 20000, 40000, 80000]; // 只能用 UI 已有档位，不得新增
/* 0.11-G 卡8：隐藏压档另立一套试验档（kbps），与 UI 可选档 BW_TIERS 解耦；
   主机 /bitrate 只要求 >0 且 ≤800000（dynamic_params.cpp:84），所以 1000/500/200/100 都合法。
   最终 HIDE_KBPS = 真机实测干净的最低档（四档 1M→0.5M→0.2M→0.1M 逐档 ≥10 分钟）。 */
const HIDE_TIERS = [1000, 500, 200, 100];
const HIDE_KBPS = 100;
const BW_HISTORY_FILE = () => path.join(app.getPath('userData'), 'bw-autopick-history.json');
/* 降档阈值：恰好等于 0.3-15 那条超发提示的阈值（HINT_DAMAGE 引这个常量，不另写一个 0.15）。
   比较符写死为 >=（含等于）：受损率 0.150 就降档，不留"大概 15%"的余地。 */
const DAMAGE_THRESHOLD = 0.15;
/* 一个完整统计窗口的长度：core 侧 `elapsed >= 10000` 才打印一行 VSTAT（smcore_main.cpp），
   所以窗口时长是 10 秒，加载/起播的第一窗会略长于 10 秒，退流时的尾巴会明显短于 10 秒。 */
const VSTAT_WIN_MS = 10000;
/* 短于整窗的这个比例就算「半窗」：丢掉那一段，而不是把它当有效样本。 */
const VSTAT_FULL_WIN_RATIO = 0.8;

function bwMedian(nums) {
  const a = (nums || []).map(Number).filter((n) => Number.isFinite(n)).sort((x, y) => x - y);
  if (!a.length) return 0;
  const mid = a.length >> 1;
  return a.length % 2 ? a[mid] : (a[mid - 1] + a[mid]) / 2;
}
function bwLargestTierLE(candidate) {
  let chosen = BW_TIERS[0]; // 候选低于最小档时兜底 2Mbps，不落 0
  for (const t of BW_TIERS) if (t <= candidate) chosen = t;
  return chosen;
}
function bwNearestTier(candidate) {
  let chosen = BW_TIERS[0];
  let best = Infinity;
  for (const t of BW_TIERS) {
    const d = Math.abs(t - candidate);
    if (d < best) { best = d; chosen = t; }
  }
  return chosen;
}
// 不小于 candidate 的最小已有档；候选超过 80M 就取 80M（只用来把记账上限反推回原档位）。
function bwSmallestTierGE(candidate) {
  for (const t of BW_TIERS) if (t >= candidate) return t;
  return BW_TIERS[BW_TIERS.length - 1];
}
function bwKeyOf(host, width, height, fps) {
  return `${host}|${Number(width) || 0}x${Number(height) || 0}@${Number(fps) || 0}`;
}
/* 0.3-15 S0.1：key 的分辨率或帧率为空/0 就是退化 key（例如开发钩子下 `192.0.2.22|0x0@0`）。
   这种情况不同档位的样本会挤进同一个 key（720p60 的 1044 与 1080p60 的 5594 混档），
   所以这条样本直接丢，宁可少一条历史也不混档。 */
function bwKeyDegenerate(key) {
  const m = /^([^|]*)\|(\d+)x(\d+)@(\d+)$/.exec(String(key || ''));
  if (!m) return true;  // 连 key 格式都不对：同样不写
  return Number(m[2]) <= 0 || Number(m[3]) <= 0 || Number(m[4]) <= 0;
}
function loadBwHistory() {
  try {
    const j = JSON.parse(fs.readFileSync(BW_HISTORY_FILE(), 'utf8'));
    if (j && typeof j === 'object' && j.entries) return j;
  } catch { /* 无文件或损坏都按空历史处理 */ }
  return { version: 1, entries: {} };
}
function saveBwHistory(hist) {
  try {
    fs.mkdirSync(path.dirname(BW_HISTORY_FILE()), { recursive: true });
    fs.writeFileSync(BW_HISTORY_FILE(), JSON.stringify(hist, null, 2));
  } catch (e) {
    appLog('WARN', `AUTOPICK 历史落盘失败: ${e && e.message}`);
  }
}
// 纯选档逻辑：输入 host/分辨率/帧率 + 历史对象，输出 {key,hist,recvEsKbps,askedTier,damage,chosen,reason}。
// 0.3-20：判据不再是 recv/req 的比值，改用「上一场真正要的档位 asked」+「上一场有没有真缺帧 lost」。
function pickAutoBitrate({ host, width, height, fps, history }) {
  const key = bwKeyOf(host, width, height, fps);
  const rows = (history && history.entries && history.entries[key]) || [];
  const hist = rows.length ? rows.map((r) => r.recv).join(',') : 'none';
  if (!rows.length) {
    return { key, hist, recvEsKbps: 0, askedTier: 0, damage: null, chosen: 10000, reason: 'no_history_default_10M' };
  }
  // 只做诊断用的实收中位数（kbps，解码前视频 AU 字节）。它代表「内容用了多少」，不代表链路能力。
  const recvEsKbps = Math.round(bwMedian(rows.map((r) => r.recv)));
  // 上一场真正请求的档位。新记录直接有 asked；老记录只有 req（主机侧记账上限），
  // 按「不小于 req 的最小档」反推——上限只会比请求值小，反推回去就是原来那个档，不需要系数。
  const askedOf = (r) => {
    const a = Number(r.asked);
    if (a > 0) return a;
    const q = Number(r.req);
    return q > 0 ? bwSmallestTierGE(q) : 0;
  };
  const askedRows = rows.map(askedOf).filter((n) => n > 0);
  const askedRaw = askedRows.length ? bwMedian(askedRows) : 0;
  const askedTier = askedRaw > 0 ? bwNearestTier(askedRaw) : 0;
  const last = rows[rows.length - 1] || {};
  // 受损率只认 0.3-15 定稿的那一条式子（写进历史时已经算好存在 damage 里，见 recordBwHistory）。
  // 可能是 null（老记录没有 au/fr/mx/lost，不猜）；Number(null)=0 会把它当「没受损」，所以先单独判。
  const damage = (last.damage === null || last.damage === undefined || last.damage === '')
    ? null
    : (Number.isFinite(Number(last.damage)) ? Number(last.damage) : null);
  if (!askedTier) {
    // 历史里连请求值都没有（例如只留下 req=0 的离线回放）—— 不拿实收去猜能力，回到 10M 默认。
    return { key, hist, recvEsKbps, askedTier: 0, damage, chosen: 10000, reason: 'no_asked_tier_default_10M' };
  }
  const idx = BW_TIERS.indexOf(askedTier);
  /* 0.3-04 第三刀：判据只看受损率，阈值与 0.3-15 提示同一个常量、同一条式子。
     >= （含等于）：0.150 也算「链路不足」。不再看 lost>0——3 帧 / 600 帧 = 0.5% 只是一次瞬时抖动。 */
  if (damage !== null && damage >= DAMAGE_THRESHOLD) {
    if (idx > 0) {
      return {
        key, hist, recvEsKbps, askedTier, damage,
        chosen: BW_TIERS[idx - 1],
        reason: `damage>=${DAMAGE_THRESHOLD}_step_down_from=${askedTier}`
      };
    }
    return { key, hist, recvEsKbps, askedTier, damage, chosen: askedTier, reason: `damage>=${DAMAGE_THRESHOLD}_at_floor=${askedTier}` };
  }
  /* 受损率没到 15%（或历史里根本没有可用证据）：上一场这个档位跑得通，就照旧，
     不因为实收小、也不因为丢过 1-2 帧去降档。 */
  return {
    key, hist, recvEsKbps, askedTier, damage,
    chosen: askedTier,
    reason: damage === null ? `no_damage_keep=${askedTier}` : `healthy_keep=${askedTier}`
  };
}
/* 0.3-04 第三刀：把「半窗」挑出来。
   VSTAT 行本身不带时长（0.3-16 之后字段顺序定死，本卡也不许动 VSTAT 字段），
   所以窗口时长只能在主进程按到达时刻算：
     第 0 行覆盖 (会话起播时刻, at0]，第 i 行覆盖 (at[i-1], at[i]]。
   短于整窗 80% 的那一段算半窗：不进历史、不参与判定。
   没有 at 的行（老版本落盘的样本 / 手写单测行）当成完整窗口——不拿猜出来的时长去否掉样本。 */
function splitVstatWindows(sess, rows) {
  const startAt = Number(sess && sess.vstatStartAt) || 0;
  const usable = [];
  const partial = [];
  let prev = startAt;
  for (const r of rows) {
    const at = Number(r && r.at) || 0;
    let ms = VSTAT_WIN_MS;
    if (at > 0 && prev > 0) ms = at - prev;
    if (at > 0 && ms > 0 && ms < VSTAT_WIN_MS * VSTAT_FULL_WIN_RATIO) partial.push({ row: r, ms });
    else usable.push(r);
    if (at > 0) prev = at;
  }
  return { usable, partial };
}

// 成功会话退出时把本路统计追加进历史（每个 key 最近 3 条）。
function recordBwHistory(sess) {
  try {
    // 0.3-21 S1.1：同一个 session 只落一条历史。历史只留 3 条，
    // 两条路径各记一次的话，三条里两条是同场重复，AUTOPICK 的判据就被自己的样本稀释了。
    if (sess.bwHistoryWritten) {
      writeRenderLog(`AUTOPICK history-skip reason=already_recorded key=${sess.bwKey || 'unknown'}`);
      return;
    }
    /* 0.11-G 卡8：隐藏压档期间的低码率读数只是隐藏策略造成的，不代表这台机器/这条链路的选档能力。
       当前处于隐藏态（hide/rehide 之后、show 之前）的会话一律不落盘、不参与下次自动选档。 */
    if (sess.hidden) {
      writeRenderLog(`AUTOPICK history-skip reason=hidden key=${sess.bwKey || 'unknown'}`);
      return;
    }
    const raw = sess.vstats || [];
    if (!sess.readySeen || !raw.length) return; // 只存成功会话（出过首帧且有 VSTAT）
    // 0.3-15 S0.1：退化 key 的样本丢弃，不写历史（见 bwKeyDegenerate）。
    if (bwKeyDegenerate(sess.bwKey)) {
      writeRenderLog(`AUTOPICK history-skip reason=degenerate_key key=${sess.bwKey || 'unknown'}`);
      return;
    }
    /* 0.3-04 第三刀：半窗先丢掉。关标签几乎每场都停在窗口中途，
       那一段带着退流时断掉的那几帧（lost=3 这种），拿它拽下一场就是「一场一场降到底」。 */
    const split = splitVstatWindows(sess, raw);
    const vs = split.usable;
    if (split.partial.length) {
      const tail = split.partial[split.partial.length - 1];
      writeRenderLog(`AUTOPICK history-skip reason=partial_window key=${sess.bwKey || 'unknown'}`
        + ` win_ms=${tail.ms} nominal_ms=${VSTAT_WIN_MS} rows=${raw.length} usable=${vs.length}`
        + ` lost=${Number.isFinite(Number(tail.row && tail.row.lost)) ? Number(tail.row.lost) : 'na'}`);
    }
    // 整场只有半窗（会话不足一个完整窗口）：宁可少一条历史，也不拿半截数据影响下次选档。
    if (!vs.length) return;
    const recvMed = bwMedian(vs.map((v) => v.recv));
    const reqMed = bwMedian(vs.map((v) => v.req));
    if (recvMed <= 0) return;
    // 本场真正请求的档位（自动档=选出来的档，手动档=用户值）：选档判据的锚点。
    const asked = Number(sess.opts && sess.opts.bitrate) || 0;
    // 受损率只留作诊断。0.3-15 定稿（v2）统一成一条式子：
    //   受损率 = (au + mx + lost − fr) / (au + mx + lost)
    // mx = 合并多出来的帧数（VSTAT 尾字段），lost = 真缺帧（帧序号断档），
    // au + mx + lost 才是「本窗口本该出多少帧」——被丢掉的 AU 也在分母里，
    // 所以单纯丢包同样会算出受损率（v1 漏的就是这一项）。
    // mx=0、lost=0 时它退化成 (au − fr) / au（不是 lost/(fr+lost)，旧表述已废）。
    // 老日志没有 mx（0.3-17 那批）时用 (au − fr) / au；再老的连 au 都没有，才退回 lost/(fr+lost)。
    const withFrames = vs.filter((v) => Number.isFinite(v.fr) && Number.isFinite(v.lost));
    const lostSum = withFrames.reduce((a, v) => a + v.lost, 0);
    const frSum = withFrames.reduce((a, v) => a + v.fr, 0);
    const withAu = vs.filter((v) => Number.isFinite(v.au) && v.au > 0 && Number.isFinite(v.fr));
    const auOnlySum = withAu.reduce((a, v) => a + v.au, 0);
    const frAuSum = withAu.reduce((a, v) => a + v.fr, 0);
    const lostAuSum = withAu.reduce((a, v) => a + (Number.isFinite(v.lost) ? v.lost : 0), 0);
    const withMx = vs.filter((v) => Number.isFinite(v.au) && Number.isFinite(v.mx) && v.mx >= 0 && Number.isFinite(v.fr));
    const auSum = withMx.reduce((a, v) => a + v.au, 0);
    const mxSum = withMx.reduce((a, v) => a + v.mx, 0);
    const frMxSum = withMx.reduce((a, v) => a + v.fr, 0);
    const lostMxSum = withMx.reduce((a, v) => a + (Number.isFinite(v.lost) ? v.lost : 0), 0);
    let damage = null;
    const totalMx = auSum + mxSum + lostMxSum;
    if (withMx.length && totalMx > 0) damage = (totalMx - frMxSum) / totalMx;
    else if (withAu.length && auOnlySum > 0) damage = (auOnlySum + lostAuSum - frAuSum) / (auOnlySum + lostAuSum);
    else if (withFrames.length && frSum + lostSum > 0) damage = lostSum / (frSum + lostSum);
    const hist = loadBwHistory();
    hist.unit = 'recv=kbps 解码前视频AU字节(不含FEC/RTP/音频)；req=kbps 主机侧记账上限(上限不是应收)；asked=kbps 本场真正请求的档位';
    const key = sess.bwKey || 'unknown';
    const arr = Array.isArray(hist.entries[key]) ? hist.entries[key] : [];
    arr.push({
      asked,
      recv: Math.round(recvMed),
      req: Math.round(reqMed),
      ratio: reqMed > 0 ? Number((recvMed / reqMed).toFixed(3)) : 1, // 只做诊断（预算占用率），不参与选档
      damage: damage === null ? null : Number(damage.toFixed(3)),
      lost: lostSum,
      mx: withMx.length ? mxSum : null,
      ts: Date.now()
    });
    hist.entries[key] = arr.slice(-3);
    saveBwHistory(hist);
    sess.bwHistoryWritten = true; // 落盘成功才算写过，跳过（无 vstats / 退化 key）不占这条
    writeRenderLog(`AUTOPICK history-saved key=${key} asked=${asked} recvEsKbps=${Math.round(recvMed)} reqCapKbps=${Math.round(reqMed)} damage=${damage === null ? 'na' : damage.toFixed(3)} lost=${withFrames.length ? lostSum : 'na'} n=${hist.entries[key].length}`);
  } catch (e) {
    appLog('WARN', `AUTOPICK 历史记录异常: ${e && e.message}`);
  }
}

/* ---------- 0.3-15：超发提示（只提示，绝不自动降码率） ----------
 * 红线：这一段只产出「要不要提示」这一个布尔值。它不写 opts.bitrate、不重挂、不调 core 参数、
 * 不影响手动档透传，也没有任何「自动优化」的入口。用户不点「去调整」，就什么都不发生。
 * 手动档同样提示：手动 40M 拉不动时提示正是兜底手段，红线针对的是「自动改」，不是「不许提醒」。
 */
const HINT_WIN_MS = 60000;        // 最近 60 秒
const HINT_MIN_WINDOWS = 3;       // 其中至少 3 个统计窗口达到阈值
const HINT_DAMAGE = DAMAGE_THRESHOLD;  // 15%：与自动档降档判据共用一个常量，两处门槛永远是同一个数
const HINT_COOLDOWN_MS = 120000;  // 同一会话 120 秒内最多弹一次

/* 单窗口受损率（0.3-15 v2）= (au + mx + lost − fr) / (au + mx + lost)。
   lost 进分母：被丢掉的 AU 也是「本该出」的帧，所以单纯丢包不再被漏掉。
   mx<0 或 au<=0 表示这一行没有有效样本（AV1 / 全 -1），返回 null，不参与任何判定。
   lost 字段缺失（0.3-17 之前的老行）按 0 算——那批行本来也没有 mx，仍会走 null。 */
function vstatDamage(row) {
  const au = Number(row && row.au);
  const mx = Number(row && row.mx);
  const fr = Number(row && row.fr);
  const lost = row && row.lost === undefined ? 0 : Number(row && row.lost);
  if (!Number.isFinite(au) || !Number.isFinite(mx) || !Number.isFinite(fr) || !Number.isFinite(lost)) return null;
  if (au <= 0 || mx < 0 || fr < 0 || lost < 0) return null;
  const total = au + mx + lost;
  if (total <= 0) return null;
  return (total - fr) / total;
}

/* 每收到一行 VSTAT 调一次：维护本路最近 60 秒的窗口序列，满足三条（≥3 窗 / ≥15% / 冷却已过）才提示。 */
function noteVstatDamage(sess, row) {
  const d = vstatDamage(row);
  if (d === null) return;                       // 无样本行不进序列，也不清旧序列
  if (!sess) return;
  const now = Date.now();
  const arr = sess.dmgWindows || (sess.dmgWindows = []);
  arr.push({ t: now, d });
  while (arr.length && now - arr[0].t > HINT_WIN_MS) arr.shift();
  const hits = arr.filter((x) => x.d >= HINT_DAMAGE);
  if (hits.length < HINT_MIN_WINDOWS) return;
  /* 0.3-25：真全屏时不再「不弹、只留 pending」。提示条现在由全屏浮层窗画（主窗顶栏虽然收着，
     浮层窗在画面之上），所以全屏和窗口态走同一条显示路径，冷却也一视同仁。 */
  const lastAt = Number(sess.hintAt) || 0;
  if (lastAt && now - lastAt < HINT_COOLDOWN_MS) {   // lastAt=0 = 这场还没提示过
    writeRenderLog(`BW-HINT skip=cooldown key=${sess.key} windows=${hits.length}/${arr.length} sinceLastMs=${now - lastAt}`);
    return;
  }
  sess.hintAt = now;
  const med = bwMedian(hits.map((x) => x.d));
  writeRenderLog(`BW-HINT show key=${sess.key} windows=${hits.length}/${arr.length} damageMed=${med.toFixed(3)} bitrateUnchanged=1`);
  hostSend(sess.ctx, 'render:bitrate-hint', {
    key: sess.rawKey || wireKey(sess.key),
    windows: hits.length,
    damageMed: Number(med.toFixed(3))
  });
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

/** 0.2-23：协商到 AV1、5 秒内没有首帧 → 判本机解码不可用。
 *  先落盘记忆（下次不再 offer AV1），再把文案推给界面，最后自己停会话。
 *  stopSession 会打 stopReason=user，0.2-04 的自动重连不会接手（本卡不做连上后降级重连）。 */
function onAv1Unsupported(key, sess) {
  const host = (sess && sess.opts && sess.opts.host) || '-';
  appLog('WARN', `AV1 解码不可用：5 秒内没有首帧，中止 key=${key} host=${host}`);
  try {
    configStore.set({ av1_decode_unsupported: true, av1_decode_checked_at: Date.now() });
  } catch (e) {
    appLog('WARN', `写 AV1 解码标记失败: ${e && e.message}`);
  }
  hostSend(sess && sess.ctx, 'render:status', {
    key: (sess && sess.rawKey) || wireKey(key),
    connected: false,
    fatal: true,
    code: 'av1_unsupported',
    reason: '本机不支持 AV1 解码，请改用 H.264'
  });
  stopSession(key, 'av1-unsupported');
}

/** 0.2-23：5 秒到点后的三分支判定（只判这一次，不循环延长、不重试）。
 *  1) 解码器初始化失败 → 本机确实没有 AV1 解码器：落盘 + 文案 + 停会话。
 *  2) 日志里有「画面暂停 / 连接中断」且其后没有「画面恢复」→ 链路抖动，不是解码问题：
 *     不写 av1_decode_unsupported、不停会话，只推一条非致命提示，让 0.2-04 的重连接手。
 *     （实测 A↔C 出现过 6.8 秒才恢复的停顿；纯按 5 秒计时会把它永久写成「不支持 AV1」。）
 *  3) 其余（会话还在跑、没有暂停标记、就是没出首帧）→ 判 AV1 不可用。
 *  注：core 的暂停心跳要累计 30 帧才启用，所以「一帧都没收到」不会出现暂停标记，落在第 3 支。 */
function judgeAv1Timeout(key, sess) {
  const tail = readCoreLogTail(sess.logPath, 40);
  if (/解码器初始化失败|decoder init/i.test(tail)) {
    onAv1Unsupported(key, sess);
    return;
  }
  const lastPause = Math.max(tail.lastIndexOf('画面暂停'), tail.lastIndexOf('连接中断'));
  const lastResume = tail.lastIndexOf('画面恢复');
  if (lastPause >= 0 && lastResume < lastPause) {
    appLog('WARN', `AV1 首帧超时=链路抖动（有暂停标记且未恢复），不判解码不可用 key=${key}`);
    hostSend(sess && sess.ctx, 'render:notice', {
      key: (sess && sess.rawKey) || wireKey(key),
      message: '连接卡住，请检查网络后重试',
      level: 'warn'
    });
    return;
  }
  onAv1Unsupported(key, sess);
}

function startStatusWatch(key) {
  const s = sessions.get(key);
  if (!s) return;
  stopStatusWatch(key);
  s.statusTimer = setInterval(() => {
    const cur = sessions.get(key);
    if (!cur || cur.reading) return;
    if (!hostAlive(cur.ctx)) return;
    cur.reading = true;
    readLogTail(cur.logPath)
      .then((text) => {
        if (text === null) return;
        // 读的过程中这一路可能已经被换掉/关掉了
        if (sessions.get(key) !== cur) return;
        // 自动重连单次尝试的成功口径：core 打印「就绪：第 1 帧已解码」（0.3-24 起不再等显示）。
        if (cur.readyResolve && coreSaysReady(text)) {
          cur.readyResolve(true);
          cur.readyResolve = null;
        }
        /* 0.2-23：AV1 判死窗口。协商结果里出现 AV1 就开始倒计时；先看到首帧就绪就撤销。
           计时器只在出现 AV1 协商结果时才起，H.264/HEVC 会话完全不受影响。 */
        /* 0.2-28 T2.2(a)：串流成功是「对端明确接受本机」的最强正面证据。
           /launch OK 一出现就清 —— 不等首帧，因为 launch 被接受已经说明证书在对方名单里；
           首帧那行再做一次兜底（两条都幂等，清完就不会重复落盘）。 */
        const sessHost = (cur.opts && cur.opts.host) || '';
        if (text.includes('/launch OK')) {
          clearRevokedByHost(sessHost, 'stream_ok');
        }
        if (coreSaysReady(text)) {
          cur.readySeen = true;
          clearRevokedByHost(sessHost, 'stream_ok');
          if (cur.av1Timer) { clearTimeout(cur.av1Timer); cur.av1Timer = null; }
          /* 0.5-B4 / 0.5-B5：显式编码预检发现主机没报这个家族、core 按固定链退了一档时，
             就绪后读一次 core 日志尾，命中 precheck 行就推一条一次性提示（同一会话只推一次，不刷屏）。
             提示只描述「本次会话用了哪个」，不回写用户设置、不影响下一场请求。 */
          if (!cur.codecFallbackNoticed) {
            cur.codecFallbackNoticed = true;
            // 先用这一拍已经读到的日志尾（64KB，覆盖整场），再退回按行读——precheck 行是连接前打的，
            // 只读 40 行会被后面的音频/适配器行挤出去。
            const pat = /CODEC precheck requested=(av1|hevc|h264)(?: host_support=\w+)? -> using=(av1|hevc|h264)/;
            const fb = text.match(pat) || (readCoreLogTail(cur.logPath, 200) || '').match(pat);
            // 主机支持时 core 也打 precheck（requested 与 using 同一个），那种不算降档、不提示
            if (fb && fb[1] !== fb[2]) {
              const fromTxt = CODEC_FAMILY_TEXT[fb[1]] || fb[1];
              const toTxt = CODEC_FAMILY_TEXT[fb[2]] || fb[2];
              appLog('INFO', `显式编码预检 key=${key} requested=${fb[1]} using=${fb[2]}（主机 codecModes 没报 ${fb[1]}）`);
              hostSend(cur.ctx, 'render:notice', {
                key: cur.rawKey || wireKey(key),
                message: `主机不支持 ${fromTxt}，本次已自动改用 ${toTxt}；下次仍按你的设置请求 ${fromTxt}`,
                level: 'warn'
              });
            }
          }
          /* 0.5-B5：会话真起来了，用真实读数覆盖一次主机能力缓存（键=这台设备的证书指纹）。
             缓存只在 core 读不到 codecModes 时兜底，所以这里只做「刷新」，不参与任何档位判定。
             caps 已经从缓存兜底取值的场次没有真实读数，跳过，别拿旧值覆盖旧值。 */
          if (!cur.capsRefreshed) {
            cur.capsRefreshed = true;
            refreshHostCapsFromLog(cur, text);
          }
                  } else if (!cur.av1Armed && !cur.av1Timer && /协商结果:[^\n]*AV1/.test(text)) {
          cur.av1Armed = true;
          cur.av1Timer = setTimeout(() => {
            cur.av1Timer = null;
            if (sessions.get(key) !== cur || cur.readySeen) return;
            judgeAv1Timeout(key, cur);
          }, AV1_FIRST_FRAME_MS);
        }
        const status = parseStreamStatus(text);
        status.key = cur.rawKey || wireKey(key);
        /* 0.3-06l V6b V2：首帧就绪要能被界面看见 —— 「正在连接…」提示的消失时机就是这一刻
           （core 打了「就绪：第 1 帧已解码」）。只加一个布尔位，不改任何既有判定。 */
        if (cur.readySeen) status.ready = true;
        /* 0.3-17：带上本路最新一个统计窗口的帧数，只给界面展示（界面不拿它做任何决策）。
           没有窗口（刚连上/一行 VSTAT 都还没出）时不给，界面显示「—」。 */
        if (cur.frames) status.frames = cur.frames;
        /* 0.10 卡3：1 秒粒度界面统计（状态栏帧率用，只展示）。来自 core 的独立一行 VSTAT1，
           与上面 10 秒口径的 status.frames 完全分开；没有 1 秒样本时不给这几个字段。 */
        if (cur.frames1s) {
          status.win1s = cur.frames1s.win;
          status.dec1s = cur.frames1s.dec;
          status.lost1s = cur.frames1s.lost;
          status.mg1s = cur.frames1s.mg;
          status.mx1s = cur.frames1s.mx;
        }
        // 0.2-04：心跳终止 / 主机终止码在这里触发自动流程（进程可能还挂着，
        // 由重连流程 stopSession 收掉旧进程）。信号处理在去重之前，避免漏触发。
        handleSessionSignals(key, cur, status);
        const json = JSON.stringify(status);
        if (json === cur.lastStatusJSON) return;
        cur.lastStatusJSON = json;
        hostSend(cur.ctx, 'render:status', status);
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
  // 0.2-09：0x0 是页面显式要求 overlay 隐藏（core 侧按 rect 0x0 → SW_HIDE），不能再钳成 1。
  `rect ${Math.round(slot.x)} ${Math.round(slot.y)} ${Math.round(slot.w)} ${Math.round(slot.h)}\n`;

/** 0.2-03：相对模式锁定开关。只往 stdin 写 lock/unlock，位移完全交给 core（raw delta），
 *  主进程不算坐标。返回 false 表示这一路没有可写的 core 进程。 */
function setLock(key, on) {
  const s = sessions.get(key);
  if (!s || !s.proc || !s.proc.stdin || !s.proc.stdin.writable) return false;
  s.proc.stdin.write(on ? 'lock\n' : 'unlock\n');
  return true;
}

/* ---------- 0.6-B1：输入配置（鼠标三档 / 系统键捕获三态）→ core stdin ---------- */
function normalizeMouseModeLabel(v) {
  const s = String(v == null ? '' : v);
  if (s === '使用被控端鼠标' || s === '绝对' || s === 'host') return '使用被控端鼠标';
  if (s === '使用主控端鼠标' || s === '相对' || s === 'client') return '使用主控端鼠标';
  return '智能';
}
function mouseModeCore(label) {
  const s = normalizeMouseModeLabel(label);
  return s === '使用被控端鼠标' ? 'host' : (s === '使用主控端鼠标' ? 'client' : 'smart');
}
function normalizeSysKeysMode(v) {
  // 0.13-1：默认「总是」；只有显式 CSK_OFF/off 才落到关，全屏保留，脏值回落总是。
  const s = String(v == null ? '' : v);
  if (s === 'CSK_OFF' || s === 'off') return 'CSK_OFF';
  if (s === 'CSK_FULLSCREEN' || s === 'fullscreen') return 'CSK_FULLSCREEN';
  return 'CSK_ALWAYS';
}
function gamepadBool(v, d) {
  return (v === undefined || v === null) ? d : !!v;
}
// 0.6-B2：四个官方手柄开关（新键，不复用历史假键 pad/deadzone/rumble）
function gamepadPrefsFromConfig(c) {
  const tg = (c && c.tg) || {};
  return {
    multiController: gamepadBool(tg.multiController, true),
    swapFaceButtons: gamepadBool(tg.swapFaceButtons, false),
    backgroundGamepad: gamepadBool(tg.backgroundGamepad, false),
    gamepadMouse: gamepadBool(tg.gamepadMouse, true)
  };
}
function inputPrefsFromConfig(cfg) {
  const c = cfg || (configStore ? configStore.get() : null);
  const opts = (c && c.opts) || {};
  const mouseLabel = normalizeMouseModeLabel(opts.mouseMode);
  const sysKeys = normalizeSysKeysMode(opts.captureSysKeysMode);
  const gp = gamepadPrefsFromConfig(c);
  return { mouseLabel, mouseCore: mouseModeCore(mouseLabel), sysKeys, gp };
}
function writeInputPrefs(sess) {
  if (!sess || !sess.proc || !sess.proc.stdin || !sess.proc.stdin.writable) return;
  const p = inputPrefsFromConfig();
  const g = p.gp;
  sess.proc.stdin.write(`mouse ${p.mouseCore}\nsyskeys ${p.sysKeys}\ngp ${g.multiController ? 1 : 0} ${g.swapFaceButtons ? 1 : 0} ${g.backgroundGamepad ? 1 : 0} ${g.gamepadMouse ? 1 : 0}\n`);
  writeRenderLog(`INPUT prefs key=${sess.key} mouseMode=${p.mouseLabel}(${p.mouseCore}) syskeys=${p.sysKeys} gp=${g.multiController ? 1 : 0},${g.swapFaceButtons ? 1 : 0},${g.backgroundGamepad ? 1 : 0},${g.gamepadMouse ? 1 : 0}`);
}
function pushInputPrefsAll() {
  for (const s of sessions.values()) writeInputPrefs(s);
}
// 0.6.3-A3：改键不重连即时生效——向所有活跃会话的 core stdin 写一行热键更新（管道断忽略）。
const HOTKEY_RELEASE_DEFAULT = 'Ctrl + Alt + Enter';
const HOTKEY_STOP_DEFAULT = 'Ctrl + Alt + Shift + Q';
function hotkeyValOf(opts, key) {
  return String((opts && opts[key]) || (key === 'keyRelease' ? HOTKEY_RELEASE_DEFAULT : HOTKEY_STOP_DEFAULT));
}
function pushHotkeyPrefsAll(which, value) {
  for (const s of sessions.values()) {
    if (!s || !s.proc || !s.proc.stdin || !s.proc.stdin.writable) continue;
    try { s.proc.stdin.write(`hotkey ${which} ${value}\n`); } catch { /* 管道已断，忽略 */ }
  }
  writeRenderLog(`HOTKEY push ${which}="${value}" sessions=${sessions.size}`);
}
function writeChromeOver(on, ctx) {
  for (const s of sessions.values()) {
    if (ctx && s.ctx !== ctx) continue;
    if (s.proc && s.proc.stdin && s.proc.stdin.writable) {
      s.proc.stdin.write(on ? 'chromeover 1\n' : 'chromeover 0\n');
    }
  }
}
/* 0.6-B1：core 画面窗把画面内左键转成 uipage 行；这里把它作为真实的页面输入事件
   交给渲染进程（sendInputEvent），走页面既有 pointerdown → renderer.lock IPC。
   0.11 卡2：按发出该行的会话所属宿主（ctx）投递。 */
function pageClickAtCursor(ctx, down) {
  if (!hostAlive(ctx)) return;
  const w = ctx.win;
  try {
    // 0.6.4-D：点击画面时把宿主窗口真正拿回前台（Electron 侧 win.focus()）。
    if (down) {
      w.focus();
      writeRenderLog(`PAGE focus down host=${ctx.id} focused=${w.isFocused()}`);
      // 0.10 卡9：画面（core overlay，属自家 UI）左键按下 = 自家窗口输入，立即判一次置顶事实
      noteOwnWindowInput('uipage-down');
    }
    const wc = w.webContents;
    if (!wc || wc.isDestroyed()) return;
    const b = w.getContentBounds();
    const pt = screen.getCursorScreenPoint();
    const zf = wc.getZoomFactor() || 1;
    const x = Math.round((pt.x - b.x) / zf);
    const y = Math.round((pt.y - b.y) / zf);
    wc.sendInputEvent({ type: down ? 'mouseDown' : 'mouseUp', x, y, button: 'left', clickCount: 1 });
    writeRenderLog(`PAGE input ${down ? 'mouseDown' : 'mouseUp'} host=${ctx.id} x=${x} y=${y} (screen ${pt.x},${pt.y})`);
  } catch (e) {
    writeRenderLog(`PAGE input error: ${e && e.message}`);
  }
}
/* 0.6.4-D：core 画面窗收到画面内左键按下（任意档位）都会发一行 uifocus down；
   主进程据此调用宿主窗口.focus() 把它拿回前台，并记录结果（不许静默失败）。 */
function pageFocusHost(ctx) {
  if (!hostAlive(ctx)) return;
  const w = ctx.win;
  try {
    w.focus();
    writeRenderLog(`PAGE focus host (uifocus) host=${ctx.id} focused=${w.isFocused()}`);
    // 0.10 卡9：画面内左键按下（core 已在 WM_MOUSEACTIVATE 把宿主窗拿回前台）→ 立即判一次
    noteOwnWindowInput('uifocus-down');
  } catch (e) {
    writeRenderLog(`PAGE focus host error: ${e && e.message}`);
  }
}

/* 0.10 卡5：core 菜单闸内首击左键按下（只打印、不进任何发送路径）→ 专用通道 render:uimenu-down。
   0.11 卡2：按会话所属宿主取它自己的菜单窗并只回该宿主。 */
function onMenuFirstDown(sess) {
  const key = sess ? (sess.rawKey || wireKey(sess.key)) : '';
  const ctx = sess && sess.ctx;
  const menuWin = ctx && ctx.menuWin;
  if (!hostAlive(ctx) || !menuWin || menuWin.isDestroyed() || !menuWin.isVisible()) {
    writeRenderLog(`UIMENU down key=${key} host=${(ctx && ctx.id) || '-'} ignored: menuWin 不可见`);
    return;
  }
  try {
    const pt = screen.getCursorScreenPoint();
    const b = menuWin.getBounds();
    if (pt.x >= b.x && pt.x < b.x + b.width && pt.y >= b.y && pt.y < b.y + b.height) {
      writeRenderLog(`UIMENU down key=${key} host=${ctx.id} ignored: 光标落在菜单窗内 (${pt.x},${pt.y})`);
      return;
    }
  } catch { /* 取不到几何就照常转发 */ }
  writeRenderLog(`UIMENU down key=${key} host=${ctx.id} -> render:uimenu-down`);
  // 0.10 卡9：菜单闸内首击左键也发生在自家画面窗上 → 立即判一次（双保险）
  noteOwnWindowInput('uimenu-down');
  hostSend(ctx, 'render:uimenu-down', { key });
}

/** 把一路会话的 hud（含 core 确认的 locked）推给渲染层；锁定提示条只认这个状态。 */
/* 0.6-B2：core 打印的已识别手柄列表（PADS {...}）→ 渲染层设置页与串流菜单。
   手柄列表是本机硬件事实（全应用共享），推给所有宿主及其菜单窗。 */
let lastPads = { count: 0, items: [] };
function pushRenderPads(p) {
  if (p && typeof p === 'object' && Array.isArray(p.items)) {
    lastPads = { count: Number(p.count) || p.items.length, items: p.items };
  }
  forEachHost((ctx) => {
    hostSend(ctx, 'render:pads', lastPads);
    hostMenuSend(ctx, 'render:pads', lastPads);
  });
}
function pushRenderHud(sess) {
  if (!sess) return;
  hostSend(sess.ctx, 'render:hud', {
    key: sess.rawKey || wireKey(sess.key),
    mouse: !!(sess.hud && sess.hud.mouse),
    keyboard: !!(sess.hud && sess.hud.keyboard),
    locked: !!sess.lockState,
    // 0.6.4-A：hud 行尾追加字段（released/mode），给界面画「已释放 / 已恢复」HUD 提示（含档位）
    released: !!(sess.hud && sess.hud.released),
    mode: (sess.hud && sess.hud.mode) || '',
    // 0.6.4-B：画面内本机箭头隐藏态（core 去抖后的最终判定），给全屏浮层窗压住系统箭头
    hide: !!(sess.hud && sess.hud.hide)
  });
}

/** 关掉一路渲染子进程：先发 quit（管道 EOF 也会让它自己退），1.5 秒还不走就强杀。 */
let renderExit = Promise.resolve(); // resolves once the running smcore(s) have really exited
/* 0.11-C 卡4：原先这里还有一个全局 lastMountOpts（重连时兜底用的「上一次挂载参数」）。
   多设备并行下它是跨会话共用的：A 路重连时若没有自己的 key 记录，会拿 B 路的 host/opts 去挂。
   已删掉，重连参数一律按会话 key 从 sess.opts / lastOptsByKey 取（两张表本来就按 key 存）。 */

/* ---------- 0.11-F 卡7：同主机多会话互不牵连（/cancel 隔离） ----------
 * 主机 /cancel 是「整机取消应用」：主机侧 nvhttp cancel() 不读 uniqueid，直接
 * stream::session::request_global_cancel("Global app cancel") → 停掉该主机上所有串流会话
 * （主机日志 "Global app cancel accepted; stopping all streaming sessions"；证据见
 * docs/0.11-evidence/card7/README.md）。所以 /cancel 只允许在这台主机上本客户端已经没有任何
 * 会话（计数归零）时发；计数 >0 时只做本会话 teardown，绝不发 /cancel。
 * 会话收尾由 core 自己看 --no-cancel-on-exit（主进程拉起的每一路都带），/cancel 统一由主进程按
 * 计数发：smcore --release 子进程（stdout 逐行收进 render 日志留证）。
 * 计数口径：sessions 里按会话记录的 host（sess.opts.host）聚合——隐藏中的、拖出窗口的会话都在
 * sessions 里；再把「重连中」（reconnectJobs 里、旧会话已摘表新会话未挂上）和「挂载中」（doMount
 * 正在跑、还没 sessions.set）的同主机会话算进去。不按 key 前缀猜主机。 */

/** 会话记录的 host（sess.opts.host）；没有记录返回空串。 */
function sessionHostOf(s) {
  return String((s && s.opts && s.opts.host) || '').trim();
}

const mountingHostByKey = new Map();   // key -> { host }：doMount 进行中、还没 sessions.set 的挂载
const hostReleaseTimers = new Map();   // host -> timer：计数归零后合并 120ms 再发，批量关只发一次
const hostReleaseChains = new Map();   // host -> Promise：同一主机上的 --release 串行，不并发发两次

/** 这台主机上本客户端还有几路会话（excludeKey = 把这一路自己排除掉）。 */
function hostSessionCount(host, excludeKey) {
  const h = String(host || '').trim();
  if (!h) return 0;
  const seen = new Set();
  let n = 0;
  for (const [k, s] of sessions) {
    if (excludeKey && k === excludeKey) continue;
    if (sessionHostOf(s) === h) { n += 1; seen.add(k); }
  }
  for (const k of reconnectJobs.keys()) {
    if (excludeKey && k === excludeKey) continue;
    if (seen.has(k) || sessions.has(k)) continue;
    const o = lastOptsByKey.get(k);
    if (o && String(o.host || '').trim() === h) { n += 1; seen.add(k); }
  }
  for (const [k, m] of mountingHostByKey) {
    if (excludeKey && k === excludeKey) continue;
    if (seen.has(k) || sessions.has(k)) continue;
    if (m && m.host === h) { n += 1; seen.add(k); }
  }
  return n;
}

/** 真发一次 /cancel（smcore --release），同一主机串行；执行前再判一次计数（排队期间可能又挂上了新会话）。 */
function releaseHostNow(host, why = '', excludeKey = null) {
  const h = String(host || '').trim();
  if (!h) return Promise.resolve(false);
  const prev = hostReleaseChains.get(h) || Promise.resolve(false);
  const p = prev.catch(() => false).then(async () => {
    const n = hostSessionCount(h, excludeKey);
    if (n > 0) {
      writeRenderLog(`[CANCEL] skip host=${h} why=${why || '-'} count=${n} exclude=${excludeKey || '-'} -> 同主机还有 ${n} 路：只做本会话 teardown，不发整机取消`);
      appLog('INFO', `[SMLCancel] skip host=${h} why=${why || '-'} count=${n}`);
      return false;
    }
    const ok = await releaseHost(h, 10000, why || '-');
    writeRenderLog(`[CANCEL] sent host=${h} why=${why || '-'} count=0 result=${ok ? 'ok' : 'fail'}`);
    appLog('INFO', `[SMLCancel] sent host=${h} why=${why || '-'} result=${ok ? 'ok' : 'fail'}`);
    return ok;
  });
  hostReleaseChains.set(h, p);
  p.catch(() => {}).then(() => { if (hostReleaseChains.get(h) === p) hostReleaseChains.delete(h); });
  return p;
}

/** 某一路会话离开 sessions 之后调用：同主机计数归零 → 合并 120ms 发一次 /cancel；还有别的会话 → 只记一行不发。 */
function maybeReleaseHost(host, key, why) {
  const h = String(host || '').trim();
  if (!h) return;
  const n = hostSessionCount(h, key);
  if (n > 0) {
    writeRenderLog(`[CANCEL] skip host=${h} key=${key} why=${why} count=${n} -> 同主机还有 ${n} 路：只做本会话 teardown，不发整机取消`);
    appLog('INFO', `[SMLCancel] skip host=${h} key=${key} why=${why} count=${n}`);
    return;
  }
  if (hostReleaseTimers.has(h)) return;   // 同一拍里的多次触发合并成一次
  const t = setTimeout(() => {
    hostReleaseTimers.delete(h);
    releaseHostNow(h, why, null).catch(() => {});
  }, 120);
  t.unref?.();
  hostReleaseTimers.set(h, t);
  writeRenderLog(`[CANCEL] armed host=${h} key=${key} why=${why} count=0 delay=120ms`);
}

/** 显式等待版（重连 / 重挂 / 撞忙重试前用）：计数归零才立刻发一次 /cancel 并等它跑完；
 *  同主机还有别的会话 → 立刻返回 issued=false，只靠本会话 teardown + waitHostFree 应对 BUSY。 */
async function releaseHostIfIdle(host, key, why) {
  const h = String(host || '').trim();
  if (!h) return { issued: false, count: 0, ok: false };
  if (hostReleaseTimers.has(h)) { clearTimeout(hostReleaseTimers.get(h)); hostReleaseTimers.delete(h); }
  const n = hostSessionCount(h, key);
  if (n > 0) {
    writeRenderLog(`[CANCEL] skip host=${h} key=${key} why=${why} count=${n} -> 同主机还有 ${n} 路：只做本会话 teardown，不发整机取消`);
    appLog('INFO', `[SMLCancel] skip host=${h} key=${key} why=${why} count=${n}`);
    return { issued: false, count: n, ok: false };
  }
  const ok = await releaseHostNow(h, why, key);
  return { issued: true, count: 0, ok };
}

/** 退出收尾：把挂了定时器还没发的 /cancel 立刻发掉并等待完成（计数仍按实时 sessions 判）。 */
function flushHostReleases(why = 'quit') {
  const jobs = [];
  for (const [h, t] of [...hostReleaseTimers]) {
    clearTimeout(t);
    hostReleaseTimers.delete(h);
    jobs.push(releaseHostNow(h, why, null).catch(() => false));
  }
  for (const [, p] of [...hostReleaseChains]) {
    jobs.push(Promise.resolve(p).catch(() => false));
  }
  return Promise.all(jobs);
}

/** 让主机把上一次的会话放掉（smcore --release → 主机 /cancel），否则下一次挂载会撞 BUSY。
 *  0.11-F 卡7：只允许由计数归零的路径（releaseHostNow）调用；stdout 逐行收进 render 日志留证。 */
function releaseHost(host, timeoutMs = 10000, why = '-') {
  return new Promise((resolve) => {
    if (!host || !fs.existsSync(STREAM_EXE)) return resolve(false);
    let done = false;
    let timer = null;
    let buf = '';
    let tail = '';
    const finish = (ok) => {
      if (done) return;
      done = true;
      /* 0.12-4 卡4 尾巴1：结束（exit / error / 超时）就撤掉 10 秒定时器。以前不撤，进程正常退出后
         10 秒定时器还会再跑一次，写第二条 release(...) timeout=10000ms —— 同一次 release 出现两行。
         现在退出走 exit 分支、超时走 timeout 分支，两者互斥，同一次释放只落一行。 */
      if (timer) { clearTimeout(timer); timer = null; }
      resolve(ok);
    };
    const take = (d) => {
      buf += d.toString('utf8');
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).replace(/\r$/, '');
        buf = buf.slice(nl + 1);
        // /cancel 原文与释放结果逐行落 render 日志（验收 4 要日志行原文）
        if (/\/cancel|释放|结果|主机已/.test(line)) writeRenderLog(`release(${host}) why=${why} | ${line}`);
        tail = (tail + '\n' + line).slice(-600);
      }
      if (buf.length > 4096) buf = buf.slice(-1024);
    };
    let p;
    try {
      p = spawn(STREAM_EXE, ['--host', host, '--release'], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    } catch {
      return resolve(false);
    }
    try { p.stdout.on('data', take); p.stderr.on('data', take); } catch { /* ignore */ }
    p.on('error', () => finish(false));
    p.on('exit', (code) => {
      if (buf.trim()) writeRenderLog(`release(${host}) why=${why} | ${buf.trim()}`);
      writeRenderLog(`release(${host}) why=${why} exit=${code} tail=${tail.replace(/\s+/g, ' ').trim().slice(-300)}`);
      finish(code === 0);
    });
    timer = setTimeout(() => {
      if (done) return;
      try {
        p.kill();
      } catch {
        /* 已经退了 */
      }
      writeRenderLog(`release(${host}) why=${why} timeout=${timeoutMs}ms`);
      finish(false);
    }, timeoutMs);
  });
}

/* ---------- 0.3-06l-BUSY：重连窗口内先等主机回落，再 mount ----------
 * 背景：SIGTERM 掉自家 core 之后，主机那头的 RTSP 会话还没散，Sunshine 仍报「主机上还有应用没结束」，
 * 紧接着的 /launch 拿到 busy 就以 code 3 退出，只能重启主机服务才清。
 * releaseHost（smcore --release → 主机 /cancel）本身已经有，缺的是「时机」——放完立刻 mount，
 * 主机还没回落就撞 BUSY。这里只在「本客户端自己刚弄掉 core」的 30 s 窗口内补一步「等主机 FREE」，
 * 首次连接、用户主动停止/关标签/切标签/换档都不进这个窗口（不能把用户真在用的应用杀掉）。
 * 红线：/serverinfo 免鉴权，这里只用它的 state 决定「等不等」，绝不参与配对/信任判定（0.2-27）。
 */
const HOST_SETTLE_WINDOW_MS = 30000;  // 「自己刚弄掉 core」之后多久内算重连窗口
const HOST_FREE_WAIT_MS = 5000;       // 每次最多等多久
const HOST_FREE_POLL_MS = 300;        // 轮询间隔
/* 0.11-C 卡4：原来是一个全局时刻——A 路杀掉 core，B 路重连也会被拖进「等主机 FREE」的窗口。
   改成按会话 key 各记各的（key 已带宿主前缀）。 */
const selfCoreDownAtByKey = new Map();  // key -> 最近一次「我们自己弄掉这一路 core」的时刻

function markSelfCoreDown(why, key) {
  const k = String(key || 'default');
  selfCoreDownAtByKey.set(k, Date.now());
  writeRenderLog(`self-core-down(${why}) key=${k} window=${HOST_SETTLE_WINDOW_MS}ms`);
}

/** 读一次明文 /serverinfo 的 <state>（拿不到就返回空串）。只做「等不等」的判断依据。 */
function plainServerState(host, timeoutMs = 2000) {
  return new Promise((resolve) => {
    if (!host) return resolve('');
    let settled = false;
    const done = (v) => { if (!settled) { settled = true; resolve(v); } };
    let req;
    try {
      req = http.request({
        host, port: PLAIN_PROBE_PORT, path: '/serverinfo', method: 'GET',
        timeout: timeoutMs, agent: false
      }, (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (d) => { if (body.length < 4096) body += d; });
        res.on('end', () => {
          const m = /<state>([^<]*)<\/state>/.exec(body);
          done(m ? m[1] : '');
        });
        res.on('error', () => done(''));
      });
    } catch {
      return done('');
    }
    req.on('timeout', () => {
      const err = new Error('plain state timeout');
      err.code = 'ETIMEDOUT';
      req.destroy(err);
    });
    req.on('error', () => done(''));
    req.end();
  });
}

/** 轮询到主机 FREE。
 *  state 空（拿不到）不再当「空闲」直接放行：主机刚被掐掉 core 时 47989 会短暂不应答，
 *  这时立刻 /launch 正好撞上「还有应用没结束」。所以空状态也继续轮询到预算用完；
 *  只有「连续 3 次都是秒失败」才认定主机真的不在（离线时 mount 自己会给出原因，不等）。 */
async function waitHostFree(host, budgetMs = HOST_FREE_WAIT_MS) {
  const t0 = Date.now();
  let last = '';
  let fastFail = 0;
  for (;;) {
    const p0 = Date.now();
    last = await plainServerState(host);
    const dt = Date.now() - p0;
    if (/FREE/i.test(last)) return { state: last, free: true, offline: false, waitedMs: Date.now() - t0 };
    if (!last) {
      fastFail = dt < 1000 ? fastFail + 1 : 0;
      if (fastFail >= 3) return { state: 'unknown', free: false, offline: true, waitedMs: Date.now() - t0 };
    } else {
      fastFail = 0;
    }
    if (Date.now() - t0 >= budgetMs) {
      return { state: last || 'unknown', free: false, offline: false, waitedMs: Date.now() - t0 };
    }
    await new Promise((r) => setTimeout(r, HOST_FREE_POLL_MS));
  }
}

/* ---------- 0.13-1：菜单停发（menugate）硬恢复状态机 ----------
   主进程是输入闸的唯一权威：每次 menugate 1 必定挂一个 MENU_GATE_MAX_MS 定时器，到点无条件恢复；
   渲染层发来的 destroy/tab-switch/page-leave 与菜单窗销毁事件立即恢复；恢复动作幂等，
   重复触发不报错、不重复写 stdin。日志固定带 reason 与 maxMs 供验收取证。 */
const MENU_GATE_MAX_MS = 2000;
const MENU_GATE_REASONS = new Set(['destroy', 'tab-switch', 'page-leave', 'timeout']);
function normalizeMenuGateReason(r) {
  const s = String(r || '');
  return MENU_GATE_REASONS.has(s) ? s : 'destroy';
}
function menuGateRelease(sess, reason) {
  if (!sess || !sess.menuGateOn) return false;
  sess.menuGateOn = false;
  if (sess.menuGateTimer) { clearTimeout(sess.menuGateTimer); sess.menuGateTimer = null; }
  const why = normalizeMenuGateReason(reason);
  try {
    if (sess.proc && sess.proc.stdin && sess.proc.stdin.writable) sess.proc.stdin.write('menugate 0\n');
  } catch { /* 管道已关，忽略 */ }
  writeRenderLog(`MENUGATE key=${sess.key} host=${sess.ctx ? sess.ctx.id : '-'} on=0 reason=${why} maxMs=${MENU_GATE_MAX_MS}`);
  return true;
}
function menuGateReleaseForCtx(ctx, reason) {
  for (const sess of [...sessions.values()]) {
    if (sess.ctx === ctx) menuGateRelease(sess, reason);
  }
}
function menuGateHold(sess) {
  if (!sess || !sess.proc || !sess.proc.stdin || !sess.proc.stdin.writable) return false;
  if (sess.menuGateOn) return true; // 幂等：已在停发中不重复下发、不延长上限
  sess.menuGateOn = true;
  try {
    sess.proc.stdin.write('menugate 1\n');
  } catch {
    sess.menuGateOn = false;
    return false;
  }
  if (sess.menuGateTimer) clearTimeout(sess.menuGateTimer);
  sess.menuGateTimer = setTimeout(() => {
    sess.menuGateTimer = null;
    menuGateRelease(sess, 'timeout');
  }, MENU_GATE_MAX_MS);
  sess.menuGateTimer.unref?.();
  writeRenderLog(`MENUGATE key=${sess.key} host=${sess.ctx ? sess.ctx.id : '-'} on=1 maxMs=${MENU_GATE_MAX_MS}`);
  return true;
}

function stopSession(key, reason, graceMs = 6000) {
  const s = sessions.get(key);
  if (!s) return Promise.resolve();
  // 0.13-1：会话收尾若菜单闸还挂着，先按 page-leave 记一次恢复并清掉超时定时器
  if (s.menuGateOn) menuGateRelease(s, 'page-leave');
  else if (s.menuGateTimer) { clearTimeout(s.menuGateTimer); s.menuGateTimer = null; }
  // 0.2-04：主动停会话先打标记再摘表。exit 处理器看到 sessions 里已没有自己会直接返回，
  // 不会误触发自动重连；日志里的 stopReason 是验收「关标签不重连」的硬证据。
  s.stopReason = stopReasonFor(reason);
  // 0.3-06l-BUSY：只有重连这条路算「本客户端自己弄掉 core」，用户关标签/切标签/换档一律不记
  if (reason === 'reconnect') markSelfCoreDown(`stop:${reason}`, key);
  /* 0.3-04 第一段查出：主动停流（关标签 / 断开 / 切标签 / 关窗）以前不落历史。
     这一路先在这里摘表，proc 的 exit 处理器看到 sessions 里没有自己就直接 return，
     于是 recordBwHistory 只在「自己断掉」的路径上被执行——正常用完关掉的那一场永远不写历史，
     下一场必定 no_history_default_10M，日志上跟「确实没历史」一模一样。
     所以摘表之前补一次落历史；exit 那条路仍然只对自己的会话生效，不会重复记。 */
  recordBwHistory(s);
  sessions.delete(key);
  audioChannelLeave(s);   // 0.11-E 卡6：从设备级音频通道摘掉（该设备最后一个会话才 close）
  // 0.11-F 卡7：这一路摘表后再看同主机计数——还有别的会话就只 teardown，计数归零才（合并 120ms）发一次 /cancel
  maybeReleaseHost(sessionHostOf(s), key, `stop:${reason}`);
  // 0.10 卡9：没有活动会话（没有 core 上报 FG 行）时退回 Electron 焦点判据
  if (sessions.size === 0) resetTopmostFgFact();
  if (s.statusTimer) clearInterval(s.statusTimer);
  // 0.2-23：会话一停，AV1 判死计时器立刻作废，别在停了之后再触发第二次
  if (s.av1Timer) { clearTimeout(s.av1Timer); s.av1Timer = null; }
  const p = s.proc;
  try {
    if (p.stdin && p.stdin.writable) {
      // 0.2-03：关标签 / 断流 / 切标签 / 关窗都走这里，quit 前补一次 unlock，
      // 别让 core 侧锁定态残留（core 有失焦/退出兜底，但不依赖它）。
      try { p.stdin.write('unlock\n'); } catch { /* 管道已断 */ }
      p.stdin.end('quit\n');
    }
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
  writeRenderLog(`stop(${key}) (${reason}) stopReason=${s.stopReason} pid=${p.pid}`);
  appLog('INFO', `render:stop key=${key} reason=${reason} stopReason=${s.stopReason} pid=${p.pid}`);
  return new Promise((resolve) => {
    p.once('exit', () => {
      clearTimeout(killer);
      resolve();
    });
  // 0.7-C C1：虚拟屏释放/主机显示还原交给主机官方 session 收尾（/cancel 或断线自动 restore），客户端不再调旧 /sml/vdd/restore。
  });
}

function stopAllSessions(reason, graceMs = 6000, ctx = null) {
  for (const key of [...reconnectJobs.keys()]) {
    if (ctx && ctxOfKey(key) !== ctx) continue;
    cancelAutoReconnect(key);
  }
  const keys = [...sessions.keys()].filter((k) => {
    if (!ctx) return true;
    const s = sessions.get(k);
    return !!s && s.ctx === ctx;
  });
  if (!keys.length) return renderExit;
  // 0.11-F 卡7：退出收尾等最后一路核退出后，把按计数挂起的 /cancel 发完再结束（最多 QUIT_GRACE_MS 兜底）。
  renderExit = Promise.all(keys.map((k) => stopSession(k, reason, graceMs)))
    .then(() => flushHostReleases(`quit:${reason || 'quit'}`))
    .then(() => undefined);
  return renderExit;
}

/* ---------- 0.2-04：自动重连状态机 ---------- */
let mountSessionImpl = null; // registerIpc 内把 doMount 赋进来，reconnectSession 复用同一条挂载路径

/* 0.3-06l 收尾：终态文案只此一份。用户的处境只有一种——连不上主机——
   所以界面只说一句「主机已离线，请稍后重试」。graceful 耗尽 / exit code 3 / 其他连不上
   全走这一句；分档信息只进日志（detail=），不进界面。 */
const TERMINAL_OFFLINE_TEXT = '主机已离线，请稍后重试';

/** errMsg / reason 收成一枚短诊断码，只写日志用，不进界面。 */
function reconnectFailDetail(errMsg, reason) {
  if (reason === 'graceful-unverified') return 'graceful-unverified';
  const m = String(errMsg || '');
  const init = m.match(/init_timeout:(no_session|no_data|no_decode|timeout_15s)/);
  if (init) return init[1];
  if (/ECONNREFUSED|ENOTFOUND|ETIMEDOUT|timeout|超时|连不上|没有主机|没有上一次/i.test(m)) return 'net';
  return 'other';
}

function humanReconnectFailMessage(errMsg, reason) {
  appLog('WARN', `自动重连终态 detail=${reconnectFailDetail(errMsg, reason)} reason=${reason} err=${String(errMsg || '').slice(0, 120)}`);
  return TERMINAL_OFFLINE_TEXT;
}

/** 终态失败：不重试，收掉挂着的旧进程，给界面一句人话原因。 */
async function terminalReconnectFailure(key, reason, message) {
  const sess = sessions.get(key);
  if (sess) await stopSession(key, 'reconnect-failed');
  appLog('WARN', `自动重连终态 key=${key} reason=${reason} message=${message}`);
  writeRenderLog(`auto-reconnect(${key}) 终态 reason=${reason} message=${message}`);
  sendReconnectEvent(key, 'failed', { attempt: 0, reason, message });
}

/* ---------- 0.3-06l V6b-5：明文 47989 /serverinfo 探活 ----------
 * 只回答一个问题：这一秒主机到底还在不在。
 * 红线：它只用于「优雅终止后要不要把主机判成离线」的归因，绝不参与配对/信任判定
 * （0.2-27 锁死：配对只走 /sml/pair，探活只走 /sml/peercheck）。返回 boolean，到没到。
 * 预算 2 s —— sc stop 之后 47989 会先关监听，这一点时间刚好够区分「主机重启中」和「主机没了」。
 */
const PLAIN_PROBE_PORT = 47989;
const PLAIN_PROBE_TIMEOUT_MS = 2000;

function plainServerInfo(host) {
  return new Promise((resolve) => {
    if (!host) return resolve(false);
    let settled = false;
    const done = (v) => { if (!settled) { settled = true; resolve(v); } };
    let req;
    try {
      req = http.request({
        host, port: PLAIN_PROBE_PORT, path: '/serverinfo', method: 'GET',
        timeout: PLAIN_PROBE_TIMEOUT_MS,
        // 同 peerHttps：一次一连接，别复用被服务端关掉的 socket
        agent: false
      }, (res) => {
        res.on('data', () => { /* 体不重要，拿到响应就算到了 */ });
        res.on('end', () => done(res.statusCode >= 200 && res.statusCode < 300));
        res.on('error', () => done(false));
      });
    } catch {
      return done(false);
    }
    req.on('timeout', () => {
      const err = new Error('plain probe timeout');
      err.code = 'ETIMEDOUT';
      req.destroy(err);
    });
    req.on('error', () => done(false));
    req.end();
  });
}

/* 0.3-06l V6b-5：主机发来的「优雅终止」（Sunshine 0x80030023，库折成 ML_ERROR_GRACEFUL_TERMINATION=0）。
 * 以前见 0 就直接判「主机上的应用已关闭」，可 sc stop 走的也是这条路 —— 断链被当成应用关闭，
 * 界面永久停在终态，自动重连一次都不跑。
 * 现在的口径：
 *   - 先花 2 s 看一眼 47989（只用来分档，不参与任何判定）
 *   - 不管探没探到，一律进既有自动重连；走的是「断链重连」那条文案与 5 次退避
 *   - 「主机已离线，请稍后重试」只在重连 5 次耗尽后出现（见 humanReconnectFailMessage）
 *   - 真·主机上没有可启动的应用仍然是 host_no_app 那条终态，不在这里新造分支
 */
async function onGracefulTermination(key) {
  const sess = sessions.get(key);
  if (!sess || sess.stopReason) return;
  if (reconnectJobs.has(key)) return;
  if (sess.gracefulPending) return;   // 状态轮询和 exit 处理器会同时到，只放一个进去
  sess.gracefulPending = true;
  const o = sess.opts || lastOptsByKey.get(key) || {};
  const host = String(o.host || process.env.SML_STREAM_HOST || '');
  const reached = await plainServerInfo(host);
  writeRenderLog(`graceful(${key}) probe=${reached ? 'http_200' : 'timeout'} host=${host}`);
  appLog('WARN', `[SMLGraceful] probe=${reached ? 'http_200' : 'timeout'} reason=${reached ? 'graceful' : 'graceful-unverified'} key=${key} host=${host || '-'}`);
  // 探活这 2 s 里用户可能已经断开，或者另一条路径已经起了重连任务：都不再重复触发
  if (sessions.get(key) !== sess) return;
  if (sess.stopReason || reconnectJobs.has(key)) return;
  startAutoReconnect(key, reached ? 'graceful' : 'graceful-unverified');
}

/** 状态轮询信号（进程可能还挂着：心跳终止 / 主机优雅终止都不退出 core）。 */
function handleSessionSignals(key, sess, status) {
  if (reconnectJobs.has(key)) return;          // 已有自动流程在跑，不重复触发
  if (!sess || sess.stopReason) return;        // 主进程主动停的，不重连
  if (status.hostClosed) {
    // 0.3-06l V6b-5：code 0（优雅终止）不再直判「应用关闭」，先探一次 47989 再一律走重连。
    // 只有主机真没有可启动的应用（host_no_app）才停手。
    onGracefulTermination(key);
    return;
  }
  if (status.termCode !== undefined && status.termCode !== 0) {
    startAutoReconnect(key, 'peer-lost');
    return;
  }
  if (status.connected === false && status.stallSec) {
    startAutoReconnect(key, 'heartbeat');
  }
}

/** proc 意外退出（exit 处理器里 sessions 仍持有该 sess）。
 *  返回 true = 已被重连流程接管，调用方不要再推通用 exited 状态。 */
function handleUnexpectedExit(key, sess, code, logTail) {
  if (sess.userStopEvt) return false; // 0.6.3-A3：用户按停流键，绝不自动重连
  if (reconnectJobs.has(key)) {
    // 自动尝试中的进程退出：交给 job 的 readiness 竞速判失败，不另起 job。
    if (sess.readyReject) { try { sess.readyReject(new Error(`exit code ${code}`)); } catch { /* ignore */ } }
    return true;
  }
  if (sess.stopReason) return false; // 主动停的（兜底，正常 exit 处理器已提前 return）
  // 0.3-06y：显式单一编码但主机不支持（core 编码预检退到底，退出码 24）。
  // 这是终态：不许自动重连（重连只会用同一个编码再失败一次），也不许在这里换编码。
  if (code === 24) {
    const fam = readCodecPrecheckRequested(sess.logPath);
    appLog('WARN', `编码不被主机支持 key=${key} codec=${fam || '(未标)'} code=24`);
    terminalReconnectFailure(key, 'codec_unsupported', codecFailText(fam));
    return true;
  }
  const tail = String(logTail || '');
  // 主机优雅终止（应用被关）：code 0 + 「连接断开 (code 0)」标记。
  // 0.3-06l V6b-5：不再直判「主机上的应用已关闭」—— sc stop 也是这条路。
  // 交给 onGracefulTermination 先探 47989，再一律走自动重连（终态只在 5 次耗尽后出现）。
  if (code === 0 && /连接断开 \(code 0\)/.test(tail)) {
    onGracefulTermination(key);
    return true;
  }
  // 主机上没有可启动的应用：/launch 没给 RTSP 会话且不是「还有应用没结束」的时序竞争。
  if (/没有给出 RTSP 会话/.test(tail) && !/already running|还有应用没结束/.test(tail)
      && /应用|appid|not found|找不到|没有/i.test(tail)) {
    terminalReconnectFailure(key, 'host_no_app', '主机上没有可启动的应用');
    return true;
  }
  // 证书 / PIN 被拒：明确的鉴权失败标记才判不可重连，其余非零退出按网络/服务重启处理。
  if (code !== 0 && /TLS|certificate|证书|401|403|Unauthorized|Forbidden/i.test(tail)) {
    terminalReconnectFailure(key, 'cert_rejected', '证书或 PIN 被拒绝，无法连接');
    return true;
  }
  // 其余确认进程退出的情况：网络断 / 被控端服务重启 / 会话被踢 / 初始化超时 → 可重连。
  startAutoReconnect(key, 'peer-lost');
  return true;
}

/** 自动重连调度：2s → 5s → 10s，最多 3 次；setTimeout + cancelled 标记。 */
function startAutoReconnect(key, reason) {
  if (reconnectJobs.has(key)) return;
  if (reconnectClosedKeys.has(key)) {
    // 0.11-F 卡7：这一路标签已经关了/用户取消过重连，不允许再自动起任务
    writeRenderLog(`auto-reconnect(${key}) 跳过 reason=${reason}：该路已关闭（reconnectClosedKeys）`);
    return;
  }
  const job = {
    key, cancelled: false, timer: null, attempt: 0, reason,
    inFlight: false, readyTimer: null, cancelWait: null
  };
  reconnectJobs.set(key, job);
  writeRenderLog(`auto-reconnect(${key}) 启动 reason=${reason}`);
  appLog('WARN', `自动重连启动 key=${key} reason=${reason}`);
  sendReconnectEvent(key, 'start', { reason, max: RECONNECT_MAX_ATTEMPTS });

  const runAttempt = async () => {
    if (job.cancelled) return;
    job.attempt += 1;
    job.inFlight = true;
    sendReconnectEvent(key, 'trying', { attempt: job.attempt, max: RECONNECT_MAX_ATTEMPTS });
    let ok = false;
    let errMsg = '';
    let attemptSess = null;
    try {
      const res = await reconnectSession(key, { manual: false });
      attemptSess = sessions.get(key);
      if (res && res.ok) {
        const sess = attemptSess;
        if (sess && sess.readyPromise) {
          /* 0.3-24：失败时要留下 core 那句原因（init_timeout:no_data / no_decode），
             否则终态只剩「等待画面超时」，界面又退回「主机没响应」这种不对的归因。 */
          let rejectMsg = '';
          const ready = await new Promise((resolve) => {
            let settled = false;
            const done = (v) => { if (!settled) { settled = true; resolve(v); } };
            sess.readyPromise.then(() => done(true)).catch((e) => {
              rejectMsg = String((e && e.message) || e || '');
              done(false);
            });
            job.readyTimer = setTimeout(() => done(false), RECONNECT_READY_TIMEOUT_MS);
            job.cancelWait = () => done(false);
          });
          ok = !!ready;
          if (!ok) errMsg = rejectMsg || '等待画面超时';
        } else {
          ok = true; // 没有就绪钩子（理论上不会），按挂载成功处理
        }
      } else {
        errMsg = (res && res.error) || '重连失败';
      }
    } catch (e) {
      errMsg = String((e && e.message) || e);
    }
    job.inFlight = false;
    if (job.readyTimer) { clearTimeout(job.readyTimer); job.readyTimer = null; }
    job.cancelWait = null;
    if (job.cancelled) {
      // 取消时这次尝试的进程还在：只收自己这一路（若手动重连已替换成新 sess，绝不误杀）。
      if (attemptSess && sessions.get(key) === attemptSess) {
        await stopSession(key, 'reconnect-cancel');
      }
      return; // 手动取消 / 取消按钮：不再调度
    }
    if (ok) {
      reconnectJobs.delete(key);
      writeRenderLog(`auto-reconnect(${key}) 成功 attempt=${job.attempt}`);
      appLog('INFO', `自动重连成功 key=${key} attempt=${job.attempt}`);
      /* 0.3-06l 收尾：成功即不是「死」的一路 —— 渲染层收到 success 会清 VIDEO.dead，
         这里留一行日志，便于核对该次清理确实发生。 */
      appLog('INFO', `[SMLDead] cleared key=${key} attempt=${job.attempt}`);
      sendReconnectEvent(key, 'success', { attempt: job.attempt });
      return;
    }
    // 失败尝试：把残留 smcore 收干净，避免两个进程连同一台主机。
    const s = sessions.get(key);
    if (s) await stopSession(key, 'reconnect-failed');
    if (job.attempt >= RECONNECT_MAX_ATTEMPTS) {
      reconnectJobs.delete(key);
      const message = humanReconnectFailMessage(errMsg, job.reason);
      writeRenderLog(`auto-reconnect(${key}) ${RECONNECT_MAX_ATTEMPTS} 次失败停手 lastErr=${errMsg}`);
      appLog('ERROR', `自动重连 ${RECONNECT_MAX_ATTEMPTS} 次失败 key=${key} lastErr=${errMsg}`);
      sendReconnectEvent(key, 'failed', { attempt: job.attempt, reason: 'peer-lost', message });
      return;
    }
    const delay = RECONNECT_DELAYS_MS[job.attempt] || 10000;
    sendReconnectEvent(key, 'waiting', { attempt: job.attempt, nextDelay: delay });
    job.timer = setTimeout(runAttempt, delay);
  };
  job.timer = setTimeout(runAttempt, RECONNECT_DELAYS_MS[0]);
}

/** 重连统一入口：render:reconnect IPC 与自动流程共用，不复制两份。
 *  manual=true（用户点「重新连接」）时先取消正在跑的自动计时器。 */
async function reconnectSession(key, payload = {}, opts = {}) {
  const manual = !!opts.manual;
  if (manual) cancelAutoReconnect(key);
  const sess = sessions.get(key);
  /* 0.11-C 卡4：重连参数只认这一路自己的会话 / 这一路 key 的记录，不再回落到全局 lastMountOpts。 */
  const base = (sess && sess.opts) || lastOptsByKey.get(key) || null;
  if (!base) return { ok: false, error: '没有上一次的挂载参数' };
  // 0.3-15 S0.2：bwReuse 只用于把「重连沿用上一场已选码率」与「用户手动选档」在日志上分开，
  // 不参与任何判定：挂载参数、码率原值、透传逻辑一处都没动。
  const mountOpts = { ...base, bwReuse: true };
  if (payload && payload.slot) mountOpts.slot = payload.slot;
  const host = mountOpts.host || process.env.SML_STREAM_HOST || '';
  // 重连前确认旧 smcore 真的退出（stopSession 等 exit），否则会有两个进程连同一台主机。
  if (sess) await stopSession(key, 'reconnect');
  // 0.11-F 卡7：只有这台主机上本客户端计数归零才发 /cancel（smcore --release）；
  // 同主机还有别的会话（隐藏/重连中/拖出窗口）时绝不 /cancel，只做本会话 teardown。
  const rel = await releaseHostIfIdle(host, key, 'reconnect');
  const freed = rel.issued ? rel.ok : false;
  const otherN = rel.issued ? 0 : rel.count;
  /* 0.3-06l-BUSY：release 已经放过了，这里补的是「时机」——
     release 返回 ok 不等于主机那头的应用状态已经回落，立刻 /launch 会拿到「还有应用没结束」。
     只在「自己刚弄掉 core」的 30 s 窗口内多等一步主机 FREE；/cancel 再忙也只补放一次，不循环。 */
  let settle = '-';
  let cancelRetry = 0;
  const selfCoreDownAt = Number(selfCoreDownAtByKey.get(String(key))) || 0;
  if (selfCoreDownAt && Date.now() - selfCoreDownAt <= HOST_SETTLE_WINDOW_MS) {
    /* 第一次等待：release 成功也照样等，因为 release 返回 ok 只是「命令跑完了」，
       主机那头把应用状态落回去还要时间；release 失败（freed=false）就更要等。 */
    const w1 = await waitHostFree(host, HOST_FREE_WAIT_MS);
    settle = w1.state;
    if (!w1.free && !w1.offline && otherN > 0) {
      /* 0.11-F 卡7：同主机还有别的会话——主机 BUSY 是那一路在串流，不是本路没收干净。
         不许为了自己重连再去 /cancel；也不白等第二轮，直接进 mount（多路 /launch 挂到已在跑的应用上）。 */
      settle = `${w1.state}(other-sessions=${otherN},no-cancel)`;
    } else if (!w1.free && !w1.offline) {
      // 计数归零时补放一次 /cancel，不循环
      cancelRetry = 1;
      const again = await releaseHostNow(host, 'reconnect-retry', key);
      const w2 = await waitHostFree(host, HOST_FREE_WAIT_MS);
      settle = `${w2.state}${again ? '' : ' release-failed'}`;
    } else if (!w1.free && w1.offline) {
      settle = 'unknown(host-unreachable)';
    }
    appLog('INFO', `[SMLBusy] settle key=${key} state=${settle} cancelRetry=${cancelRetry} freed=${freed} waited_ms=${w1.waitedMs}`);
  }
  writeRenderLog(`reconnect(${key}) manual=${manual} release(${host})=${freed} cancel=${rel.issued ? 'sent' : ('skipped(other=' + rel.count + ')')} settle=${settle} slot=${JSON.stringify(mountOpts.slot)}`);
  if (!sess && !lastOptsByKey.has(key)) {
    return { ok: false, error: '没有上一次的挂载参数' };
  }
  if (!mountSessionImpl) return { ok: false, error: '挂载器未就绪' };
  return mountSessionImpl(mountOpts);
}

/* ---------- 0.2-14：界面缩放 = 整体放大窗口 ----------
 * 以前渲染层用 CSS zoom：容器还是 1200×800，元素被放大，175% 时 1200px 里塞 2100px 的内容，必然挤压竖排。
 * 现在页面只报百分比，主进程按下面两步做：
 *   1. webContents.setZoomFactor(v/100)  —— 一个 CSS 像素变成 v% 个物理像素
 *   2. setContentSize(1200×800 同比放大) —— 客户区一起变大，CSS 视口仍是 1200×800
 * 两步一起做，布局宽度不变、字号图标等比变大，等于整扇窗口放大。
 * 尺寸两个维度各自钳到窗口所在屏的工作区：宽超钳宽、高超钳高，不按比例硬缩。
 * 只在启动、松手改档、窗口跨屏时各调一次，不轮询、不加定时器。 */
const UI_BASE_W = 1200;          // 100% 时的客户区宽度（DIP）
const UI_BASE_H = 800;           // 100% 时的客户区高度（DIP）
const UI_SCALE_MIN = 100;
const UI_SCALE_MAX = 175;

function clampUiScale(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return UI_SCALE_MIN;
  return Math.max(UI_SCALE_MIN, Math.min(UI_SCALE_MAX, n));
}

/** 100% 的 1200×800 同比放大 → 再分别钳到该屏工作区
 *  0.2-15：把「钳过没有」一并带出去——界面拿它判断这一档本屏放不放得下。
 *  idealW/H 是未钳的理论尺寸，clampedW/H 为 true 表示这一维被工作区压过。 */
function uiSizeFor(scale, display) {
  const idealW = Math.round((UI_BASE_W * scale) / 100);
  const idealH = Math.round((UI_BASE_H * scale) / 100);
  let width = idealW;
  let height = idealH;
  const wa = display && display.workArea;
  if (wa) {
    width = Math.min(width, wa.width);
    height = Math.min(height, wa.height);
  }
  return {
    width,
    height,
    idealW,
    idealH,
    clampedW: width < idealW,
    clampedH: height < idealH
  };
}

/* 0.2-15：滑块上那四档。
   判据用「宽度是否被钳」：宽度装不下会让整页横向溢出——串流画面右侧被裁、「全屏」要横滚，这是真的坏；
   高度被钳只是内容变高、纵向滚动，排版不塌，所以不算放不下（1080p 下 150% 高度也会被钳到 1040，
   若按「任一维被钳」判，150 也会灰掉，和验收第 10 条冲突）。
   175% 要 1200×1.75=2100 逻辑宽，1080p 屏只有 1920，装不下是物理限制，不是 bug。 */
const UI_SCALE_TIERS = [100, 125, 150, 175];

function uiScaleAvail(display) {
  const out = {};
  for (const t of UI_SCALE_TIERS) {
    const s = uiSizeFor(t, display);
    out[t] = !s.clampedW;
  }
  return out;
}

/** 该屏最大可用档（极端小屏上一档都装不下时退回最小档，保证界面还能用） */
function maxAvailScale(avail) {
  let best = UI_SCALE_MIN;
  for (const t of UI_SCALE_TIERS) {
    if (avail && avail[t]) best = Math.max(best, t);
  }
  return best;
}

/** 设客户区尺寸；跨屏时会先做一次 DPI 过渡、把第一次的结果吞掉，再补一次（只补一次，不循环） */
function applyContentSize(win, target) {
  const set = () => {
    win.setContentSize(target.width, target.height, false);
    return win.getContentSize();
  };
  let got = win.getContentSize();
  if (got[0] === target.width && got[1] === target.height) return got;
  got = set();
  if (got[0] !== target.width || got[1] !== target.height) got = set();
  return got;
}

/** 把窗口整体挪进该屏工作区（只挪不改大小；按客户区算，无边框窗口的阴影不算在内） */
function fitIntoWorkArea(win, display) {
  const wa = display && display.workArea;
  if (!wa) return;
  const move = () => {
    const b = win.getBounds();
    const cb = win.getContentBounds();
    const dx = cb.x - b.x;   // 无边框窗口外框与客户区的偏移（阴影）
    const dy = cb.y - b.y;
    const cx = Math.max(wa.x, Math.min(cb.x, wa.x + wa.width - cb.width));
    const cy = Math.max(wa.y, Math.min(cb.y, wa.y + wa.height - cb.height));
    if (cx === cb.x && cy === cb.y) return true;
    win.setPosition(cx - dx, cy - dy, false);
    return false;
  };
  // 跨屏的 DPI 过渡会把位置再改回去一次，所以最多校正两遍；已在框内就直接返回
  if (move()) return;
  move();
}

/** 唯一入口：启动 / 松手改档 / 跨屏 都走这里；按宿主窗口各自计算（0.11 卡2） */
function applyUiScale(value, reason = '', ctx = mainCtx) {
  const scale = clampUiScale(value);
  const c = hostAlive(ctx) ? ctx : (hostAlive(mainCtx) ? mainCtx : null);
  if (!c) return { ok: false, scale };
  const win = c.win;
  c.uiScale = scale;

  const display = screen.getDisplayMatching(win.getBounds());
  c.uiScaleDisplayId = display ? display.id : null;

  // 1) 先改缩放比：CSS 视口 = 客户区 / 缩放比，所以下面按比例放大客户区后视口仍是 1200×800
  if (win.webContents && !win.webContents.isDestroyed()) {
    win.webContents.setZoomFactor(scale / 100);
  }

  // 0.2-18：最小窗口尺寸按缩放档位换算（DIP）：100%=960×600、125%=1200×750、150%=1440×900、175%=1680×1050。
  // 各档下 CSS 视口的最小尺寸都是 960×600（DIP 最小尺寸 / zoomFactor），布局按 960×600 兜底。
  if (typeof win.setMinimumSize === 'function') {
    win.setMinimumSize(Math.round((960 * scale) / 100), Math.round((600 * scale) / 100));
  }

  // 2) 再改客户区：最大化/全屏时尺寸由系统接管，硬改会把窗口弹回窗口模式
  const target = uiSizeFor(scale, display);
  if (!win.isMaximized() && !win.isFullScreen()) {
    applyContentSize(win, target);
    fitIntoWorkArea(win, display);
  }

  const got = win.getContentSize();
  appLog('INFO', `ui-scale ${scale}% host=${c.id} reason=${reason || '-'} display=${c.uiScaleDisplayId} content=${got[0]}x${got[1]} zoom=${scale / 100}`);
  return { ok: true, scale, width: target.width, height: target.height, content: got, displayId: c.uiScaleDisplayId, avail: uiScaleAvail(display) };
}

/** 启动时从配置里读一次档位（老配置存着 200 也按 175） */
function bootUiScale() {
  try {
    const cfg = configStore ? configStore.get() : null;
    return clampUiScale(cfg && cfg.opts ? cfg.opts.scale : UI_SCALE_MIN);
  } catch {
    return UI_SCALE_MIN;
  }
}

/* 0.11 卡2：懒创建置顶菜单窗（每宿主一份）。复用同一个 index.html?menu=1，
   菜单窗渲染层只负责把本宿主窗口发来的面板 HTML 显示出来并回传交互。 */
function ensureMenuWindow(ctx) {
  if (!hostAlive(ctx)) return null;
  const cur = ctx.menuWin;
  if (cur && !cur.isDestroyed()) return cur;
  ctx.menuWinReady = false;
  ctx.menuWinPending = null;
  const mw = new BrowserWindow({
    width: 120,
    height: 80,
    show: false,
    frame: false,
    transparent: true,
    // 0.2-18 第八轮：菜单窗必须 topmost 才能压过 core 的原生画面窗。
    // 0.10 卡7：切走/回来的置顶决策统一交给 refreshTopmostByForeground。
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    hasShadow: false,
    // 0.11 卡2：owner 跟着宿主走（原先写死主窗）
    parent: hostAlive(ctx) ? ctx.win : undefined,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false
    }
  });
  mw.__hostCtx = ctx;
  ctx.menuWin = mw;
  // 置顶层级提到 screen-saver 带，确保压在 core 的原生画面窗之上
  mw.setAlwaysOnTop(true, 'screen-saver');
  hookTopmostWatch(ctx, mw, ownWinTag(ctx, 'menu'));
  mw.loadFile(path.join(__dirname, '..', 'app', 'index.html'), { query: { menu: '1' } });
  mw.webContents.once('did-finish-load', () => {
    if (ctx.menuWin !== mw) return;
    ctx.menuWinReady = true;
    if (ctx.menuWinPending) {
      const p = ctx.menuWinPending;
      ctx.menuWinPending = null;
      sendMenuShow(ctx, p);
    }
  });
  mw.on('closed', () => {
    if (ctx.menuWin !== mw) return;
    ctx.menuWin = null;
    ctx.menuWinReady = false;
    ctx.menuWinPending = null;
    // 0.13-1：菜单窗销毁 = 停发恢复硬条件之一（不管渲染层还活着没有，主进程先兜底复位输入闸）
    menuGateReleaseForCtx(ctx, 'destroy');
    /* 0.11 卡2 destroyed 时序修法：只在宿主还活着、且宿主 webContents 也还活着时才通知它 menu:closed。
       宿主关闭时本窗先被销毁（owned），此时宿主 webContents 可能已死，绝不能再往里 send。 */
    if (hostAlive(ctx)) {
      const wc = ctx.win.webContents;
      if (wc && !wc.isDestroyed()) wc.send('menu:closed');
    }
  });
  // 0.10 卡5：菜单开着时宿主窗失焦到「别的应用」（焦点不是落在自己的菜单窗）→ 通知本宿主渲染层收起菜单并复位菜单闸。
  if (!ctx.menuBlurHooked) {
    ctx.menuBlurHooked = true;
    ctx.win.on('blur', () => {
      const mwNow = ctx.menuWin;
      if (!mwNow || mwNow.isDestroyed() || !mwNow.isVisible()) return;
      if (BrowserWindow.getFocusedWindow() === mwNow) return;
      hostSend(ctx, 'render:menu-blur');
    });
  }
  return mw;
}

function sendMenuShow(ctx, payload) {
  hostMenuSend(ctx, 'menu:show', payload);
}

function hideMenuWindow(ctx) {
  const mw = ctx && ctx.menuWin;
  if (mw && !mw.isDestroyed() && mw.isVisible()) mw.hide();
}

/* 0.11 卡2：宿主关闭前先主动收掉自己的小窗并置 closing（不靠 owned 窗的自然销毁顺序），
   所有发通知前都会按 hostAlive + webContents.isDestroyed() 判定。 */
function closeHostChildren(ctx) {
  if (!ctx || ctx.closing) return;
  ctx.closing = true;
  stopHostTimers(ctx);
  if (ctx.menuWin && !ctx.menuWin.isDestroyed()) ctx.menuWin.destroy();
  ctx.menuWin = null;
  ctx.menuWinReady = false;
  ctx.menuWinPending = null;
  if (ctx.chromeWin && !ctx.chromeWin.isDestroyed()) ctx.chromeWin.destroy();
  ctx.chromeWin = null;
  ctx.chromeReady = false;
}

/* 0.11 卡2：宿主窗口通用创建入口（主窗、测试第二宿主与 0.11-H 拖出的独立窗口走同一入口） */
function createHostWindow(opts = {}) {
  const isMain = !!opts.isMain;
  const isDetached = !!opts.detached;
  const bootScale = isMain ? bootUiScale() : (isDetached ? 100 : clampUiScale(opts.scale || UI_SCALE_MIN));
  const bootSize = uiSizeFor(bootScale, screen.getPrimaryDisplay());
  const winOpts = {
    width: isMain ? bootSize.width : (opts.width || (isDetached ? 960 : 900)),
    height: isMain ? bootSize.height : (opts.height || (isDetached ? 600 : 620)),
    // 0.2-18：最小尺寸不再写死，统一由 applyUiScale() 按缩放档位给
    title: isMain ? APP_TITLE : (isDetached ? (opts.title || (APP_TITLE + ' · 独立窗口')) : (APP_TITLE + ' · 测试宿主')),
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
  };
  if (isDetached) {
    // 0.11-H 卡9：真独立顶层窗口（不设 parent=主窗——主窗关闭/最小化都不许连坐它），任务栏单独占一格
    winOpts.minWidth = 480;
    winOpts.minHeight = 300;
    winOpts.skipTaskbar = false;
    winOpts.resizable = true;
    winOpts.maximizable = true;
    winOpts.minimizable = true;
  }
  if (!isMain) {
    if (Number.isFinite(opts.x)) winOpts.x = opts.x;
    if (Number.isFinite(opts.y)) winOpts.y = opts.y;
  }
  const win = new BrowserWindow(winOpts);
  const ctx = createHostCtx(win, { isMain, detached: isDetached });
  ctx.uiScale = bootScale;
  if (isMain) mainWindow = win;

  win.once('ready-to-show', () => { if (hostAlive(ctx)) win.show(); });

  win.on('closed', () => {
    ctx.closing = true;
    stopHostTimers(ctx);
    if (ctx.menuWin && !ctx.menuWin.isDestroyed()) ctx.menuWin.destroy();
    ctx.menuWin = null;
    ctx.menuWinReady = false;
    ctx.menuWinPending = null;
    if (ctx.chromeWin && !ctx.chromeWin.isDestroyed()) ctx.chromeWin.destroy();
    ctx.chromeWin = null;
    ctx.chromeReady = false;
    // 0.11 卡2：只停本宿主自己的会话与自动重连（关乙不影响甲）
    stopAllSessions('window closed', QUIT_GRACE_MS, ctx);
    if (isDetached) {
      // 0.11-H 卡9：用户直接关掉独立窗口 → 这一路已按卡7计数收尾（上面的 stopAllSessions）。
      // 把本窗口承载的 key 归属清掉，并通知主窗渲染层把「拖出中」的记录摘掉（合回路径会先删 key，不进这里）。
      const tornKeys = [];
      for (const [k, c] of [...transferredKeys]) {
        if (c === ctx) { transferredKeys.delete(k); tornKeys.push(k); }
      }
      for (const k of tornKeys) {
        hostSend(mainCtx, 'detach:closed', { key: k, meta: ctx.detachedMeta || null });
      }
    }
    hosts.delete(ctx.id);
    ctx.topmostOwnedNow = true;
    ctx.mainTopmostBeforeYield = null;
    ctx.menuDetachedForYield = false;
    if (isMain && mainCtx === ctx) mainCtx = null;
    if (mainWindow === win) mainWindow = null;
    if (hosts.size === 0) {
      stopTopmostWatch();
      resetTopmostFgFact();
    }
  });
  attachRendererLogging(win, isMain ? 'main' : ctx.id);

  if (isMain) {
    // 0.2-14：创建即按配置档位设缩放比与客户区，加载完成后按同一档位再收一次（只这一次，不轮询）
    win.webContents.setZoomFactor(bootScale / 100);
    win.webContents.once('did-finish-load', () => {
      if (hostAlive(ctx)) applyUiScale(ctx.uiScale, 'startup', ctx);
    });
  } else {
    win.webContents.setZoomFactor(bootScale / 100);
  }

  // 0.2-14：只在「窗口挪到另一块屏」时才重算一次工作区钳制；同一屏内拖动什么都不做
  win.on('move', () => {
    if (!hostAlive(ctx)) return;
    if (ctx.isDetached) return; // 0.11-H 卡9：独立窗口不参与主窗那套界面缩放/客户区重排
    const d = screen.getDisplayMatching(win.getBounds());
    if (!d || d.id === ctx.uiScaleDisplayId) return;
    applyUiScale(ctx.uiScale, 'display-change', ctx);
  });

  // 最大化状态变化 → 通知本宿主渲染层换图标
  const pushMaxState = () => { hostSend(ctx, 'win:maximized', win.isMaximized()); };
  win.on('maximize', pushMaxState);
  win.on('unmaximize', pushMaxState);
  win.on('restore', pushMaxState);
  // 0.11-H 卡9：最小化状态按窗口推给各自渲染层（可见性判定按窗口各算各的：最小化=隐藏，被盖住不算）
  const pushMinState = () => { hostSend(ctx, 'win:minimized', win.isMinimized()); };
  win.on('minimize', pushMinState);
  win.on('restore', pushMinState);
  if (isDetached) {
    // 0.11-H 卡9：拖回主窗标签栏 → 合回（只认用户真的在拖这个窗，创建时的首次定位不算）
    ctx.detachedInitBounds = win.getBounds();
    win.on('move', () => { if (hostAlive(ctx)) maybeMergeDetachedByDrag(ctx); });
  }
  // 0.2-18 第五轮：宿主移动/缩放/最小化时自己的菜单窗不再跟随，直接收起（菜单是瞬时浮层）
  win.on('move', () => hideMenuWindow(ctx));
  win.on('resize', () => hideMenuWindow(ctx));
  // 0.11 卡2：宿主最小化时自己的小窗随之下沉（菜单收起、浮层窗隐藏不残留）；还原时按最近一次 sync 恢复
  win.on('minimize', () => {
    hideMenuWindow(ctx);
    const cw = ctx.chromeWin;
    if (cw && !cw.isDestroyed() && cw.isVisible()) {
      ctx.chromeHiddenForMinimize = true;
      hideChromeWindowImpl(ctx);
    }
  });
  win.on('restore', () => {
    if (!ctx.chromeHiddenForMinimize) return;
    ctx.chromeHiddenForMinimize = false;
    if (ctx.lastChromeSyncPayload) applyChromeSyncImpl(ctx, ctx.lastChromeSyncPayload);
  });
  // 0.10-A 卡2：浮层窗贴画面矩形时，宿主挪动/缩放要跟着走
  win.on('move', () => repositionChromeSlotImpl(ctx));
  win.on('resize', () => repositionChromeSlotImpl(ctx));

  // 0.10 卡7：宿主窗与自己的菜单窗挂同一条失焦处理 + 兜底巡检，统一由 refreshTopmostByForeground() 判定。
  hookTopmostWatch(ctx, win, ownWinTag(ctx, 'main'));
  startTopmostPatrol();

  // 关窗前把没落盘的配置刷下去，并先收掉自己的小窗、置 closing
  win.on('close', () => {
    if (configStore) configStore.flush();
    closeHostChildren(ctx);
  });

  // 渲染层里 a[target=_blank] / window.open 一律交给系统浏览器
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://') || url.startsWith('http://')) shell.openExternal(url);
    return { action: 'deny' };
  });

  if (isMain) {
    // 托盘状态跟事件走：用户回到主界面时顺手刷一次（不是定时器）
    win.on('show', () => refreshTray());
    // 0.2-23：只记时间点，不在这里发请求。真正决定要不要探活的是下面的 focus。
    win.on('blur', () => { lastBlurAt = Date.now(); });
    win.on('focus', () => {
      refreshTray();
      if (!hostAlive(ctx)) return;
      hostSend(ctx, 'devices:focus');
      if (!firstForegroundDone) {
        firstForegroundDone = true;
        requestProbeAll('first-focus');
      } else if (lastBlurAt && Date.now() - lastBlurAt >= 3000) {
        requestProbeAll('refocus');
      } else if (lastBlurAt) {
        appLog('INFO', `SMLProbe: 忽略焦点抖动 away=${Date.now() - lastBlurAt}ms`);
      }
    });
    win.loadFile(path.join(__dirname, '..', 'app', 'index.html'));
    // 自动化验证钩子：只有显式带 SML_RENDER_AUTOMOUNT=1 时才自动点一次“挂载”
    if (process.env.SML_RENDER_AUTOMOUNT === '1') {
      win.webContents.once('did-finish-load', () => {
        setTimeout(() => {
          hostSend(ctx, 'render:automount');
        }, 1200);
      });
    }
  } else if (isDetached) {
    // 0.11-H 卡9：真独立串流窗口（自绘标题栏 + 画面槽 + 自己的置顶小窗通道）
    win.webContents.setZoomFactor(1);
    win.loadFile(path.join(__dirname, '..', 'app', 'detached.html'));
  } else {
    // 测试第二宿主：query 带 devHost=2 便于 CDP 区分两扇页；页面逻辑本身不看这个参数
    win.loadFile(path.join(__dirname, '..', 'app', 'index.html'), { query: { devHost: '2' } });
  }
  return ctx;
}

/* ---------- 0.11-H 卡9：标签拖出成真独立窗口 / 合回 / 关窗收尾 ----------
   内部 key 不改名：会话还叫 tab5，只是 sess.ctx 换成独立窗口宿主 ctx，transferredKeys 记下归属；
   core 那边只往 stdin 写一行 `host 0x<新宿主hwnd>` 把画面槽 owner 重挂过去（进程/PID/解码不动）。 */
function hostHwndHex(ctx) {
  return hostAlive(ctx) ? hwndToHex(ctx.win.getNativeWindowHandle()) : '';
}
function rebindCoreHost(sess, newCtx) {
  if (!sess || !sess.proc || !sess.proc.stdin || !sess.proc.stdin.writable) return false;
  if (!hostAlive(newCtx)) return false;
  try {
    sess.proc.stdin.write(`host ${hostHwndHex(newCtx)}\n`);
    return true;
  } catch { return false; }
}
function zeroSlotFor(sess) {
  if (!sess || !sess.proc || !sess.proc.stdin || !sess.proc.stdin.writable) return;
  try { sess.proc.stdin.write(renderRectLine({ x: 0, y: 0, w: 0, h: 0 })); } catch { /* 管道已关 */ }
}
function detachedCtxForKey(key) {
  for (const c of hosts.values()) {
    if (c.isDetached && hostAlive(c) && c.detachedKey === key) return c;
  }
  const c = transferredKeys.get(key);
  return (c && c.isDetached && hostAlive(c)) ? c : null;
}

function detachOpenImpl(srcCtx, payload = {}) {
  if (!hostAlive(srcCtx) || srcCtx.isDetached) return { ok: false, error: 'bad_host' };
  const rawKey = String(payload.key || 'default');
  const key = keyForCtx(srcCtx, rawKey);
  const sess = sessions.get(key);
  if (!sess) return { ok: false, error: 'no_session' };
  if (detachedCtxForKey(key)) return { ok: false, error: 'already_detached' };
  if (reconnectJobs.has(key)) return { ok: false, error: 'reconnecting' };
  const meta = Object.assign({}, payload.meta || {});
  // 拖出前这一路被主窗压着隐藏过（拖的是非当前标签）→ 独立窗口自己负责恢复原码率
  meta.wasHidden = !!sess.hidden;
  meta.lastVisibleBps = Math.round(Number(sess.hideLastVisibleBps) || Number((sess.opts && sess.opts.bitrate) || 0));
  meta.autoBitrate = !!sess.bpsAuto;
  meta.pid = (sess.proc && sess.proc.pid) || null;
  meta.bitrate = Math.round(Number((sess.opts && sess.opts.bitrate) || meta.lastVisibleBps || 0));

  // 窗口位置/尺寸：拖到哪就在哪开（960×600 起），无坐标时在主窗所在屏居中
  const b = payload.bounds || {};
  const srcDisp = screen.getDisplayMatching(srcCtx.win.getBounds());
  const wa = (srcDisp || screen.getPrimaryDisplay()).workArea;
  let w = Math.round(Math.min(Math.max(Number(b.w) || 960, 480), wa.width));
  let h = Math.round(Math.min(Math.max(Number(b.h) || 600, 300), wa.height));
  let x = Number.isFinite(Number(b.x)) ? Math.round(Number(b.x)) : Math.round(wa.x + (wa.width - w) / 2);
  let y = Number.isFinite(Number(b.y)) ? Math.round(Number(b.y)) : Math.round(wa.y + (wa.height - h) / 2);
  x = Math.max(wa.x, Math.min(x, wa.x + wa.width - w));
  y = Math.max(wa.y, Math.min(y, wa.y + wa.height - h));

  // 旧槽先收成 0x0（隐藏画面，不发 quit/unmount，会话不断），独立窗口首条 rect 到了再显示
  zeroSlotFor(sess);
  let dctx = null;
  try {
    dctx = createHostWindow({
      isMain: false, detached: true, width: w, height: h, x, y,
      title: APP_TITLE + ' · ' + String(meta.title || ('串流窗口 ' + key))
    });
  } catch (e) {
    writeRenderLog(`DETACH fail key=${key} reason=create_window ${e && e.message}`);
    return { ok: false, error: 'create_window_failed' };
  }
  const fromCtx = sess.ctx || srcCtx;
  dctx.detachedKey = key;
  dctx.detachedMeta = meta;
  sess.ctx = dctx;
  transferredKeys.set(key, dctx);
  const rebind = rebindCoreHost(sess, dctx);
  const hwnd = hostHwndHex(dctx);
  writeRenderLog(`DETACH key=${key} from=${fromCtx.id} to=${dctx.id} hwnd=${hwnd} pid=${meta.pid || '-'} rebind=${rebind ? 1 : 0} wasHidden=${meta.wasHidden ? 1 : 0}`);
  return { ok: true, key, rawKey: wireKey(key), ctxId: dctx.id, pid: meta.pid };
}

function detachInitImpl(dctx) {
  if (!dctx || !dctx.isDetached || !hostAlive(dctx)) return { ok: false, error: 'bad_host' };
  const key = dctx.detachedKey;
  const sess = sessions.get(key);
  if (!sess) return { ok: false, error: 'no_session' };
  let status = null;
  if (sess.lastStatusJSON) { try { status = JSON.parse(sess.lastStatusJSON); } catch { status = null; } }
  return {
    ok: true,
    key,
    rawKey: wireKey(key),
    pid: (sess.proc && sess.proc.pid) || null,
    meta: dctx.detachedMeta || {},
    bitrate: Math.round(Number((sess.opts && sess.opts.bitrate) || (dctx.detachedMeta && dctx.detachedMeta.lastVisibleBps) || 0)),
    lastVisibleBps: Math.round(Number(sess.hideLastVisibleBps) || Number((sess.opts && sess.opts.bitrate) || 0)),
    hidden: !!sess.hidden,
    status,
    // 0.11-I 卡10：当前全屏快捷键文案与独立窗口自己的全屏态（断线重载后可恢复提示）
    fullHotkeyText: fullHotkeyExprCur,
    fullscreen: !!dctx.detachedFs
  };
}

function mergeDetachedToMainImpl(dctx, via = 'button') {
  if (!dctx || !dctx.isDetached || !hostAlive(dctx)) return { ok: false, error: 'bad_window' };
  const key = dctx.detachedKey;
  const sess = key ? sessions.get(key) : null;
  const target = hostAlive(mainCtx) ? mainCtx : null;
  if (!sess || !target) {
    // 会话已不在或主窗已关：只收掉独立窗口（显式判 isDestroyed，不用 try/catch 掩盖 destroyed）
    dctx.detachedKey = '';
    if (dctx.win && !dctx.win.isDestroyed()) dctx.win.close();
    return { ok: false, error: sess ? 'main_gone' : 'no_session' };
  }
  const meta = dctx.detachedMeta || {};
  zeroSlotFor(sess);
  // 归属回主窗：内部 key 仍叫 tab5，transferredKeys 清掉后 ctxOfKey 回到主窗默认命名空间
  transferredKeys.delete(key);
  sess.ctx = target;
  const rebind = rebindCoreHost(sess, target);
  const pid = (sess.proc && sess.proc.pid) || null;
  writeRenderLog(`MERGE key=${key} from=${dctx.id} to=${target.id} via=${via} hwnd=${hostHwndHex(target)} pid=${pid || '-'} rebind=${rebind ? 1 : 0}`);
  let mergeStatus = null;
  if (sess.lastStatusJSON) { try { mergeStatus = JSON.parse(sess.lastStatusJSON); } catch { mergeStatus = null; } }
  // 通知主窗渲染层：标签回标签栏 + 接回这一路（不重新 mount、PID/会话/音频不断）
  hostSend(target, 'detach:returned', {
    ok: true, key, rawKey: wireKey(key), meta, pid, status: mergeStatus,
    reqBitrate: Math.round(Number((sess.opts && sess.opts.bitrate) || 0)),
    bitrate: Math.round(Number((sess.opts && sess.opts.bitrate) || meta.lastVisibleBps || 0)),
    budget: Math.round(Number(meta.lastVisibleBps) || Number((sess.opts && sess.opts.bitrate) || 0)),
    lastVisibleBps: Math.round(Number(sess.hideLastVisibleBps) || Number((sess.opts && sess.opts.bitrate) || 0)),
    hidden: !!sess.hidden
  });
  dctx.detachedKey = '';
  dctx.detachedMeta = null;
  if (dctx.win && !dctx.win.isDestroyed()) dctx.win.close();
  return { ok: true, key, pid };
}

/* 拖回主窗：用户拖着独立窗口，光标落进主窗内容区顶部那一条（标题栏+标签栏）时合回 */
function maybeMergeDetachedByDrag(dctx) {
  if (!dctx || !dctx.isDetached || !hostAlive(dctx) || dctx.closing || dctx._dragMergeBusy) return;
  // 0.11-I 卡10：全屏态 / 正在应用窗口形态（进出全屏的 setBounds 也会发 move）/ 最大化都不算「用户拖窗」
  if (dctx.detachedFs) return;
  if (Date.now() < (dctx.dragMergeSuppressUntil || 0)) return;
  const win = dctx.win;
  if (win.isMaximized() || win.isFullScreen()) return;
  const b = win.getBounds();
  const ib = dctx.detachedInitBounds;
  if (ib && b.x === ib.x && b.y === ib.y && b.width === ib.width && b.height === ib.height) return;
  if (!hostAlive(mainCtx)) return;
  const mw = mainCtx.win;
  if (mw.isMinimized()) return;
  if (mainCtx.winFormSaved) return;   // 主窗自己在无边框全屏：没有标签栏可落，不触发合回
  const mc = mw.getContentBounds();
  const pt = screen.getCursorScreenPoint();
  const stripH = 92; // 主窗自绘标题栏 + 标签栏所在高度
  const inStrip = pt.x >= mc.x && pt.x <= mc.x + mc.width && pt.y >= mc.y && pt.y <= mc.y + stripH;
  if (!inStrip) return;
  dctx._dragMergeBusy = true;
  mergeDetachedToMainImpl(dctx, 'dragback');
}

function createMainWindow() {
  return createHostWindow({ isMain: true });
}

/* ---------- 0.11 卡2：仅开发/测试用的第二宿主窗口入口 ----------
   门禁：未打包 + 环境变量 SML_DEV_HOST2=1 同时满足才注册 dev:host2 通道；
   正式默认路径不注册、页面没有任何入口、不影响界面。 */
function devCreateSecondHost() {
  if (app.isPackaged || process.env.SML_DEV_HOST2 !== '1') return { ok: false, error: 'disabled' };
  for (const c of hosts.values()) {
    if (!c.isMain && hostAlive(c)) {
      c.win.show();
      c.win.focus();
      return { ok: true, id: c.id, reused: true };
    }
  }
  const wa = screen.getPrimaryDisplay().workArea;
  const ctx = createHostWindow({
    isMain: false,
    width: 900,
    height: 620,
    x: Math.round(wa.x + Math.max(0, Math.min(80, wa.width - 900))),
    y: Math.round(wa.y + Math.max(0, Math.min(80, wa.height - 620)))
  });
  return { ok: true, id: ctx.id, reused: false };
}

function registerDevHostIpc() {
  if (app.isPackaged || process.env.SML_DEV_HOST2 !== '1') return;
  ipcMain.handle('dev:host2', (_e, action) => {
    const act = String(action || '');
    if (act === 'open') return devCreateSecondHost();
    if (act === 'close') {
      const c = [...hosts.values()].find((x) => !x.isMain && hostAlive(x));
      if (!c) return { ok: true, id: null };
      c.win.close();
      return { ok: true, id: c.id };
    }
    if (act === 'state') {
      return {
        ok: true,
        hosts: [...hosts.values()].map((c) => ({
          id: c.id,
          main: c.isMain,
          detached: !!c.isDetached,
          detachedKey: c.detachedKey || '',
          detachedFs: !!c.detachedFs,
          closing: c.closing,
          alive: hostAlive(c),
          hwnd: ownWindowAlive(c.win) ? hwndToHex(c.win.getNativeWindowHandle()) : null,
          bounds: ownWindowAlive(c.win) ? c.win.getBounds() : null,
          contentBounds: ownWindowAlive(c.win) ? c.win.getContentBounds() : null,
          resizable: ownWindowAlive(c.win) ? c.win.isResizable() : null,
          displayId: ownWindowAlive(c.win) ? (screen.getDisplayMatching(c.win.getBounds()).id || null) : null,
          minimized: ownWindowAlive(c.win) ? c.win.isMinimized() : false,
          menu: !!(c.menuWin && !c.menuWin.isDestroyed()),
          menuVisible: !!(c.menuWin && !c.menuWin.isDestroyed() && c.menuWin.isVisible()),
          menuHwnd: c.menuWin && !c.menuWin.isDestroyed() ? hwndToHex(c.menuWin.getNativeWindowHandle()) : null,
          chrome: !!(c.chromeWin && !c.chromeWin.isDestroyed()),
          chromeVisible: !!(c.chromeWin && !c.chromeWin.isDestroyed() && c.chromeWin.isVisible()),
          chromeHwnd: c.chromeWin && !c.chromeWin.isDestroyed() ? hwndToHex(c.chromeWin.getNativeWindowHandle()) : null,
          topmostOwned: c.topmostOwnedNow
        }))
      };
    }
    return { ok: false, error: 'bad action' };
  });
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
    packaged: app.isPackaged,
    // 0.2-15：开发态判定给渲染层用（core 日志等只在开发态进 DOM）。
    // 口径：未打包 或 显式 SML_DEV=1，两个都认。
    devEnv: process.env.SML_DEV === '1',
    // 0.11-I 卡10：当前「切换全屏」快捷键的页面文案（独立窗口进入全屏时的轻提示用）
    fullHotkeyText: fullHotkeyExprCur
  }));

  /* ---------- 0.3-13：本屏刷新率 ----------
   * 渲染层拿不到刷新率（Chromium 只给 CSS 像素 / devicePixelRatio），而帧率档位要不要置灰得靠它。
   * 取「窗口当前所在那块屏」的 displayFrequency（59.95 这类小数四舍五入成 60）；
   * 拿不到（没有窗口 / 没有该属性 / 异常）一律返回 0 —— 渲染层按「0 不置灰」处理。 */
  ipcMain.handle('sys:screenHz', (event) => {
    try {
      const w = BrowserWindow.fromWebContents(event.sender);
      const d = (w && !w.isDestroyed() ? screen.getDisplayMatching(w.getBounds()) : null) || screen.getPrimaryDisplay();
      const hz = Number(d && d.displayFrequency);
      return Number.isFinite(hz) && hz > 0 ? Math.round(hz) : 0;
    } catch {
      return 0;
    }
  });

  // 设置页「开机自动启动」开关：落配置 + 立即写/删 HKCU Run
  ipcMain.handle('app:set-autostart', (_event, enabled) => {
    const on = !!enabled;
    if (configStore) configStore.set({ autoStart: on });
    const r = applyLoginItem(on);
    refreshTraySoon(0);
    return r;
  });

  /* ---------- 0.2-10：本机硬件信息 ----------
   * 名称 / 系统 / CPU / 显卡 / 屏幕 / 局域网 IP 全部由主进程取（渲染层不 require，保住 contextIsolation）。
   * 只取一次，进程内缓存；界面点刷新带 refresh:true 才重查，不进轮询。 */
  let systemInfoLogged = false;
  ipcMain.handle('system:info', async (_event, opts) => {
    const info = await systemInfo.get({
      hostManager,
      version: app.getVersion(),
      refresh: !!(opts && opts.refresh)
    });
    if (!systemInfoLogged) {
      systemInfoLogged = true;
      try {
        appLog('INFO', `本机信息 gpus=${(info.gpus || []).map((g) => g.name + '/' + (g.encoder || '?')).join('|') || '（空）'}` +
          ` screens=${(info.screens || []).map((s) => s.d).join('|') || '（空）'}` +
          ` sources=${JSON.stringify(info.sources || {})}`);
      } catch { /* 日志失败不影响取值 */ }
    }
    return info;
  });

  /* ---------- 0.1.3-03：日志目录 / 渲染层转发 / 诊断信息 ---------- */
  ipcMain.on('logs:renderer', (_event, payload) => {
    try {
      const p = payload || {};
      rendererLog(p.level === 'ERROR' ? 'ERROR' : 'WARN', `[page] ${String(p.message || '').slice(0, 4000)}`);
    } catch { /* ignore */ }
  });

  ipcMain.handle('logs:open', async () => {
    try {
      fs.mkdirSync(LOG_DIR, { recursive: true });
      const err = await shell.openPath(LOG_DIR);
      if (err) {
        appLog('ERROR', `logs:open 失败: ${err}`);
        return { ok: false, error: err };
      }
      appLog('INFO', 'logs:open 已打开日志目录');
      return { ok: true, path: LOG_DIR };
    } catch (e) {
      appLog('ERROR', `logs:open 异常: ${e && e.message}`);
      return { ok: false, error: String(e && e.message) };
    }
  });

  ipcMain.handle('logs:diagnostics', async () => {
    const info = {
      app: app.getName(),
      version: app.getVersion(),
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      node: process.versions.node,
      platform: process.platform,
      arch: process.arch,
      packaged: app.isPackaged,
      userData: app.getPath('userData'),
      logDir: LOG_DIR,
      lastPair: lastPairResult,
      host: null,
      gpu: ''
    };
    try {
      if (hostManager) info.host = await hostManager.status();
    } catch (e) {
      info.host = { error: String(e && e.message) };
    }
    try {
      const gpu = await app.getGPUInfo('basic');
      if (gpu && Array.isArray(gpu.gpuDevice)) {
        info.gpu = gpu.gpuDevice.map((d) => `${d.vendorId || ''}:${d.deviceId || ''} ${d.description || ''}`.trim()).join('; ');
      }
    } catch { /* 显卡信息拿不到就留空 */ }
    return info;
  });

  /* ---------- 窗口控制（0.11 卡2：按发起 IPC 的宿主窗口取对象，不再写死主窗） ---------- */
  const hostWinOf = (event) => {
    const ctx = ctxOfEvent(event);
    return hostAlive(ctx) ? ctx.win : null;
  };

  ipcMain.handle('win:minimize', (event) => {
    const w = hostWinOf(event);
    if (w) w.minimize();
  });

  ipcMain.handle('win:toggle-maximize', (event) => {
    const w = hostWinOf(event);
    if (!w) return false;
    if (w.isMaximized()) w.unmaximize();
    else w.maximize();
    return w.isMaximized();
  });

  ipcMain.handle('win:close', (event) => {
    const w = hostWinOf(event);
    if (w) w.close();
  });

  ipcMain.handle('win:is-maximized', (event) => {
    const w = hostWinOf(event);
    return !!(w && w.isMaximized());
  });

  /* ---------- 0.3-07 屏幕模式：只换窗口形态，不重启会话 ----------
     window     : 普通无边框窗口（自绘标题栏），可拖可改大小
     borderless : 全屏 = 窗口铺满所在显示器（setBounds，不调 setFullScreen），无边框
     actual     : 窗口形态不变 + core 按 1:1 像素画（不缩放）
     这里绝不 stopSession / 不重挂：会话参数（分辨率/帧率/码率）一个字都不改。
     真实独占（SetFullscreenState）在 0.3-07 修订卡里整体删除，见 docs/0.3-07-屏幕模式.md。 */
  const DISP_MODES = ['window', 'borderless', 'actual'];

  function applyDisplayMode(raw, ctx) {
    const mode = DISP_MODES.includes(String(raw || '')) ? String(raw) : 'window';
    if (!hostAlive(ctx)) return { ok: false, error: 'no window' };
    const w = ctx.win;
    // 0.11-I 卡10：独立窗口也走同一入口进出全屏；setBounds 引起的 move 不算用户拖窗，先压住拖回合回判定
    if (ctx.isDetached) {
      ctx.detachedFs = (mode === 'borderless');
      ctx.dragMergeSuppressUntil = Date.now() + 800;
    }
    if (mode === 'borderless') {
      if (!ctx.winFormSaved) {
        ctx.winFormSaved = { bounds: w.getBounds(), maximized: w.isMaximized(), resizable: w.isResizable() };
      }
      if (w.isMaximized()) w.unmaximize();
      const d = screen.getDisplayMatching(w.getBounds());
      /* 0.10 卡6：Windows 下 setResizable(false) 之后再 setBounds 会被系统忽略（主窗只挪到 (0,0)、尺寸还是旧值）。
         先放开可调 → 按显示器 bounds 铺满 → 再锁不可调；锁完复核一次，不一致再补设一次并记日志。 */
      w.setResizable(true);
      w.setBounds(d.bounds);
      let gb = w.getBounds();
      if (gb.x !== d.bounds.x || gb.y !== d.bounds.y || gb.width !== d.bounds.width || gb.height !== d.bounds.height) {
        w.setBounds(d.bounds);
        gb = w.getBounds();
      }
      w.setResizable(false);
    } else if (ctx.winFormSaved) {
      const s = ctx.winFormSaved;
      ctx.winFormSaved = null;
      /* 0.10 卡6：恢复窗口形态同样先放开可调再 setBounds，最后再按保存值锁回 */
      w.setResizable(true);
      if (s.maximized) w.maximize();
      else w.setBounds(s.bounds);
      w.setResizable(s.resizable !== false);
    }
    // core 只收一行 stdin；只发给本宿主自己的会话（0.11 卡2：不串到别的宿主窗口）
    const ownKeys = [];
    for (const [key, sess] of sessions) {
      if (!sess || sess.ctx !== ctx) continue;
      ownKeys.push(wireKey(key));
      try {
        if (sess.proc && sess.proc.stdin && sess.proc.stdin.writable) {
          sess.proc.stdin.write(`disp ${mode}\n`);
        }
      } catch { /* 管道已关，下次重挂自然带不进来 */ }
    }
    const wb = w.getBounds();
    const db = screen.getDisplayMatching(wb).bounds;
    writeRenderLog(`DISP mode=${mode} host=${ctx.id} sessions=${ownKeys.join(',') || '-'} remount=0 win=${wb.x},${wb.y},${wb.width},${wb.height} display=${db.x},${db.y},${db.width},${db.height} resizable=${w.isResizable() ? 1 : 0}${ctx.isDetached ? ` detachedFs=${ctx.detachedFs ? 1 : 0}` : ''}`);
    appLog('INFO', `屏幕模式 -> ${mode}（只改窗口形态，不重启会话）`);
    return { ok: true, mode, win: wb, display: db };
  }

  ipcMain.handle('win:display-mode', (event, payload) =>
    applyDisplayMode(payload && payload.mode, ctxOfEvent(event)));


  ipcMain.handle('win:full-hotkey', (_event, expr) => registerFullHotkey(expr, 'page'));

  /* ---------- 0.3-07 修订：全屏浮层窗 ----------
     全屏画面是 core 的原生画面窗，永远盖在页面之上；页面里的状态栏/悬浮球要「浮在画面上」
     就只能另开一个透明置顶窗来画。开关仍然只听用户自己的设置（全屏模式显示 / 显示悬浮球）。 */

  /* 0.11 卡2：以下菜单窗/浮层窗全部按 ctx（宿主）各自一份，不再有全局单例 */
  function ensureChromeWindow(ctx) {
    if (!hostAlive(ctx)) return null;
    const cur = ctx.chromeWin;
    if (cur && !cur.isDestroyed()) return cur;
    ctx.chromeReady = false;
    const d = hostAlive(ctx)
      ? screen.getDisplayMatching(ctx.win.getBounds())
      : screen.getPrimaryDisplay();
    const cw = new BrowserWindow({
      x: d.bounds.x, y: d.bounds.y, width: d.bounds.width, height: d.bounds.height,
      show: false,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      alwaysOnTop: true,
      skipTaskbar: true,
      // 0.10-A 卡2：Windows 下 resizable/movable=false 会让 setBounds 被忽略；这扇窗无边框/任务栏/焦点
      resizable: true,
      movable: true,
      maximizable: false,
      minimizable: false,
      fullscreenable: false,
      focusable: false,
      hasShadow: false,
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true,
        spellcheck: false
      }
    });
    cw.__hostCtx = ctx;
    ctx.chromeWin = cw;
    cw.setAlwaysOnTop(true, 'screen-saver');
    // 默认整窗不吃鼠标（穿透到画面），只有指针落在小件上时由浮层窗自己打开可点状态
    cw.setIgnoreMouseEvents(true, { forward: true });
    ctx.chromeOverState = false;
    /* 0.10-A 卡2：主进程用 screen.getCursorScreenPoint() 50ms 轮询光标，把浮层窗内坐标发给本宿主的浮层页 */
    if (!ctx.chromeCursorPoll) {
      ctx.chromeCursorPoll = setInterval(() => {
        if (ctx.chromeWin !== cw || cw.isDestroyed() || !cw.isVisible() || !ctx.chromeReady) return;
        const pt = screen.getCursorScreenPoint();
        const b = cw.getBounds();
        hostChromeSend(ctx, 'chrome:cursor-pos', { x: pt.x - b.x, y: pt.y - b.y });
      }, 50);
    }
    cw.loadFile(path.join(__dirname, '..', 'app', 'chrome.html'));
    cw.webContents.once('did-finish-load', () => { if (ctx.chromeWin === cw) ctx.chromeReady = true; });
    cw.on('closed', () => {
      if (ctx.chromeWin !== cw) return;
      ctx.chromeWin = null;
      ctx.chromeReady = false;
      ctx.chromeOverState = false;
      if (ctx.chromeCursorPoll) { clearInterval(ctx.chromeCursorPoll); ctx.chromeCursorPoll = 0; }
    });
    return cw;
  }

  function hideChromeWindow(ctx) {
    writeChromeOver(false, ctx);
    ctx.chromeOverState = false;
    const cw = ctx && ctx.chromeWin;
    if (cw && !cw.isDestroyed()) {
      cw.setIgnoreMouseEvents(true, { forward: true });
      cw.hide();
    }
  }
  hideChromeWindowImpl = hideChromeWindow;

  /* 0.10-A 卡2：按渲染层 render:rect 下发的 css 矩形，把浮层窗绑到当前画面槽位矩形上。
     窗口矩形 = 宿主窗内容区左上 + css 坐标×宿主窗缩放的 DIP 值。 */
  function chromeSlotBounds(ctx, slotKey) {
    const slots = ctx.chromeSlots;
    let g = slotKey ? slots.get(slotKey) : null;
    if (!g && !slotKey && slots.size) g = [...slots.values()][slots.size - 1];
    if (!g || !(Number(g.w) > 0) || !(Number(g.h) > 0)) return null;
    if (!hostAlive(ctx)) return null;
    const w = ctx.win;
    const zf = w.webContents.getZoomFactor() || 1;
    const cb = w.getContentBounds();
    return {
      x: Math.round(cb.x + (Number(g.x) || 0) * zf),
      y: Math.round(cb.y + (Number(g.y) || 0) * zf),
      width: Math.max(1, Math.round((Number(g.w) || 0) * zf)),
      height: Math.max(1, Math.round((Number(g.h) || 0) * zf))
    };
  }
  function setChromeBounds(w, b) {
    if (!w || w.isDestroyed() || !b) return;
    const cur = w.getBounds();
    if (cur.x === b.x && cur.y === b.y && cur.width === b.width && cur.height === b.height) return;
    w.setBounds(b);
  }
  // 0.10-A 卡2：宿主 move/resize 时跟随重定位（按宿主各自一份）
  repositionChromeSlotImpl = (ctx) => {
    if (!ctx || ctx.chromePosMode !== 'slot') return;
    const cw = ctx.chromeWin;
    if (!cw || cw.isDestroyed() || !cw.isVisible()) return;
    const b = chromeSlotBounds(ctx, ctx.chromeSlotKeyCur);
    if (b) setChromeBounds(cw, b);
  };
  function raiseMenuAboveChrome(ctx) {
    // 0.10-A 卡2：菜单打开时必须压在本宿主的中央提示框之上：同为 topmost，显示后把菜单再抬一次。
    const mw = ctx && ctx.menuWin;
    if (mw && !mw.isDestroyed() && mw.isVisible()) {
      try { mw.moveTop(); } catch (_) { /* 窗口已销毁 */ }
    }
  }

  function applyChromeSync(ctx, s) {
    /* 0.3-25：这层窗画状态栏/悬浮球/超发提示条/中央提示框；0.11 卡2：按宿主各自一份 */
    const want = !!s.on || !!s.hint || !!(s.prompt && s.prompt.text);
    if (!want) { hideChromeWindow(ctx); return { ok: true, on: false }; }
    const w = ensureChromeWindow(ctx);
    if (!w) return { ok: false };
    if (!hostAlive(ctx)) return { ok: false };
    const hostWin = ctx.win;
    if (s.compact && s.rect) {
      // 窗口模式：只在宿主窗顶部压一条窄带画提示，不整屏铺一层透明窗。
      ctx.chromePosMode = 'strip';
      const zf = hostWin.webContents.getZoomFactor() || 1;
      const cb = hostWin.getContentBounds();
      w.setBounds({
        x: Math.round(cb.x + (Number(s.rect.x) || 0) * zf),
        y: Math.round(cb.y + (Number(s.rect.y) || 0) * zf),
        width: Math.max(1, Math.round((Number(s.rect.w) || 0) * zf)),
        height: Math.max(1, Math.round((Number(s.rect.h) || 0) * zf))
      });
    } else if (s.posMode === 'slot') {
      /* 0.10-A 卡2：第三种定位——窗口矩形绑定当前画面槽位矩形（窗口模式与全屏模式都走这条）。 */
      ctx.chromePosMode = 'slot';
      ctx.chromeSlotKeyCur = s.slotKey || '';
      if (s.slotCss && ctx.chromeSlotKeyCur && Number(s.slotCss.w) > 0 && Number(s.slotCss.h) > 0) {
        ctx.chromeSlots.set(ctx.chromeSlotKeyCur, s.slotCss);
      }
      const b = chromeSlotBounds(ctx, ctx.chromeSlotKeyCur);
      if (b) {
        setChromeBounds(w, b);
      } else {
        const d = screen.getDisplayMatching(hostWin.getBounds());
        setChromeBounds(w, d.bounds);
      }
    } else {
      ctx.chromePosMode = 'display';
      const d = screen.getDisplayMatching(hostWin.getBounds());
      setChromeBounds(w, d.bounds);
    }
    if (!w.isVisible()) w.showInactive();
    if (ctx.chromeReady) {
      hostChromeSend(ctx, 'chrome:state', s);
    } else {
      w.webContents.once('did-finish-load', () => { hostChromeSend(ctx, 'chrome:state', s); });
    }
    raiseMenuAboveChrome(ctx);
    return { ok: true, on: true };
  }
  applyChromeSyncImpl = applyChromeSync;

  /* 0.10 卡7：最近一次 chrome:sync 的载荷留着（每宿主一份 ctx.lastChromeSyncPayload）——
     前台从「别人家」回到我们手里时，按它重新 sync 一遍 */
  resyncChromeAfterRestoreImpl = (ctx) => {
    if (!ctx || !ctx.lastChromeSyncPayload) return false;
    if (!ownWindowAlive(ctx.chromeWin)) return false;
    applyChromeSync(ctx, ctx.lastChromeSyncPayload);
    return true;
  };

  ipcMain.handle('chrome:sync', (event, payload) => {
    const ctx = ctxOfEvent(event);
    if (!hostAlive(ctx)) return { ok: false };
    const s = payload || {};
    ctx.lastChromeSyncPayload = s;
    return applyChromeSync(ctx, s);
  });

  ipcMain.on('chrome:hover', (event, over) => {
    const ctx = ctxOfEvent(event);
    if (!hostAlive(ctx)) return;
    over = !!over;
    if (over === ctx.chromeOverState) return;
    ctx.chromeOverState = over;
    const cw = ctx.chromeWin;
    if (cw && !cw.isDestroyed()) {
      cw.setIgnoreMouseEvents(!over, { forward: true });
    }
    // 0.6-B1：智能档 S8（指针在浮层交互区）—— 浮层上的点击不算画面点击；0.11 卡2：只写本宿主的会话
    writeChromeOver(over, ctx);
  });

  /* 0.10-A 卡2：中央提示框里的「重试」按钮被点 → 转发回本宿主窗口走原 videoReconnect() */
  ipcMain.on('chrome:prompt-action', (event, action) => {
    const ctx = ctxOfEvent(event);
    if (!hostAlive(ctx)) return;
    noteOwnWindowInput('chrome-prompt');   // 0.10 卡9：浮层上按钮点击 → 立即复核一次
    hostSend(ctx, 'chrome:prompt-command', String(action || ''));
  });

  ipcMain.on('chrome:ball-click', (event, payload) => {
    const ctx = ctxOfEvent(event);
    if (!hostAlive(ctx)) return;
    noteOwnWindowInput('chrome-ball-click');   // 0.10 卡9：点悬浮球（不可聚焦浮层小件）→ 立即复核
    // 0.11-I 卡10：带上球在宿主窗 CSS 坐标里的 rect（供独立窗口全屏把菜单锚到球旁）
    let rect = null;
    if (payload && payload.rect) {
      try {
        const w = ctx.win;
        const zf = w.webContents.getZoomFactor() || 1;
        const cb = w.getContentBounds();
        const cw = (ctx.chromeWin && !ctx.chromeWin.isDestroyed()) ? ctx.chromeWin.getBounds() : cb;
        const r = payload.rect;
        rect = {
          x: (cw.x + Number(r.x || 0) - cb.x) / zf,
          y: (cw.y + Number(r.y || 0) - cb.y) / zf,
          w: Number(r.w || 0) / zf,
          h: Number(r.h || 0) / zf
        };
      } catch { rect = null; }
    }
    hostSend(ctx, 'chrome:ball-click', { rect });
  });

  /* 0.5-B7-4：浮层窗里的球菜单项被点 → 回本宿主窗口走既有 rballitem 动作。
     0.10 卡6：同时把被点项的 rect（浮层窗 CSS/DIP 坐标）换算成宿主窗 CSS 坐标带回去，作全屏菜单的锚点。 */
  ipcMain.on('chrome:ball-pick', (event, p) => {
    const ctx = ctxOfEvent(event);
    if (!hostAlive(ctx)) return;
    noteOwnWindowInput('chrome-ball-pick');   // 0.10 卡9：浮层球菜单项点击 → 立即复核
    const w = ctx.win;
    const isObj = p && typeof p === 'object';
    const m = String(isObj ? (p.m || '') : (p || ''));
    let rect = null;
    if (isObj && p.rect) {
      try {
        const zf = w.webContents.getZoomFactor() || 1;
        const cb = w.getContentBounds();
        const cw = (ctx.chromeWin && !ctx.chromeWin.isDestroyed()) ? ctx.chromeWin.getBounds() : cb;
        const r = p.rect;
        rect = {
          x: (cw.x + Number(r.x || 0) - cb.x) / zf,
          y: (cw.y + Number(r.y || 0) - cb.y) / zf,
          w: Number(r.w || 0) / zf,
          h: Number(r.h || 0) / zf
        };
      } catch { rect = null; }
    }
    hostSend(ctx, 'chrome:ball-pick', { m, rect });
  });

  /* ---------- 0.2-18 第五轮：串流菜单独立置顶窗 ----------
     主渲染层报主窗 CSS 坐标的 union/panels；这里按主窗 zoom 换算 DIP 定位，
     菜单窗 zoom 与主窗一致，回传面板坐标用 CSS px（菜单窗视口 = union + 2M）。
     0.10 卡6：顶部主菜单（窗口/全屏统一）改报「锚点 rect + 面板本地尺寸/二级项 rect」，
     由这里唯一的 layoutAnchorPanels() 做贴锚点定位（下方放不下翻上方、右侧放不下往左翻、钳进显示器边界）。
     帧明细/右键状态栏仍走旧的 union/panels 口径，不受影响。 */
  const MENU_EDGE_MARGIN = 8;   // 菜单外框离显示器边界的最小余量（主窗 CSS px）
  const MENU_ANCHOR_GAP = 6;    // 一级菜单与锚点之间的垂直间隙
  const MENU_SUB_GAP = 4;       // 二级菜单与一级项之间的水平间隙
  function layoutAnchorPanels(ctx, payload) {
    const hostWin = ctx.win;
    const zf = hostWin.webContents.getZoomFactor() || 1;
    const cb = hostWin.getContentBounds();
    const db = screen.getDisplayMatching(hostWin.getBounds()).bounds;
    const vp = { x: (db.x - cb.x) / zf, y: (db.y - cb.y) / zf, w: db.width / zf, h: db.height / zf };
    const a = payload.anchor || { x: vp.x, y: vp.y, w: 1, h: 1 };
    const ax = Number(a.x) || 0, ay = Number(a.y) || 0, aw = Number(a.w) || 0, ah = Number(a.h) || 0;
    const m = payload.menu || { cls: 'rmenu show', html: '', w: 200, h: 100 };
    const mw = Number(m.w) || 0, mh = Number(m.h) || 0;
    const vpRight = vp.x + vp.w - MENU_EDGE_MARGIN;
    const vpBottom = vp.y + vp.h - MENU_EDGE_MARGIN;
    // 一级：水平以锚点左缘对齐，超出显示器右边界往左挪，再钳进屏幕
    let mx = ax;
    if (mx + mw > vpRight) mx = vpRight - mw;
    if (mx < vp.x + MENU_EDGE_MARGIN) mx = vp.x + MENU_EDGE_MARGIN;
    // 一级：垂直默认贴锚点下方；下方放不下翻到锚点上方；再钳进屏幕
    let my = ay + ah + MENU_ANCHOR_GAP;
    let vFlip = 'below';
    if (my + mh > vpBottom) { my = ay - MENU_ANCHOR_GAP - mh; vFlip = 'above'; }
    if (my < vp.y + MENU_EDGE_MARGIN) my = vp.y + MENU_EDGE_MARGIN;
    if (my + mh > vpBottom) my = Math.max(vp.y + MENU_EDGE_MARGIN, vpBottom - mh);
    const placed = [{ cls: m.cls, html: m.html, x: mx, y: my, w: mw, h: mh, kind: 'menu' }];
    let subInfo = null;
    const sub = payload.sub;
    if (sub && Number(sub.w) > 1 && Number(sub.h) > 1) {
      const sw = Number(sub.w), sh = Number(sub.h);
      const it = sub.item || { x: 0, y: 0, w: mw, h: 0 };
      const itemLeft = mx + (Number(it.x) || 0);
      const itemRight = itemLeft + (Number(it.w) || mw);
      const itemTop = my + (Number(it.y) || 0);
      const rightX = itemRight + MENU_SUB_GAP;
      const leftX = itemLeft - MENU_SUB_GAP - sw;
      let sx, hFlip;
      if (rightX + sw <= vpRight) { sx = rightX; hFlip = 'right'; }
      else if (leftX >= vp.x + MENU_EDGE_MARGIN) { sx = leftX; hFlip = 'left'; }
      else { sx = Math.max(vp.x + MENU_EDGE_MARGIN, vpRight - sw); hFlip = 'clamp'; }
      let sy = itemTop;
      if (sy + sh > vpBottom) sy = vpBottom - sh;
      if (sy < vp.y + MENU_EDGE_MARGIN) sy = vp.y + MENU_EDGE_MARGIN;
      placed.push({ cls: sub.cls, html: sub.html, x: sx, y: sy, w: sw, h: sh, kind: 'sub' });
      subInfo = { flip: hFlip, x: sx, y: sy, w: sw, h: sh, itemLeft, itemRight, itemTop };
    }
    const minX = Math.min(...placed.map(p => p.x));
    const minY = Math.min(...placed.map(p => p.y));
    const maxX = Math.max(...placed.map(p => p.x + p.w));
    const maxY = Math.max(...placed.map(p => p.y + p.h));
    const union = { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
    return { zf, cb, db, vp, anchor: { x: ax, y: ay, w: aw, h: ah }, union, placed, subInfo, vFlip };
  }
  ipcMain.handle('menu:open', (event, payload) => {
    const ctx = ctxOfEvent(event);
    try {
      if (!hostAlive(ctx)) return { ok: false };
      const hostWin = ctx.win;
      const win = ensureMenuWindow(ctx);
      if (!win || win.isDestroyed()) return { ok: false };
      const zf = hostWin.webContents.getZoomFactor() || 1;
      const cb = hostWin.getContentBounds();
      const M = MENU_WIN_MARGIN;
      let u, panels, geoExtra = null, modeTag = 'rect';
      if (payload && payload.anchor && payload.menu) {
        modeTag = 'anchor';
        const L = layoutAnchorPanels(ctx, payload);
        u = L.union;
        panels = L.placed.map((p) => ({
          cls: p.cls, html: p.html,
          x: Math.round(p.x - u.x + M), y: Math.round(p.y - u.y + M),
          w: Math.round(p.w), h: Math.round(p.h)
        }));
        geoExtra = {
          anchor: L.anchor, vp: L.vp, display: L.db, vFlip: L.vFlip, sub: L.subInfo,
          menuRect: L.placed[0] ? { x: L.placed[0].x, y: L.placed[0].y, w: L.placed[0].w, h: L.placed[0].h } : null
        };
      } else {
        u = (payload && payload.union) || { x: 0, y: 0, w: 0, h: 0 };
        panels = ((payload && payload.panels) || []).map((p) => ({
          cls: p.cls,
          html: p.html,
          x: Math.round(p.rect.x - u.x + M),
          y: Math.round(p.rect.y - u.y + M),
          w: Math.round(p.rect.w),
          h: Math.round(p.rect.h)
        }));
      }
      const wDip = Math.round((u.w + 2 * M) * zf);
      const hDip = Math.round((u.h + 2 * M) * zf);
      const xDip = Math.round(cb.x + (u.x - M) * zf);
      const yDip = Math.round(cb.y + (u.y - M) * zf);
      win.webContents.setZoomFactor(zf);
      win.setBounds({ x: xDip, y: yDip, width: wDip, height: hDip });
      const showPayload = { theme: payload.theme, panels };
      if (ctx.menuWinReady) sendMenuShow(ctx, showPayload);
      else ctx.menuWinPending = showPayload;
      win.showInactive();
      // 0.10-A 卡2：菜单窗打开时压在中央提示框之上
      raiseMenuAboveChrome(ctx);
      const wNow = win.getBounds();
      writeRenderLog(`MENUOPEN ok=1 host=${ctx.id} type=${modeTag} win=${wNow.x},${wNow.y},${wNow.width},${wNow.height} union=${Math.round(u.x)},${Math.round(u.y)},${Math.round(u.w)},${Math.round(u.h)}`
        + (geoExtra ? ` anchor=${Math.round(geoExtra.anchor.x)},${Math.round(geoExtra.anchor.y)},${Math.round(geoExtra.anchor.w)},${Math.round(geoExtra.anchor.h)}`
          + ` vp=${Math.round(geoExtra.vp.x)},${Math.round(geoExtra.vp.y)},${Math.round(geoExtra.vp.w)},${Math.round(geoExtra.vp.h)}`
          + ` vflip=${geoExtra.vFlip}`
          + ` menu=${Math.round(geoExtra.menuRect.x)},${Math.round(geoExtra.menuRect.y)},${Math.round(geoExtra.menuRect.w)},${Math.round(geoExtra.menuRect.h)}`
          + (geoExtra.sub ? ` sub=${Math.round(geoExtra.sub.x)},${Math.round(geoExtra.sub.y)},${Math.round(geoExtra.sub.w)},${Math.round(geoExtra.sub.h)} subflip=${geoExtra.sub.flip}` : ' sub=none')
            : ''));
      return { ok: true, geo: { union: u, window: { x: xDip, y: yDip, w: wDip, h: hDip }, panels, extra: geoExtra } };
    } catch (err) {
      appLog('ERROR', `menu:open 失败: ${err.message}`);
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('menu:close', (event) => { hideMenuWindow(ctxOfEvent(event)); return { ok: true }; });

  /* 0.10 卡4：宿主窗口 → 主进程 → 本宿主菜单窗的“只更新内容”通道（帧明细数值 / 右键面板内容回显）。 */
  ipcMain.on('menu:update', (event, p) => {
    const ctx = ctxOfEvent(event);
    if (!ctx || !hostAlive(ctx) || !p) return;
    const mw = ctx.menuWin;
    if (!mw || mw.isDestroyed() || !mw.isVisible()) return;
    hostMenuSend(ctx, 'menu:update', p);
  });

  /* 0.10 卡4：全屏浮层窗状态栏上的点击/右键：
     chrome 页坐标（1:1 DIP，相对该宿主的 chromeWin 左上）→ 该宿主窗 CSS 坐标（与 menu:open 的 union 同一口径）。 */
  ipcMain.on('chrome:stat-menu', (event, p) => {
    const ctx = ctxOfEvent(event);
    if (!hostAlive(ctx) || !p) return;
    noteOwnWindowInput('chrome-stat-click');   // 0.10 卡9：浮层状态栏点击/右键 → 立即复核
    const w = ctx.win;
    const zf = w.webContents.getZoomFactor() || 1;
    const cb = w.getContentBounds();
    const cw = (ctx.chromeWin && !ctx.chromeWin.isDestroyed()) ? ctx.chromeWin.getBounds() : cb;
    const r = p.rect || { x: 0, y: 0, w: 0, h: 0 };
    const rect = {
      x: (cw.x + Number(r.x || 0) - cb.x) / zf,
      y: (cw.y + Number(r.y || 0) - cb.y) / zf,
      w: Number(r.w || 0) / zf,
      h: Number(r.h || 0) / zf
    };
    hostSend(ctx, 'chrome:stat-menu', { kind: p.kind, key: p.key, rect });
  });

  // 菜单窗 → 本宿主窗口：点击动作 / 控件改值（宿主窗口在原元素上 click()/派发事件复用逻辑）
  ipcMain.on('menu:action', (event, p) => {
    const ctx = ctxOfEvent(event);
    if (!hostAlive(ctx)) return;
    noteOwnWindowInput('menu-action');   // 0.10 卡9：菜单窗点击 → 立即复核
    hostSend(ctx, 'menu:action', p);
  });
  ipcMain.on('menu:control', (event, p) => {
    const ctx = ctxOfEvent(event);
    if (!hostAlive(ctx)) return;
    noteOwnWindowInput('menu-control');  // 0.10 卡9：菜单窗控件变更 → 立即复核
    hostSend(ctx, 'menu:control', p);
  });
  // 菜单窗里鼠标移出二级菜单：通知本宿主窗口收起 S.menu2（不关闭整个菜单窗）
  ipcMain.on('menu:hover-leave', (event) => {
    const ctx = ctxOfEvent(event);
    if (!hostAlive(ctx)) return;
    hostSend(ctx, 'menu:hover-leave');
  });
  // 菜单窗里按 Esc / 点空白：收起并通知本宿主窗口清菜单状态
  ipcMain.on('menu:close-request', (event) => {
    const ctx = ctxOfEvent(event);
    if (!ctx) return;
    hideMenuWindow(ctx);
    // 0.13-1：菜单窗 Esc/点空白收起 = 菜单窗销毁语义，主进程立刻恢复输入闸（原因 destroy）
    menuGateReleaseForCtx(ctx, 'destroy');
    hostSend(ctx, 'menu:closed');
  });
  ipcMain.on('menu:ready', (event) => {
    const ctx = ctxOfEvent(event);
    if (!ctx || !hostAlive(ctx)) return;
    ctx.menuWinReady = true;
    if (ctx.menuWinPending) {
      const p = ctx.menuWinPending;
      ctx.menuWinPending = null;
      sendMenuShow(ctx, p);
    }
  });

  /* ---------- 0.2-14：界面缩放（页面只报百分比，这里改缩放比 + 客户区） ---------- */
  ipcMain.handle('ui:set-scale', (event, payload) => {
    const raw = payload && typeof payload === 'object' ? payload.scale : payload;
    return applyUiScale(raw, 'slider', ctxOfEvent(event));
  });

  ipcMain.handle('ui:get-scale', (event) => {
    const ctx = ctxOfEvent(event);
    if (!hostAlive(ctx)) return { scale: clampUiScale(UI_SCALE_MIN), base: { width: UI_BASE_W, height: UI_BASE_H }, content: null, avail: uiScaleAvail(screen.getPrimaryDisplay()), tiers: UI_SCALE_TIERS.slice() };
    const w = ctx.win;
    const d = screen.getDisplayMatching(w.getBounds());
    const avail = uiScaleAvail(d);
    return {
      scale: ctx.uiScale,
      base: { width: UI_BASE_W, height: UI_BASE_H },
      content: w.getContentSize(),
      contentBounds: w.getContentBounds(),
      windowBounds: w.getBounds(),
      display: d ? { id: d.id, workArea: d.workArea, bounds: d.bounds, scaleFactor: d.scaleFactor } : null,
      maximized: w.isMaximized(),
      // 0.2-15：这一屏能装下哪几档，界面据此把装不下的档标灰
      avail,
      tiers: UI_SCALE_TIERS.slice(),
      maxAvail: maxAvailScale(avail)
    };
  });

  /* ---------- T05 阶段 C：串流画面挂进卡片 ---------- */
  ipcMain.handle('render:mount', async (event, opts = {}) => {
    const ctx = ctxOfEvent(event);
    if (!hostAlive(ctx)) return { ok: false, error: 'host window is gone' };
    const rawKey = opts.key || 'default';
    const o = { ...opts, key: keyForCtx(ctx, rawKey), rawKey };
    reconnectClosedKeys.delete(o.key); // 0.11-F 卡7：显式重新挂载这一路，解除关标签时的封锁
    return doMount(o);
  });

  /* 0.7-E：会话浮层/设备页/设置页改画质后的真生效入口。 */
  ipcMain.handle('render:quality-apply', async (event, payload = {}) => {
    const ctx = ctxOfEvent(event);
    if (!hostAlive(ctx)) return { ok: false, error: 'host window is gone' };
    const p = payload || {};
    const rawKey = String(p.key || (p.opts && p.opts.key) || 'default');
    return scheduleQualityApply({ ...p, key: keyForCtx(ctx, rawKey), rawKey });
  });

  /* 0.11-B 卡3 / 0.11-G 卡8：按会话隐藏/恢复的码率切换，只走既有 applyHostBitrate（主机 /bitrate 配对 mTLS）。
   * 隐藏 → HIDE_KBPS（四档实测得出的干净最低档，见 HIDE_TIERS）；恢复可见 → 进隐藏前原码率（优先从会话 opts.bitrate 取回）。
   * 0.11-G：/bitrate 的 clientname 只用 core 回报的本次 /launch 实际值（sess.launchClientName）；
   * 取不到就 fail reason=no_client_name，绝不拿设备名/显示名/型号去拼。
   * 失败不回退重连（不 remount、不 stopSession）：按原码率继续，写一行失败原因；不阻塞渲染层切回。
   * 日志：SESSHIDE 固定格式 + 既有 QUALITY ... via=bitrate_api ... session_kept=1 口径。 */
  ipcMain.handle('render:session-bitrate', async (event, payload = {}) => {
    const ctx = ctxOfEvent(event);
    const p = payload && typeof payload === 'object' ? payload : {};
    const rawKey = String(p.key || 'default');
    const action = p.action === 'show' ? 'show' : (p.action === 'rehide' ? 'rehide' : 'hide');
    if (!hostAlive(ctx)) return { ok: false, reason: 'host_gone' };
    const key = keyForCtx(ctx, rawKey);
    const t0 = Date.now();
    const writeQ = (line) => { writeRenderLog(line); appLog('INFO', line); };
    const logHide = (fields) => writeQ(`SESSHIDE key=${key} ${fields}`);
    const sess = sessions.get(key);
    const oldPid = (sess && sess.proc && sess.proc.pid) || 0;
    /* 0.11-E 卡6：隐藏压档/恢复可见只更新「可见性」标记并重挑发声会话（audiosink 0|1），
       绝不关通道、不重开会话音频、不动 muted。 */
    if (sess) {
      if (action === 'hide' || action === 'rehide') {
        sess.hidden = true;
        if (!sess.audioHidden) { sess.audioHidden = true; audioNoteVisibility(sess); }
      } else {
        sess.hidden = false;
        sess.audioHidden = false;
        sess.audioVisibleAt = Date.now();
        audioNoteVisibility(sess);
      }
    }
    const prevOpt = Math.round(Number(sess && sess.opts && sess.opts.bitrate) || 0);
    /* 0.11-C 卡4（收卡3遗留1）：action=rehide = 隐藏态下自动重连回来后的二次压档。
       自动重连沿用了重连前的码率（core 按原码率挂上），这里把它再压回 HIDE_KBPS，日志带 why=reconnect。 */
    if (action === 'hide' || action === 'rehide') {
      const isRehide = action === 'rehide';
      const prev = prevOpt > 0 ? prevOpt : Math.round(Number(p.prevBps) || 0);
      const kbps = HIDE_KBPS;
      const hideTag = isRehide ? 'action=rehide' : 'action=hide';
      const whyTag = isRehide ? ' why=reconnect' : '';
      if (!sess) {
        writeQ(`QUALITY apply key=${key} type=bps old=${prev} new=${kbps} source=sesshide priority=- via=bitrate_api result=no_active_session kbps=${kbps} fallback=none note=无活动会话，保持原状`);
        logHide(`${hideTag} bps=${kbps} prev=${prev} hidden=1${whyTag} clientname="" api=fail reason=no_active_session`);
        return { ok: false, reason: 'no_active_session', prev, kbps };
      }
      sess.hideLastVisibleBps = prev;   // 每次隐藏都重新快照进隐藏前的可见码率
      const host = String((sess.opts && sess.opts.host) || process.env.SML_STREAM_HOST || '');
      const clientName = String(sess.launchClientName || '').trim();
      const base = `QUALITY apply key=${key} type=bps old=${prev} new=${kbps} source=sesshide priority=- via=bitrate_api`;
      if (!clientName) {
        writeQ(`${base} result=fail kbps=${kbps} clientname="" http=0 xml=0 root.bitrate=0 old_pid=${oldPid} session_kept=1 fallback=none reason=no_client_name note=core 未回报 /launch clientname，不猜名字、不重连`);
        logHide(`${hideTag} bps=${kbps} prev=${prev} hidden=1${whyTag} clientname="" api=fail reason=no_client_name`);
        return { ok: false, reason: 'no_client_name', prev, kbps, clientName: '' };
      }
      const r = await applyHostBitrate(host, clientName, kbps);
      if (r.ok) {
        writeQ(`${base} result=ok kbps=${kbps} clientname=${JSON.stringify(clientName)} http=200 root.bitrate=1 old_pid=${oldPid} session_kept=1 elapsed_ms=${Date.now() - t0} note=会话内即时生效，未重连`);
        logHide(`${hideTag} bps=${kbps} prev=${prev} hidden=1${whyTag} clientname=${JSON.stringify(clientName)} api=ok`);
        return { ok: true, prev, kbps, clientName };
      }
      const why = String(r.reason || 'fail').replace(/\s+/g, ' ');
      writeQ(`${base} result=fail kbps=${kbps} clientname=${JSON.stringify(clientName)} http=${r.http || 0} xml=${r.xmlStatus || 0} root.bitrate=${r.rootBitrate || 0} old_pid=${oldPid} session_kept=1 fallback=none reason=${why.slice(0, 160)} note=会话内改码率失败，保持原码率，未重连`);
      logHide(`${hideTag} bps=${kbps} prev=${prev} hidden=1${whyTag} clientname=${JSON.stringify(clientName)} api=fail reason=${why.slice(0, 160)}`);
      return { ok: false, reason: why, prev, kbps, clientName };
    }
    // show：恢复可见 → 回进隐藏前原码率（优先会话自己记的快照，其次会话 opts.bitrate）
    const restoreFromSess = Number(sess && sess.hideLastVisibleBps) > 0 ? Math.round(Number(sess.hideLastVisibleBps)) : 0;
    const restoreBps = restoreFromSess > 0 ? restoreFromSess : (prevOpt > 0 ? prevOpt : Math.round(Number(p.bps) || 0));
    if (!sess) {
      logHide(`action=show bps=${restoreBps} prev=${HIDE_KBPS} hidden=0 api=fail reason=no_active_session`);
      return { ok: false, reason: 'no_active_session', bps: restoreBps };
    }
    if (restoreBps <= 0) {
      writeQ(`QUALITY apply key=${key} type=bps old=${HIDE_KBPS} new=0 source=sesshide priority=- via=bitrate_api result=fail kbps=0 old_pid=${oldPid} session_kept=1 fallback=none reason=no_prev_bps note=取不到进隐藏前原码率，保持原状，未重连`);
      logHide(`action=show bps=0 prev=${HIDE_KBPS} hidden=0 api=fail reason=no_prev_bps`);
      return { ok: false, reason: 'no_prev_bps', bps: 0 };
    }
    const host = String((sess.opts && sess.opts.host) || process.env.SML_STREAM_HOST || '');
    const clientName = String(sess.launchClientName || '').trim();
    const base = `QUALITY apply key=${key} type=bps old=${HIDE_KBPS} new=${restoreBps} source=sesshide priority=- via=bitrate_api`;
    if (!clientName) {
      writeQ(`${base} result=fail kbps=${restoreBps} clientname="" http=0 xml=0 root.bitrate=0 old_pid=${oldPid} session_kept=1 fallback=none reason=no_client_name note=core 未回报 /launch clientname，不猜名字、未重连`);
      logHide(`action=show bps=${restoreBps} prev=${HIDE_KBPS} hidden=0 api=fail reason=no_client_name`);
      return { ok: false, reason: 'no_client_name', bps: restoreBps, clientName: '' };
    }
    const r = await applyHostBitrate(host, clientName, restoreBps);
    if (r.ok) {
      const autoNote = (sess.bpsAuto || p.auto) ? '（自动档恢复为进隐藏前自动选档值）' : '';
      writeQ(`${base} result=ok kbps=${restoreBps} clientname=${JSON.stringify(clientName)} http=200 root.bitrate=1 old_pid=${oldPid} session_kept=1 elapsed_ms=${Date.now() - t0} note=会话内即时生效，未重连${autoNote}`);
      logHide(`action=show bps=${restoreBps} prev=${HIDE_KBPS} hidden=0 api=ok`);
      sess.hideLastVisibleBps = 0;
      return { ok: true, bps: restoreBps, clientName };
    }
    const why = String(r.reason || 'fail').replace(/\s+/g, ' ');
    writeQ(`${base} result=fail kbps=${restoreBps} clientname=${JSON.stringify(clientName)} http=${r.http || 0} xml=${r.xmlStatus || 0} root.bitrate=${r.rootBitrate || 0} old_pid=${oldPid} session_kept=1 fallback=none reason=${why.slice(0, 160)} note=会话内改码率失败，保持原码率，未重连`);
    logHide(`action=show bps=${restoreBps} prev=${HIDE_KBPS} hidden=0 api=fail reason=${why.slice(0, 160)}`);
    return { ok: false, reason: why, bps: restoreBps, clientName };
  });

  /** 0.7-C C4：虚拟屏能力状态从旧 /sml/vdd/status 改为读被控端 /displays（配对 mTLS）的 vdd 字段。
   *  每次调用现读，主进程不缓存、不把一次失败记死（界面只做短 TTL 去抖，每次连接 mount 还会再读一次）。 */
  ipcMain.handle('vdd:status', async (_event, payload = {}) => {
    const host = (payload && payload.host) || process.env.SML_STREAM_HOST || '';
    return hostVddCapability(host);
  });

  /** 0.7-C：设备详情页/跟随/能力共用的被控端 /displays 原始读数（配对 mTLS）。
   *  返回 { reached, ok, displays:[{deviceId,displayName,friendlyName,isPrimary,currentMode,...}], vdd, error, code }。 */
  ipcMain.handle('peer:displays', async (_event, payload = {}) => {
    const host = (payload && payload.host) || '';
    return fetchPeerDisplays(host);
  });

  /** 0.12 卡2：查某块被控端屏的全部显示模式（配对 mTLS GET /display-modes?device_id=）。
   *  入参 { host, devId, displayId }；出参 { ok, source:'host'|'fallback', displayName, modes:[{width,height,refresh_hz}], error }。
   *  任何失败在主进程回退为 /displays 该屏 current_mode 单条（source='fallback'），不向界面抛异常、不弹窗。 */
  ipcMain.handle('host:display-modes', async (_event, payload = {}) => {
    try {
      return await fetchPeerDisplayModes({
        host: (payload && (payload.host || process.env.SML_STREAM_HOST)) || '',
        devId: (payload && payload.devId) || '',
        displayId: (payload && (payload.displayId || payload.deviceId)) || ''
      });
    } catch (e) {
      return { ok: false, source: 'fallback', displayName: '', modes: [], error: String((e && e.message) || e) };
    }
  });

  /** 0.6.3-C1.5：设置页「本机虚拟屏」节用的只读查询（HKLM\SOFTWARE\SunMoonLink\Vdd，64 位视图）。
   *  只读 DeviceInstanceId / Source / Stage 三个字段，不写注册表、不改设备、不做长缓存。
   *  返回 { ok:true, present:true|false, source:'external'|'ours'|'', deviceInstanceId:'', stage:'' }；
   *  键不存在 → present:false；reg 执行失败 → { ok:false, reason }（不向页面抛异常）。 */
  const VDD_HOST_RECORD_KEY = 'HKLM\\SOFTWARE\\SunMoonLink\\Vdd';
  ipcMain.handle('vdd:host-record', async () => {
    const absent = { ok: true, present: false, source: '', deviceInstanceId: '', stage: '' };
    try {
      const regExe = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'reg.exe');
      const r = await new Promise((resolve) => {
        let out = '', err = '', done = false, timer = null, child = null;
        const finish = (v) => { if (done) return; done = true; if (timer) clearTimeout(timer); resolve(v); };
        try {
          child = spawn(regExe, ['query', VDD_HOST_RECORD_KEY, '/reg:64'], { windowsHide: true });
        } catch (e) {
          finish({ status: -1, out, err: String((e && e.message) || e) });
          return;
        }
        timer = setTimeout(() => { try { child.kill(); } catch (_) {} finish({ status: -2, out, err: err || 'reg query timeout' }); }, 5000);
        child.stdout.on('data', (d) => { out += d.toString('utf8'); });
        child.stderr.on('data', (d) => { err += d.toString('utf8'); });
        child.on('error', (e) => finish({ status: -1, out, err: String((e && e.message) || e) }));
        child.on('close', (code) => finish({ status: code, out, err }));
      });
      if (r.status === 1) return absent;   // reg query 退出码 1 = 找不到这个键（未登记）
      if (r.status !== 0) {
        const detail = String(r.err || r.out || '').trim().split(/\r?\n/).filter(Boolean).join(' | ');
        return { ok: false, reason: detail || ('reg.exe 退出码 ' + r.status) };
      }
      const vals = {};
      for (const line of String(r.out).split(/\r?\n/)) {
        const m = /^\s+(\S.*?)\s+(REG_[A-Z_]+)\s*(.*)$/.exec(line);
        if (m) vals[m[1].trim().toLowerCase()] = m[3].trim();
      }
      return {
        ok: true,
        present: true,
        source: (vals['source'] || '').toLowerCase() === 'external' ? 'external' : 'ours',
        deviceInstanceId: vals['deviceinstanceid'] || '',
        stage: vals['stage'] || ''
      };
    } catch (e) {
      return { ok: false, reason: String((e && e.message) || e) };
    }
  });

  /* 0.7-C C5：vdd:restore-host-display（旧 /sml/vdd/restore）与 vdd:clear-manual（旧 /sml/vdd/clear-manual）
     两条 IPC 随旧路由退场一起移除：显示还原由主机官方 session 收尾负责，旧人工标记机制已不存在。 */

  /** 手动重连：统一走 reconnectSession（自动流程复用同一函数，不复制两份）。
   *  手动点击会先取消正在跑的自动计时器，避免两个流程同时挂会话。 */
  ipcMain.handle('render:reconnect', async (event, payload = {}) => {
    const ctx = ctxOfEvent(event);
    if (!hostAlive(ctx)) return { ok: false, error: 'host window is gone' };
    const key = keyForCtx(ctx, (payload && payload.key) || 'default');
    reconnectClosedKeys.delete(key); // 0.11-F 卡7：用户手动重连=显式要重来，解除关标签时的封锁
    return reconnectSession(key, payload, { manual: true });
  });

  /** 重连中界面点「取消」：停掉自动退避计时器（正在飞的尝试回来后自行停手）。 */
  ipcMain.handle('render:reconnect-cancel', (event, payload = {}) => {
    const ctx = ctxOfEvent(event);
    if (!hostAlive(ctx)) return { ok: false };
    const key = keyForCtx(ctx, (payload && payload.key) || 'default');
    const was = cancelAutoReconnect(key);
    if (was) reconnectClosedKeys.add(key); // 0.11-F 卡7：点了取消就封住这一路，别再被残留信号重新拉起
    return { ok: was };
  });

  /** 0.11-F 卡7：挂载期间登记「这一路正在挂」（还没 sessions.set），hostSessionCount 会把它算上。 */
  async function doMount(opts = {}, attempt = 0) {
    const mk = opts.key || 'default';
    const token = { host: String(opts.host || process.env.SML_STREAM_HOST || '').trim() };
    mountingHostByKey.set(mk, token);
    try {
      return await doMountBody(opts, attempt);
    } finally {
      if (mountingHostByKey.get(mk) === token) mountingHostByKey.delete(mk);
    }
  }

  async function doMountBody(opts = {}, attempt = 0) {
    const key = opts.key || 'default';
    const ctx = ctxOfKey(key);
    if (!hostAlive(ctx)) return { ok: false, error: 'host window is gone' };
    const w = ctx.win;
    if (!fs.existsSync(STREAM_EXE)) {
      appLog('ERROR', `render:mount 失败：smcore.exe 不存在 ${STREAM_EXE}`);
      return { ok: false, error: `smcore.exe not found: ${STREAM_EXE}` };
    }
    const host = opts.host || process.env.SML_STREAM_HOST || '';
    if (!host) {
      appLog('WARN', 'render:mount 失败：没有主机地址（SML_STREAM_HOST）');
      return { ok: false, error: '没有主机地址（SML_STREAM_HOST）' };
    }

    // 同一个 key 重复挂载才需要等上一路收尾；别的 key 各自独立，互不影响（多屏并行靠这个）。
    lastOptsByKey.set(key, { ...opts, host: String(host || '').trim() }); // 0.2-04：会话被摘掉后自动/手动重连仍有参数可用（0.11-F：host 统一记成去空格字符串，供同主机计数用）
    await stopSession(key, 'remount');
    /* 0.11-B 卡3：同一宿主里其它标签的会话不再停掉——看不见的那一路只隐藏（渲染层下发 rect 0x0 + 该路 /bitrate 压到最低档），
       smcore 进程留着，切回才能不重新握手、立刻回原位。这里只停同 key 的旧会话（上面那行 stopSession）。 */

    /* 0.7-C：一次会话最多读一次被控端 /displays（配对 mTLS），供三处共用：
       - C1 扩展虚拟屏：能力态 vdd.state 必须为 ready，再走官方 launch 参数 useVdd=1；
       - C3 跟随被控端：取 is_primary=true 屏的 current_mode（宽/高/刷新率）；
       - C1 物理屏选择：校验 displayId 是被控端当前列表里的 device_id，再走官方 launch 参数 display_name=<device_id>。
       0.7-F 起旧 /sml/vdd/*（prepare/beat/confirm/restore/clear-manual 等）客户端源码已删除，运行路径零引用。 */
    const reqMode = String(opts.mode || opts.vddMode || 'physical');
    const wantVdd = vddWanted(opts);
    const wantExclusive = reqMode === 'physlock' || reqMode === 'exclusive';
    const wantPhyslock = reqMode === 'physlock';
    /* 0.7-D-R E1/E4：官方 device_prep_e 映射（绝不误改回 0/no_operation）：
       - 3 = ensure_only_display：独占两档（physlock/exclusive；VDD 目标由主机 to_vdd_prep 映射 display_off）；
       - 4 = ensure_secondary：扩展虚拟屏（VDD 目标由主机 to_vdd_prep 映射 vdd_as_secondary，
           显式把原物理主屏放第一组、其余物理屏随后、VDD 放最后作副屏，不依赖 Windows 记住的旧拓扑）；
       - 0 = 不发参数（物理普通档沿用主机配置）。 */
    const customScreenMode = wantExclusive ? 3 : (reqMode === 'extend' ? 4 : 0);
    const followHost = opts.followHost === true || opts.followHost === 1 ||
      opts.followHost === '1' || opts.followHost === 'true';
    const followFps = opts.followFps === true || opts.followFps === 1 ||
      opts.followFps === '1' || opts.followFps === 'true';
    const wantDisplay = typeof opts.displayId === 'string' && opts.displayId.trim() !== '';
    /* 0.11-D 卡5：每次 mount 无条件读一次 /displays（每会话最多这一次），读到的数组顺序是标签
       「设备名·显示器N」编号的唯一权威来源（同一份结果仍供下面虚拟屏/跟随/物理屏校验复用）。
       读失败不在这里中断：物理普通档照旧往下挂，编号拿不到就留空（标签兜底「显示器」不带数字）。 */
    let peerDisplays = await fetchPeerDisplays(host);
    if (wantVdd) {
      /* C1/C4：官方路径 = launch 参数 useVdd=1（主机 nvhttp.cpp:241 → parsed_config.cpp:417-437 → session.cpp use_vdd），
         虚拟屏由主机会话按需创建、会话结束/断开由主机会话收尾自动销毁还原；客户端不再自己造旁路。
         0.7-D D2：独占虚拟屏 = useVdd=1 + customScreenMode=3（主机 to_vdd_prep 自动映射 display_off）。
         0.7-D-R E1：扩展虚拟屏 = useVdd=1 + customScreenMode=4（ensure_secondary → 主机 vdd_as_secondary，
         显式物理主屏 + VDD 副屏，不再靠 no_operation + Windows 记住的拓扑）。 */
      const cap = hostVddCapabilityFromDisplays(host, peerDisplays);
      writeRenderLog(`mount(${key}) VDD capability state=${cap.state || '-'} capability_version=${cap.capability_version} ok=${cap.ok} source=/displays.vdd host=${host} mode=${reqMode}`);
      appLog('INFO', `[VDD] mount(${key}) capability state=${cap.state || '-'} version=${cap.capability_version} ok=${cap.ok} host=${host} mode=${reqMode}`);
      if (!cap.ok) {
        const terminal = cap.reached !== false;
        writeRenderLog(`mount(${key}) 虚拟屏不可用，拒绝开始会话: state=${cap.state || '-'} error=${cap.error} terminal=${terminal}`);
        appLog('WARN', `[VDD] mount(${key}) 拒绝：state=${cap.state || '-'} ${cap.error}`);
        return { ok: false, error: cap.error, detail: cap.error, vddState: cap.state || '', terminal, code: 'vdd_unavailable', mode: reqMode, labelKind: 'virtual', dispNo: null };
      }
    }
    let resW = Number(opts.width || 0);
    let resH = Number(opts.height || 0);
    let resFps = Number(opts.fps || 0);
    if (followHost || followFps) {
      const fr = resolveFollowFromDisplaysData(peerDisplays);
      if (!fr.ok) {
        writeRenderLog(`mount(${key}) 跟随被控端失败: code=${fr.code} error=${fr.error}`);
        appLog('WARN', `[FOLLOW] mount(${key}) 失败 code=${fr.code} ${fr.error}`);
        /* 0.11-D 卡5：/displays 读失败导致跟随也失败时，同样回传兜底标签类型/空编号，
           让已有编号的标签回落到「设备名·显示器」（不保留上一次的旧编号）。 */
        return { ok: false, error: fr.error, detail: fr.error, terminal: fr.reached !== false, code: 'follow_failed', reason: fr.code, mode: opts.mode || '', labelKind: wantVdd ? 'virtual' : 'display', dispNo: null };
      }
      if (followHost) { resW = fr.width; resH = fr.height; }
      if (followFps) resFps = fr.refreshHz;
      const line = `FOLLOW source=/displays is_primary=true display=${fr.display.displayName || '-'} device_id=${fr.display.deviceId || '-'} mode=${fr.width}x${fr.height}@${fr.refreshHz} max_fps=${fr.maxFps === null ? 'null' : fr.maxFps} needRes=${followHost} needFps=${followFps}`;
      writeRenderLog(`mount(${key}) ${line}`);
      appLog('INFO', `[FOLLOW] mount(${key}) ${line}`);
    }
    let displayId = '';
    if (wantDisplay) {
      displayId = String(opts.displayId).trim();
      const found = (peerDisplays && peerDisplays.ok)
        ? peerDisplays.displays.find((x) => x.deviceId && x.deviceId.toLowerCase() === displayId.toLowerCase())
        : null;
      if (!found) {
        const why = (peerDisplays && !peerDisplays.ok)
          ? peerDisplays.error
          : `所选显示器不在被控端当前显示器列表中（display_id=${displayId}）`;
        writeRenderLog(`mount(${key}) 显示器选择失败: ${why}`);
        return { ok: false, error: why, detail: why, terminal: !(peerDisplays && peerDisplays.reached === false), code: 'display_not_found', labelKind: 'display', dispNo: null };
      }
      displayId = found.deviceId;
      writeRenderLog(`mount(${key}) DISPLAY target source=/displays device_id=${displayId} display=${found.displayName || '-'} is_primary=${found.isPrimary ? 1 : 0} mode=${reqMode}`);
    }
    /* 0.7-D D1：独占物理屏 —— 未指定/未选中时按被控端当前主屏（isPrimary=true）取；没有可用物理屏明确报错，不静默换档。 */
    if (wantPhyslock && !displayId) {
      if (!peerDisplays || !peerDisplays.ok) {
        const why = `读取被控端显示器列表失败：${(peerDisplays && peerDisplays.error) || '未知原因'}`;
        writeRenderLog(`mount(${key}) 独占物理屏失败: ${why}`);
        return { ok: false, error: why, detail: why, terminal: !(peerDisplays && peerDisplays.reached === false), code: 'display_not_found', mode: reqMode, labelKind: 'display', dispNo: null };
      }
      const list = (peerDisplays.displays || []).filter((x) => x && x.deviceId);
      const pick = list.find((x) => x.isPrimary === true) || list[0];
      if (!pick) {
        const why = '被控端没有可用物理屏，无法使用独占物理屏';
        writeRenderLog(`mount(${key}) 独占物理屏失败: ${why}`);
        return { ok: false, error: why, detail: why, terminal: true, code: 'no_physical_display', mode: reqMode, labelKind: 'display', dispNo: null };
      }
      displayId = pick.deviceId;
      writeRenderLog(`mount(${key}) DISPLAY target source=/displays device_id=${displayId} display=${pick.displayName || '-'} is_primary=${pick.isPrimary ? 1 : 0} mode=${reqMode} fallback=primary_or_first`);
    }
    if (wantVdd && displayId) {
      /* 0.7-D：独占/扩展虚拟屏只走 useVdd=1，不带物理屏 display_name。 */
      writeRenderLog(`mount(${key}) ignore displayId=${displayId} for mode=${reqMode} (VDD target)`);
      displayId = '';
    }
    /* 0.12 卡2：每次连上都重读一次真实显示模式并覆盖缓存（缓存只在读不到时兜底；不阻塞挂载、失败静默）。 */
    if (displayId && !wantVdd) {
      try {
        const devKey = String(opts.devId || '').trim();
        fetchPeerDisplayModes({ host, devId: devKey, displayId }).catch(() => {});
      } catch (_) { /* 预读失败不影响挂载 */ }
    }
    /* 0.11-D 卡5：标签命名「设备名·显示器N」的编号在这里定死（落进会话状态并回传渲染层）：
       - 虚拟屏会话（extend/exclusive，这一路就是 vdd 屏）→ kind=virtual，标签「设备名·虚拟屏」；
       - 物理屏会话 → 按本次 mount 读到的 /displays 数组顺序，deviceId 的下标 +1 就是 N；
         读失败或顺序里找不到该屏 → dispNo=null（不伪造编号，渲染层兜底「设备名·显示器」不带数字）。
       渲染层不参与编号计算：不自己重排、不看名字里有没有数字。 */
    const dispOrder = (peerDisplays && peerDisplays.ok && Array.isArray(peerDisplays.displays))
      ? peerDisplays.displays.map((x) => String((x && x.deviceId) || '')) : [];
    let labelKind = 'display';
    let dispNo = null;
    if (wantVdd) {
      labelKind = 'virtual';
    } else if (displayId) {
      const j = dispOrder.findIndex((id) => id && id.toLowerCase() === displayId.toLowerCase());
      if (j >= 0) dispNo = j + 1;
    }
    const dispWhy = (peerDisplays && peerDisplays.ok)
      ? (displayId && dispNo === null ? 'display_not_in_order' : '')
      : String((peerDisplays && (peerDisplays.code || peerDisplays.error)) || 'displays_failed').replace(/\s+/g, '_').slice(0, 120);
    writeRenderLog(`TAGNAME key=${key} kind=${labelKind} no=${dispNo === null ? '-' : dispNo} display_id=${displayId || '-'} host=${host} displays_ok=${peerDisplays && peerDisplays.ok ? 1 : 0} count=${dispOrder.length} order=${dispOrder.join(',') || '-'}${dispWhy ? ' why=' + dispWhy : ''}`);
    writeRenderLog(`MOUNT mode=${reqMode} useVdd=${wantVdd ? 1 : 0} customScreenMode=${customScreenMode} display_id=${displayId || '-'} hdr=${opts.hdr ? 1 : 0}`);
    const hwnd = hwndToHex(w.getNativeWindowHandle());
    renderHostHwnd = hwnd;
    const slot = opts.slot || { x: 0, y: 0, w: 320, h: 180 };

    const streamPin = opts.pin || process.env.SML_STREAM_PIN || '1234';
    const args = [
      '--host', host,
      '--pin', streamPin,
      '--child-of', hwnd,
      '--slot-rect',
      `${Math.round(slot.x)},${Math.round(slot.y)},${Math.round(slot.w)},${Math.round(slot.h)}`,
      // smcore 的 --seconds 默认 180（跑基准用的），应用里必须显式关掉，
      // 否则任何一次串流都会在整整 3 分钟时被自己停掉、主机返回 FREE。
      '--seconds', '0'
    ];
    // 0.3-11: smcore 不再收 --web / --web-port。本机配对走 /api/pin + local-auth.token 自动完成，
    // 别的机器上批准仍在主机侧；这里没有任何「把账号密码递给子进程」的口子。
    const seconds = Number(opts.seconds || process.env.SML_STREAM_SECONDS || 0);
    if (seconds > 0) args.push('--seconds', String(seconds));
    // 0.3-15 验证口（默认关闭）：SML_STREAM_REPLAY=<file.264> 时让 smcore 走 --replay 离线回放，
    // 真实设备不排队抢带宽也能造出「受损率高位 / 干净」两类流。正常启动没有这个变量，一个参数都不加。
    const replayPath = process.env.SML_STREAM_REPLAY;
    if (replayPath) args.push('--replay', replayPath);
    // 回放配套：SML_STREAM_REPLAY_DROP=<N> 时每 N 个 AU 丢 1 个（core 的 --replay-drop），
    // 用来在 app 层复现「lost>0」的受损率。默认不设，正常启动一个参数都不加。
    const replayDrop = Number(process.env.SML_STREAM_REPLAY_DROP || 0);
    if (replayPath && replayDrop > 1) args.push('--replay-drop', String(Math.round(replayDrop)));
    /* 0.5-B7 取证口（默认关闭）：SML_DUMP_BACK=<dir> 且该目录存在时，让 core 每 60 帧把
       「呈现到屏幕的帧」回读成 BMP（core 的 --dump-back，参数口在 core/src/smcore_main.cpp）。
       用来分辨黑屏是在解码/格式协商侧（回读帧本身全黑）还是呈现/交换链侧（回读帧有内容而屏幕黑）。
       不设这个变量、或目录不存在 → 一个参数都不加，默认零变化。
       SML_HASH_FRAMES / SML_DUMP_CONV 由 core 自己 getenv 读，子进程继承父进程环境，
       这里不替它转参数（也不需要改代码）。 */
    const dumpBackDir = process.env.SML_DUMP_BACK;
    if (dumpBackDir && fs.existsSync(dumpBackDir)) {
      args.push('--dump-back', dumpBackDir);
      writeRenderLog(`DUMPBACK armed dir=${dumpBackDir}`);
    }

    /* T06 任务 6：界面上的「分辨率 / 帧率 / 码率 / 色彩采样 / 解码器 / HDR」原样交给 smcore。
     * 0.7-C C3：跟随被控端不再传给 core 的 FsDisplayModes 解析，改由上面 resolveFollowFromDisplaysData
     * 从被控端 /displays 的 is_primary=true 屏 current_mode 解出宽/高/刷新率后，按普通 --width/--height/--fps 下发。 */
    if (resW > 0 && resH > 0) args.push('--width', String(Math.round(resW)), '--height', String(Math.round(resH)));
    if (resFps > 0) args.push('--fps', String(Math.round(resFps)));
    /* 0.7-C C1：官方 display_device 路径 —— useVdd=1 由主机会话按需创建/销毁虚拟屏；display_name=<device_id> 指定物理屏。
       0.7-D D3 / 0.7-D-R E1/E4：--custom-screen-mode 3=ensure_only_display（physlock/exclusive 独占两档）、
       4=ensure_secondary（extend 扩展虚拟屏：显式物理主屏 + VDD 副屏）；物理普通档不带（customScreenMode=0）。
       exclusive/extend 走 VDD（useVdd=1），physlock 走物理屏（display-id）。 */
    if (wantVdd) args.push('--use-vdd', '1');
    if (displayId) args.push('--display-id', displayId);
    if (customScreenMode) args.push('--custom-screen-mode', String(customScreenMode));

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
    // 0.3-02b T02：自动档起播按历史实收中位数选档（仅起播一次，会话内不调）。
    // 手动档/自定义档 opts.bitrate>0：红线，永不介入、不封顶，原值透传。
    const manualBitrate = Number(opts.bitrate || 0);
    const bwKey = bwKeyOf(host, resW, resH, resFps);
    if (manualBitrate > 0) {
      // 0.3-15 S0.2：重连沿用上一场已选值 ≠ 用户手动选档，日志上必须能分开。
      const skipWhy = opts.bwReuse ? 'reconnect_reuse' : 'manual';
      writeRenderLog(`AUTOPICK skipped=${skipWhy} key=${key} bitrate=${manualBitrate}`);
    } else {
      const pick = pickAutoBitrate({ host, width: resW, height: resH, fps: resFps, history: loadBwHistory() });
      bitrate = pick.chosen;
      writeRenderLog(`AUTOPICK key=${pick.key} hist=${pick.hist} recvEsKbps=${pick.recvEsKbps} askedTier=${pick.askedTier} damage=${pick.damage === null ? 'na' : pick.damage.toFixed(3)} chosen=${pick.chosen} reason=${pick.reason}`);
    }
    if (bitrate > 0) args.push('--bitrate', String(Math.round(bitrate)));
    /* 0.2-23：本机记录过「AV1 解码不可用」就不再 offer AV1。
       显式选 AV1 → 直落 H.264（验收口径就是这一条）；自动 → 走 HEVC，
       主机没报 HEVC 时 core 自己会前置降到 H.264（smcore_main.cpp 已有）。
       只在这里改一次请求参数，连上之后绝不重协商、不自动降级。 */
    /* 0.3-06y：编码格式只有一条读取路径。
       权威字段是 config.codecMode（设置页「编码格式」）：auto = 按 codecOrder 顺序试；
       av1/hevc/h264 = 只请求这一种（--codec，且不带 --codec-order）。
       config.codec 是 0.2 时代的老数组，0.3-40 已把用户选择迁进 codecOrder，此后没有任何读者，
       这里也绝不读它——旧值原样留在文件里做兼容，但不再参与决策。
       会话级覆盖仍走 opts.codec（老调用方显式传的那一种）。 */
    const OK_FMT = ['av1', 'hevc', 'h264'];
    const fmt = (v) => (v === 'av1' || v === 'hevc' || v === 'h264' ? v : '');
    let codec = (opts.codec && opts.codec !== 'auto') ? fmt(String(opts.codec)) : '';
    if (!codec && configStore) {
      const c = configStore.get();
      const cm = String((c && c.codecMode) || 'auto');
      if (cm !== 'auto') codec = fmt(cm);
    }
    let codecNote = '';
    /* 0.3-40：顺序轴。会话菜单不再选格式，opts.codecOrder 就是设置页的顺序；
       顺序整串交给 core（--codec-order），由 core 按主机 /serverinfo 报的 codecModes
       挨个试、主机不支持就退下一个并写日志。只在「自动」下才会被下发。 */
    let codecOrder = Array.isArray(opts.codecOrder) ? opts.codecOrder : null;
    if (!codecOrder && configStore) {
      const c = configStore.get();
      if (c && Array.isArray(c.codecOrder)) codecOrder = c.codecOrder;
    }
    codecOrder = Array.isArray(codecOrder) ? codecOrder.filter((x) => OK_FMT.includes(x)) : [];
    // 显式单一编码 = 两条路只走一条：带上 --codec 就不许再带 --codec-order（否则 core 会按顺序降级）
    if (codec) codecOrder = [];
    const av1Bad = configStore ? configStore.get().av1_decode_unsupported === true : false;
    if (av1Bad) {
      if (codec === 'av1') {
        codec = 'h264';
        codecNote = '本机不支持 AV1 解码，已改用 H.264';
      } else if (!codec && codecOrder.length) {
        codecOrder = codecOrder.filter((x) => x !== 'av1');
        codecNote = '本机不支持 AV1 解码，已跳过 AV1';
        if (codecOrder.length === 0) {
          codec = 'h264';
          codecNote = '本机不支持 AV1 解码，顺序里只剩 AV1，改用 H.264';
        }
      }
    }
    if (codec) {
      args.push('--codec', codec);
      // 0.3-06y：单一编码模式只下发 --codec，绝不同时下发 --codec-order（core 侧同样按单一编码处理）
      writeRenderLog(`CODEC mode=single codec=${codec} src=${Array.isArray(opts.codec) ? 'session' : 'config.codecMode'}`);
    } else if (codecOrder.length) {
      args.push('--codec-order', codecOrder.join(','));
      writeRenderLog(`CODEC mode=auto order=${codecOrder.join(',')} src=${Array.isArray(opts.codecOrder) ? 'ui' : 'config'}`);
    }
    /* 0.5-B5：主机能力缓存（键=设备证书指纹）。有就带上，只在 core 读不到 codecModes 时才用；
       拿不到指纹（老设备还没补写）就不传，本场只走实时值。 */
    /* 0.5-B5：这台设备的证书指纹。设备记录里没有（老设备）时就地补写一次：
       从主机 /sml/client-cert 读它自己的 client.crt 算指纹，写进设备记录，之后每次都命中。
       拿不到就不传缓存、只走实时值——绝不用 IP 当键。 */
    let certFp = deviceCertFp(host);
    if (!certFp) {
      const pem = await fetchPeerCertPem(host);
      const fpNow = pem ? certFingerprint(pem) : '';
      if (fpNow) {
        certFp = fpNow;
        try {
          const dev = configStore && configStore.listDevices().find((d) => d && d.host === host);
          if (dev) configStore.updateDevice(dev.id, { certFp: fpNow });
        } catch { /* 补写失败不影响本次会话 */ }
        appLog('INFO', `CAPS certFp backfill host=${host} fp=${fpNow}（老设备补写，只写本机）`);
      } else {
        appLog('WARN', `CAPS certFp missing host=${host}（读不到主机 client.crt，本次不传缓存）`);
      }
    }
    const capsArgs = codecCapsArgs(host, certFp);
    if (capsArgs.length) {
      args.push(...capsArgs);
      writeRenderLog(`CAPS cache pass fp=${certFp} codecModes=${capsArgs[1]} age=${capsArgs[5]}s`);
    } else {
      writeRenderLog(`CAPS cache pass skipped reason=${certFp ? 'no_entry' : 'no_cert_fp'} host=${host}`);
    }
    // 0.3-04 解码器优先级：列表是全局设置，落盘在 config.decPriority；opts 里带了就用 opts
    // （会话级临时覆盖），否则按配置（数组顺序原样下发，不在这里排/删）。
    // 强制只在「软件解码」这种明确选项下发生，失败要由 core 明报，不许静默换后端。
    let listSrc = Array.isArray(opts.decPriority) ? opts.decPriority : null;
    if (!listSrc && configStore) {
      const c = configStore.get();
      if (c && Array.isArray(c.decPriority)) listSrc = c.decPriority;
    }
    const decPriority = Array.isArray(listSrc)
      ? listSrc.filter((d) => d === 'd3d11va' || d === 'software')
      : [];
    if (decPriority.length > 0) args.push('--decoder-priority', decPriority.join(','));
    /* 0.3-40：设置页「解码方式」两档强制（hw / sw）由界面翻成 opts.decoderForce 传进来；
       万一没带就按落盘的 opts.decMode 兜底（auto 不强制，交给 --decoder-priority 顺序）。 */
    let decForce = opts.decoderForce;
    if (!decForce && configStore) {
      const m = String((configStore.get().opts || {}).decMode || '');
      decForce = m === 'hw' ? 'd3d11va' : (m === 'sw' ? 'software' : '');
    }
    if (decForce === 'software' || decForce === 'd3d11va') {
      args.push('--decoder-force', decForce);
    }
    if (Number(opts.color) === 444) args.push('--color', '444');
    if (opts.hdr) args.push('--hdr', 'on');

    // 0.1.3-07 调试：仅当环境变量 SML_INIT_STALL 存在且为正整数时，才把 --init-stall 透传给 core；
    // 正常启动（没设变量）绝不带这个参数，避免误注入故障。
    const initStallMs = Number(process.env.SML_INIT_STALL || 0);
    if (initStallMs > 0) args.push('--init-stall', String(initStallMs));

    // 0.4-B：音频实现切换（同一安装不重装）。SML_AUDIO_IMPL=official|legacy 时原样递给 smcore；
    // 不设或非法值都不传参（smcore 默认 official）。界面与音频面板不动（面板三项留 0.4-C）。
    const audioImpl = String(process.env.SML_AUDIO_IMPL || '');
    if (audioImpl === 'official' || audioImpl === 'legacy') args.push('--audio-impl', audioImpl);

    // 0.4-C：音频面板三项（主机静音 / 音量 / 声道）→ smcore 真后端参数。
    // 界面每次挂载都随 argv 带上 audioMuteHost/audioVolume/audioChannels；万一没带就读落盘配置，再缺按默认
    //（默认 = 0.3.1 行为：主机静音开、音量 100%、立体声）。
    {
      const cAll = configStore ? configStore.get() : null;
      const cOpts = (cAll && cAll.opts) || {};
      const cTg = (cAll && cAll.tg) || {};
      const cRd = (cAll && cAll.rd) || {};
      const muteHost = (typeof opts.audioMuteHost === 'boolean') ? opts.audioMuteHost
        : (typeof cTg.muteHost === 'boolean' ? cTg.muteHost : true);
      let vol = Number(opts.audioVolume);
      if (!Number.isFinite(vol)) vol = Number(cRd.vol);
      if (!Number.isFinite(vol)) vol = 100;
      vol = Math.max(0, Math.min(100, Math.round(vol)));
      const chLabel = typeof opts.audioChannels === 'string' ? opts.audioChannels : String(cOpts.aChannels || '');
      let ch = chLabel === '5.1' ? '5.1' : (chLabel === '7.1' ? '7.1' : 'stereo');
      // 声道能力回落：只有探测明确判不支持（result=fail 或 cap=no）才回落 stereo；
      // 探测不到 / 没结果不拦（和界面置灰同一口径：探测不到不置灰）。回落写 app 日志留痕。
      if (ch !== 'stereo') {
        const key = ch === '5.1' ? 'surround51' : 'surround71';
        const caps = audioCapsCache;
        const tier = caps && caps.ok && caps.tiers ? caps.tiers[key] : null;
        if (tier && (tier.result === 'fail' || tier.cap === 'no')) {
          appLog('INFO', `render:mount 声道 ${ch} 本机默认播放设备不支持（mixCh=${caps.mixCh} result=${tier.result} cap=${tier.cap}），回落立体声`);
          ch = 'stereo';
        }
      }
      args.push('--mute-host', muteHost ? 'on' : 'off');
      args.push('--volume', String(vol));
      args.push('--audio-channels', ch);
    }

    // 0.11-E 卡6：删掉「有别的会话就 --no-audio」的互斥——每路会话都正常协商音频、都开渲染器。
    // 叠音不靠关会话音频解决，靠设备级音频通道 + 本机音源路由（stdin audiosink 0|1）解决。
    const noAudio = false;
    const audioDevId = audioDevIdForSession(opts, host);

    // 0.6.3-A3：释放鼠标 / 停流键位（设置页同一份字符串，改键不重连由 render 侧 stdin 热更新）。
    // 清空/缺省时回落出厂默认，和界面 normHotkey 的默认值保持一致。
    {
      const cAllHk = configStore ? configStore.get() : null;
      const cOptsHk = (cAllHk && cAllHk.opts) || {};
      const keyReleaseVal = String((opts && opts.keyRelease) || cOptsHk.keyRelease || 'Ctrl + Alt + Enter');
      const keyStopVal = String((opts && opts.keyStop) || cOptsHk.keyStop || 'Ctrl + Alt + Shift + Q');
      args.push('--key-release', keyReleaseVal, '--key-stop', keyStopVal);
      writeRenderLog(`HOTKEY key-release="${keyReleaseVal}" key-stop="${keyStopVal}"`);
    }

    // 0.11-F 卡7：本会话收尾不发 /cancel（主机 /cancel 是整机取消，同主机还有会话时会一起踢掉）。
    // /cancel 由主进程按「同主机活动会话计数」统一发：smcore --release（见 releaseHostNow / maybeReleaseHost）。
    args.push('--no-cancel-on-exit');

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
      rawKey: opts.rawKey || wireKey(key),
      ctx,                // 0.11 卡2：本会话所属宿主窗口（菜单/浮层/通知都只回它）
      proc,
      logPath,
      logFd,
      logBytes: 0,
      logTruncated: false,
      hudBuf: '',
      hud: { mouse: false, keyboard: false, released: false, mode: '' },
      lockState: false,
      statusTimer: null,
      // 0.13-1：菜单停发状态机（见 menuGateHold / menuGateRelease）
      menuGateOn: false,
      menuGateTimer: null,
      lastStatusJSON: '',
      stopReason: null, // 0.2-04：主动停会话时由 stopSession 打 user/reconnect
      userStopEvt: false, // 0.6.3-A3：收到 core 的 EVT user-stop（用户按停流键），绝不允许自动重连
      readyPromise: null, // 自动重连单次尝试等首帧；手动重连不竞速
      readyResolve: null,
      readyReject: null,
      readySeen: false,   // 0.2-23：日志里已经出现「就绪：第 1 帧已解码」
      av1Armed: false,    // 0.2-23：日志里出现过「协商结果 … AV1」
      av1Timer: null,     // 0.2-23：5 秒内没出首帧 → 判解码不可用
      codecNote,          // 0.2-23：参数被替换时给界面的一句说明
      certFp,             // 0.5-B5：这台设备的证书指纹（hostCaps 的键；空=没指纹）
      bwKey,              // 0.3-02b T02：本路历史分 key（被控IP+分辨率+帧率）
      vstats: [],         // 0.3-02b T01：本路 VSTAT 行，退出时聚合落历史
      vstatStartAt: Date.now(), // 0.3-04 第三刀：第一窗的起点（量首窗时长用，判半窗）
      bpsAuto: !(Number(opts.bitrate || 0) > 0), // 0.11-B 卡3：本路是否自动档（隐藏/恢复只临时改主机 /bitrate，不改写自动档口径）
      hideLastVisibleBps: 0,   // 0.11-B 卡3：进隐藏前的可见码率快照（恢复可见时按它还原）
      launchClientName: '',    // 0.11-G 卡8：core 回报的本次 /launch 实际 clientname（/bitrate 只认它，不猜）
      hidden: false,           // 0.11-G 卡8：隐藏态（hide/rehide=true，show=false）；隐藏期不写自动档历史
      labelKind,          // 0.11-D 卡5：标签类型 display|virtual（虚拟屏看这一路是不是 vdd 屏，不看名字）
      dispNo,             // 0.11-D 卡5：显示器编号 = 本次 mount /displays 顺序下标+1；读不到为 null（兜底不带数字）
      dispOrder,          // 0.11-D 卡5：本次 mount 读到的被控端显示器 deviceId 顺序（权威顺序留档）
      /* 0.11-E 卡6：设备级音频通道成员字段（通道挂在 main 的 audioChannels，按设备记录 id）。
         audioHidden/audioRectVisible 只用来挑「可见/正在看」的发声会话，不挂通道生命周期。 */
      devId: audioDevId,
      audioDevId,
      audioHidden: false,
      audioRectVisible: undefined,
      audioVisibleAt: Date.now(),
      audioJoinAt: Date.now(),
      audioSinkApplied: null,
      audioLeft: false,
      opts: { ...opts, host: String(host || '').trim(), devId: audioDevId, bitrate: bitrate || opts.bitrate, noAudio, share }
    };
    sess.readyPromise = new Promise((resolve, reject) => {
      sess.readyResolve = resolve;
      sess.readyReject = reject;
    });
    sess.readyPromise.catch(() => { /* 手动重连/未竞速时避免 unhandledRejection */ });
    sessions.set(key, sess);
    audioChannelJoin(sess);   // 0.11-E 卡6：挂进设备级音频通道（无通道 open / 已有 join），muted 继承设备状态
    writeInputPrefs(sess);
    sessionProcs.add(proc); // 0.3-48：退出收尾的杀进程名单（见 forceQuit）
    proc.once('exit', () => sessionProcs.delete(proc));

    appLog('INFO', `render:mount 拉起 key=${key} pid=${proc.pid} args=${args.join(' ')}`, [streamPin]);

    proc.stdout.on('data', (d) => {
      writeCoreChunk(sess, logFd, d, streamPin);
      // smcore 只在状态变化时打一行 "hud mouse=1 keyboard=0"：
      // mouse = 光标在画面里（能操作，描边亮），keyboard = 键盘在转发（状态行单独写）。
      sess.hudBuf += d.toString('utf8');
      let nl;
      while ((nl = sess.hudBuf.indexOf('\n')) >= 0) {
        const line = sess.hudBuf.slice(0, nl).trim();
        sess.hudBuf = sess.hudBuf.slice(nl + 1);
        // 0.6.4-A：既有字段 mouse/keyboard 格式不动，行尾可追加 released=<0|1> mode=<client|host|smart>；
        // 0.6.4-B：行尾再追加 hide=<0|1>（画面内本机箭头隐藏态，全屏浮层窗据此把自身光标设为 none）。
        // 老格式（没有行尾字段）也兼容。
        const m = /^hud mouse=(\d) keyboard=(\d)(?: released=(\d) mode=(client|host|smart))?(?: hide=(\d))?$/.exec(line);
        if (m) {
          sess.hud = {
            mouse: m[1] === '1',
            keyboard: m[2] === '1',
            released: m[3] === '1',
            mode: m[4] || '',
            hide: m[5] === '1'
          };
          pushRenderHud(sess);
        }
        // 0.6-B1：画面窗把真实点击递过来 → 页面收到等价鼠标事件（页面点击计数 +1）。
        const pm = /^uipage (down|up)$/.exec(line);
        if (pm) pageClickAtCursor(sess.ctx, pm[1] === 'down');
        // 0.6.4-D：画面内左键按下 → Electron 侧 宿主窗口.focus() 把宿主窗口拿回前台
        if (/^uifocus down$/.test(line)) pageFocusHost(sess.ctx);
        // 0.10 卡9：core 上报「当前前台 HWND 变化」（只在变化时打一行，例：FG hwnd=0x000590BC）
        const fgm = /^FG hwnd=0x([0-9A-Fa-f]+)$/.exec(line);
        if (fgm) onCoreForegroundHwnd(fgm[1]);
        // 0.10 卡5：菜单闸内首击左键按下（独立整行，只服务收起置顶菜单；不碰上面任何解析）
        if (/^UIMENU down$/.test(line)) onMenuFirstDown(sess);
        // 0.6.3-A3：用户按停流键。core 先打独立结构化事件 EVT user-stop，再走退出流程；
        // 禁止用匹配日志字符串识别用户停流（日志里的键位是动态文本）。
        // 命中立即：标记用户主动停 → 取消自动重连 → stopSession（stopReasonFor 归 user）→ 留日志 → 通知页面关标签。
        if (/^EVT user-stop$/.test(line)) {
          sess.userStopEvt = true;
          cancelAutoReconnect(key);
          const stopP = stopSession(key, 'user-stopfkey');
          writeRenderLog(`user-stop(${key}) EVT user-stop 收到：按用户主动停流处理（stopReason=user，不自动重连）`);
          hostSend(sess.ctx, 'render:user-stop', { key: sess.rawKey });
          Promise.resolve(stopP).catch(() => { /* 收尾失败不影响用户主动停流语义 */ });
        }
        // 0.6-B2：核心手柄列表变化（插入/拔出/多手柄切换）实时推给界面
        if (line.startsWith('PADS ')) {
          try {
            const pads = JSON.parse(line.slice(5));
            if (pads && Array.isArray(pads.items)) {
              pushRenderPads(pads);
              writeRenderLog(`PADS update count=${pads.items.length}`);
            }
          } catch (e) { writeRenderLog(`PADS parse error: ${e && e.message}`); }
        }
        // 0.11-G 卡8：core 回报本次 /launch 实际带出去的 clientname（LAUNCHCLIENT clientname=<urlencoded>）。
        // 主机的 /bitrate 用 clientname 精确匹配会话名，隐藏压档只能拿这个值，不能拿设备卡片名去拼。
        const lcm = /^LAUNCHCLIENT clientname=(.*)$/.exec(line);
        if (lcm) {
          let cn = lcm[1].trim();
          try { cn = decodeURIComponent(cn); } catch { /* 保留原样 */ }
          sess.launchClientName = cn;
          writeRenderLog(`LAUNCHCLIENT key=${key} clientname=${JSON.stringify(cn)}`);
        }
        // 0.3-02b T01：捕获 smcore 的 VSTAT 统计行（只收集，不触发任何码率变化）。
        // 0.3-16：尾部追加了 host/dec/q 三段耗时，这里不再锚整行，只取前五个字段；
        // 否则锚定一收紧，自动档历史采集就会悄悄停摆。
        const vm = /^VSTAT recv=(\d+) req=(\d+) err=(\d+) gap=(\d+) ses=(\d+)/.exec(line);
        if (vm) {
          // 0.3-20：再把尾部的 au / fr / lost 单独抠出来（0.3-17 的 4 个字段，前缀正则不动）。
          // 选档只看 lost（真缺帧），au/fr 留档做交叉核对；老格式没有这一段时这三项就是 undefined。
          const vt = /\bau=(\d+)\s+fr=(\d+)\s+mg=(-?\d+)\s+lost=(\d+)/.exec(line);
          const row = { recv: Number(vm[1]), req: Number(vm[2]), err: Number(vm[3]), gap: Number(vm[4]), ses: Number(vm[5]) };
          if (vt) {
            row.au = Number(vt[1]);
            row.fr = Number(vt[2]);
            row.mg = Number(vt[3]);
            row.lost = Number(vt[4]);
          }
          // 0.3-15：mx 是 VSTAT 行尾新加的一个字段（合并多出来的帧数），单独抠，不动上面那条既有正则。
          const vx = /\bmx=(-?\d+)/.exec(line);
          if (vx) row.mx = Number(vx[1]);
          /* 0.10 卡4：补抠尾部耗时三元组 host=avg/p95/max（core 0.3-16 起早已输出，这里只读不改 core）。
             界面「延迟」字段取 host 的 avg（主机侧处理耗时均值，不含网络往返）；老 core 或 -1 无样本记 null。 */
          const vh = /\bhost=(-?\d+(?:\.\d+)?)(?:\/(\d+(?:\.\d+)?)\/(\d+(?:\.\d+)?))?/.exec(line);
          if (vh) {
            const hv = Number(vh[1]);
            row.hostAvg = (Number.isFinite(hv) && hv >= 0) ? hv : null;
          }
          /* 0.3-04 第三刀：到达时刻只记在主进程内存里，用来量「这一行覆盖了多长的窗口」，
             绝不写进 VSTAT 行、也不改 core 的输出格式。 */
          row.at = Date.now();
          /* 0.3-17：把 VSTAT 尾部的 收到/解码/显示/队列峰值/帧率/分辨率 抠出来，只给界面展示用。
             其中「显示」是会话内累计值，两个窗口做差才是本窗口显示了多少帧；帧率字段 core 给的是
             au 口径（到达），界面口径要的是 fr（解码出帧，见 docs/0.3-17-统计展示口径.md）。
             这些数一律不进选档、不进码率、不触发任何自动动作。 */
          const vtail = /收到=(\d+)\s+解码=(\d+)\s+显示=(\d+)\s+队列峰值=(\d+)\s+帧率=([\d.]+)\s+分辨率=(\d+)x(\d+)/.exec(line);
          const prevAt = Number(sess.lastVstatAt) || Number(sess.vstatStartAt) || 0;
          const winMs = prevAt > 0 ? row.at - prevAt : 0;
          sess.lastVstatAt = row.at;
          row.winMs = winMs > 0 ? winMs : 0;
          if (vtail) {
            row.arrFrames = Number(vtail[1]);
            row.decFrames = Number(vtail[2]);
            row.presFrames = Number(vtail[3]);
            row.queuePeak = Number(vtail[4]);
            row.fpsArrive = Number(vtail[5]);
            row.res = `${vtail[6]}x${vtail[7]}`;
            const shownBase = Number.isFinite(sess.presBase) ? sess.presBase : 0;
            row.shownWin = Math.max(0, row.presFrames - shownBase);
            sess.presBase = row.presFrames;
          }
          sess.vstats.push(row);
          // 0.3-17：界面读的那一份（最新窗口），随 render:status 一起推给界面。
          sess.frames = framesOfRow(row);
          // 0.3-15：超发提示只看这条窗口的受损率，只决定要不要提示，绝不改码率。
          noteVstatDamage(sess, row);
        }
        // 0.10 卡3：1 秒粒度界面统计行（独立于 10 秒 VSTAT：行首 VSTAT1、字段不同）。
        // 上面的 10 秒解析是 /^VSTAT recv=/（VSTAT 后必须紧跟空格），VSTAT1 行不会匹配、不会污染 frames/vstats。
        // 这里只存给状态栏帧率用，绝不进选档、码率、历史、半窗判定。
        const v1 = /^VSTAT1 win=(\d+) dec=(-?\d+) lost=(-?\d+) mg=(-?\d+) mx=(-?\d+) t=(\d+)/.exec(line);
        if (v1) {
          sess.frames1s = {
            win: Number(v1[1]),
            dec: Number(v1[2]),
            lost: Number(v1[3]),
            mg: Number(v1[4]),
            mx: Number(v1[5]),
            t: Number(v1[6]),
            at: Date.now()
          };
        }
        // 0.2-03 / 0.6.2-D2：锁定态只认 core 自己打印的行（stdin 确认 / 进入·退出锁定 / 失焦 / 5s 统计行），
        // 主进程不根据"我发过 lock"自己猜——Ctrl+Alt+Enter、切档、失焦都是 core 侧先改锁定状态。
        let locked = null;
        if (line.includes('ipc lock ->')) locked = true;
        else if (line.includes('ipc unlock ->')) locked = false;
        else if (line.includes('进入锁定 裁剪=')) locked = true;
        else if (line.includes('退出锁定（前台切换')) locked = false;
        else if (line.includes('退出锁定（')) locked = false;
        else if (line.includes('Stop() 兜底解锁')) locked = false;
        else if (/相对模式 锁定=是/.test(line)) locked = true;
        else if (/相对模式 锁定=否/.test(line)) locked = false;
        if (locked !== null && sess.lockState !== locked) {
          sess.lockState = locked;
          pushRenderHud(sess);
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
              // 0.11-F 卡7：撞忙重试也只看同主机计数——计数归零才发 /cancel；还有别的会话只重挂，绝不 /cancel
              await releaseHostIfIdle(host, key, 'busy-retry');
              await doMount({ ...opts, key }, attempt + 1);
            }, 400);
          } else if (hostAlive(sess.ctx)) {
            hostSend(sess.ctx, 'render:status', {
              key: sess.rawKey,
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
    proc.stderr.on('data', (d) => writeCoreChunk(sess, logFd, d, streamPin));

    proc.on('error', (err) => {
      writeRenderLog(`spawn error(${key}): ${err.message}`);
      appLog('ERROR', `render:mount spawn error key=${key}: ${err.message}`);
    });
    startStatusWatch(key);
    // 管道错误（进程退出后再写 stdin 会 EPIPE）只吞掉，不冒泡成 uncaughtException。
    if (proc.stdin) proc.stdin.on('error', () => { /* 管道已关 */ });
    proc.on('exit', (code, signal) => {
      writeRenderLog(`exited(${key}) code=${code} signal=${signal}`);
      appLog('INFO', `render:mount 退出 key=${key} code=${code} signal=${signal}`);
      try { fs.closeSync(sess.logFd); } catch { /* already closed */ }
      const cur = sessions.get(key);
      if (sess.userStopEvt) {
        // 0.6.3-A3：用户主动按停流键。即使 stopSession 因会话已摘表而提前返回（或还没来得及摘表），
        // 这里也按「用户主动停」收口，绝不进 handleUnexpectedExit / 自动重连。
        cancelAutoReconnect(key);
        if (cur === sess) {
          sess.stopReason = sess.stopReason || stopReasonFor('user-stopfkey');
          sessions.delete(key);
          audioChannelLeave(sess);   // 0.11-E 卡6：用户主动停流同样从设备级音频通道摘掉
          maybeReleaseHost(sessionHostOf(sess), key, 'exit:user-stop');   // 0.11-F 卡7：同主机计数归零才发 /cancel
          if (sess.statusTimer) clearInterval(sess.statusTimer);
          if (sess.av1Timer) { clearTimeout(sess.av1Timer); sess.av1Timer = null; }
          if (sess.readyReject) { try { sess.readyReject(new Error('user-stop')); } catch { /* ignore */ } }
          writeRenderLog(`user-stop(${key}) exit 兜底：按用户主动停流收尾（stopReason=${sess.stopReason}，不自动重连）`);
        }
        return;
      }
      if (cur !== sess) return;   // 已被 stopSession 摘掉，别二次清理
      // 0.3-06l-BUSY：core 被外部弄掉（信号 / 非 0 退出）也记一次「自己刚弄掉 core」，
      // 让紧接着的自动重连在 mount 前先等主机回落；主动停的（stopReason 有值）不算。
      if (!sess.stopReason && (signal || code !== 0)) markSelfCoreDown(`exit:${signal || code}`, key);
      sessions.delete(key);
      audioChannelLeave(sess);   // 0.11-E 卡6：掉线/意外退出从设备级音频通道摘掉（重连回来的会话重新 join 并继承 muted）
      maybeReleaseHost(sessionHostOf(sess), key, `exit:${signal || code}`);   // 0.11-F 卡7：同主机计数归零才发 /cancel
      // 0.10 卡9：最后一个会话退出后清掉 FG 事实，避免无 core 时报错的前台 HWND 残留
      if (sessions.size === 0) resetTopmostFgFact();
      recordBwHistory(sess); // 0.3-02b T02：成功会话才落历史（内部判 readySeen + vstats）
      if (sess.statusTimer) clearInterval(sess.statusTimer);
      if (sess.av1Timer) { clearTimeout(sess.av1Timer); sess.av1Timer = null; }
      // 0.3-24：初始化超时（21）先把原因读出来，随退出事件一起给界面/重连流程。
      // 0.3-36：不再只认 21 —— 会话没建起来时 core 是以 1 退出并打 detail=no_session，
      // 这一档同样是「没出画面」，要能给出和 21 一样具体的原因。
      const initFail = code ? readCoreInitDetail(sess.logPath) : { detail: '', text: '' };
      sess.initDetail = initFail.detail;
      if (sess.readyReject) {
        const msg = code === 24
          ? `codec_unsupported:${readCodecPrecheckRequested(sess.logPath) || 'unknown'}`
          : initFail.detail
          ? `init_timeout:${initFail.detail}`
          : (code === 21 ? 'init_timeout:timeout_15s' : `exit code ${code}`);
        try { sess.readyReject(new Error(msg)); } catch { /* ignore */ }
        sess.readyReject = null;
      }
      // 非 0 退出：把 core 日志最后 3 行摘要写进 app 日志，用户只交一份 app 日志就能看到原因。
      let tail = '';
      if (code) {
        tail = readCoreLogTail(sess.logPath, 3);
        if (tail) appLog('WARN', `core: ${tail}`);
      }
      if (code === 21) {
        appLog('WARN', `初始化未就绪 key=${key} detail=${initFail.detail || '(未标)'} ${initFail.text}`);
      } else if (initFail.detail === 'no_session') {
        appLog('WARN', `会话未建立 key=${key} detail=no_session ${initFail.text}`);
      }
      /* 0.2-23：AV1 协商成功但没出首帧就退了（没有 AV1 解码器的机器会直接「解码器初始化失败」）。
         单独读 8 行日志再判，别动 handleUnexpectedExit 用的 3 行摘要，避免误伤它的分类。 */
      if (sess.av1Armed && !sess.readySeen && !sess.stopReason) {
        const av1Tail = readCoreLogTail(sess.logPath, 8);
        if (/解码器初始化失败|decoder init/i.test(av1Tail)) {
          sess.stopReason = 'user';
          onAv1Unsupported(key, sess);
          return;
        }
      }
      // 0.2-04：意外退出先分类（自动重连 / 终态原因），被接管时不再推通用 exited 状态，
      // 避免渲染层旧弹窗和重连 UI 打架。
      const handled = handleUnexpectedExit(key, sess, code, tail);
      if (!handled && hostAlive(sess.ctx)) {
        hostSend(sess.ctx, 'render:status', {
          key: sess.rawKey, connected: false, exited: true, code,
          // 0.3-36：no_session 也走「连接未建立」那条提示，把具体原因带给界面。
          reason: STREAM_EXIT_REASON_BY_CODE[code] || (initFail.detail === 'no_session' ? 'init_timeout' : ''),
          detail: initFail.detail,
          detailText: initFail.text
        });
      }
    });
    writeRenderLog(`mount(${key}) hwnd=${hwnd} slot=${JSON.stringify(slot)} pid=${proc.pid}`);
    writeRenderLog(`args(${key})=${args.join(' ')}`);
    /* 0.11-D 卡5：编号/类型回传渲染层（首次挂载、手动重试、自动重连都走这里；挂载返回值同样带上）。 */
    hostSend(ctx, 'render:session-label', { key: sess.rawKey, labelKind, dispNo });
    return { ok: true, hwnd, pid: proc.pid, key: sess.rawKey, bitrate, noAudio, share, codecNote, labelKind, dispNo };
  }

  /* ---------- 0.7-E：画质三项真生效（设备级优先 + 会话中应用） ---------- */
  const qualityRunning = new Set();
  const qualityPending = new Map();

  function qualityDeviceInfo(item, host) {
    const cfg = configStore ? configStore.get() : {};
    const devs = configStore ? configStore.listDevices() : [];
    const dev = devs.find((d) => d && d.id === String(item.devId || '')) || {};
    // 主机会话的 client_name 来自配对时本机报的名字（设备记录 clientName；老配置回退当前 hostDeviceName），
    // 不能写死 unknown，否则主机按名字找会话必然 404。
    const clientName = String(item.clientName || dev.clientName || cfg.hostDeviceName || '').trim() || '本机';
    return { dev, clientName, host };
  }

  async function applyHostBitrate(host, clientName, kbps) {
    const pathName = `/bitrate?bitrate=${encodeURIComponent(String(kbps))}&clientname=${encodeURIComponent(clientName)}`;
    const r = await peerHttps(host, pathName, { method: 'GET', timeout: 5000 });
    if (!r || !r.reached) {
      return { ok: false, reason: (r && r.code) || 'unreachable', http: 0, xmlStatus: 0, rootBitrate: 0 };
    }
    const text = String(r.text || '');
    const m = /<bitrate>\s*(\d+)\s*<\/bitrate>/i.exec(text);
    const rootBitrate = m ? Number(m[1]) : 0;
    const xmlStatus = Number(r.xmlStatus || 0);
    const ok = r.status === 200 && (xmlStatus === 0 || xmlStatus === 200) && rootBitrate === 1;
    return {
      ok, http: r.status, xmlStatus, rootBitrate,
      reason: ok ? '' : ('rejected:' + String(r.text || '').replace(/\s+/g, ' ').slice(0, 120))
    };
  }

  async function runQualityItem(key, item) {
    const type = String(item.type || '');
    const oldValue = String(item.oldValue === undefined ? '-' : item.oldValue);
    const newValue = String(item.newValue === undefined ? '-' : item.newValue);
    const source = String(item.source || 'unknown');
    const priority = String(item.priority || '-');
    const rawOpts = (item.opts && typeof item.opts === 'object') ? item.opts : {};
    // 0.11 卡2：保留内部 key（含宿主前缀）与渲染层原始 key
    const opts = { key, rawKey: item.rawKey || wireKey(key), ...rawOpts, key };
    const host = String(opts.host || process.env.SML_STREAM_HOST || '');
    const base = `QUALITY apply key=${key} type=${type} old=${oldValue} new=${newValue} source=${source} priority=${priority}`;
    const writeQ = (line) => { writeRenderLog(line); appLog('INFO', line); };
    const oldSess = sessions.get(key);
    const oldPid = (oldSess && oldSess.proc && oldSess.proc.pid) || 0;
    const t0 = Date.now();

    if (type === 'bps' && !item.auto && Number(item.kbps) > 0) {
      const kbps = Math.round(Number(item.kbps));
      if (!oldSess) {
        lastOptsByKey.set(key, { ...opts });
        writeQ(`${base} via=bitrate_api result=no_active_session kbps=${kbps} note=设备记录已写，当前无活动会话`);
        return { ok: true, via: 'no_active_session', kbps };
      }
      // 0.11-G 卡8：/bitrate 只认 core 回报的本次 /launch clientname，不再用设备名/显示名去拼。
      const clientName = String(oldSess.launchClientName || '').trim();
      if (!clientName) {
        writeQ(`${base} via=bitrate_api result=fail kbps=${kbps} clientname="" http=0 xml=0 root.bitrate=0 reason=no_client_name fallback=auto_reconnect note=core 未回报 /launch clientname，不猜名字`);
      } else {
        const r = await applyHostBitrate(host, clientName, kbps);
        if (r.ok) {
          lastOptsByKey.set(key, { ...opts });
          const cur = sessions.get(key);
          if (cur && cur.opts) cur.opts = { ...cur.opts, ...opts, bitrate: kbps };
          writeQ(`${base} via=bitrate_api result=ok kbps=${kbps} clientname=${JSON.stringify(clientName)} http=200 root.bitrate=1 old_pid=${oldPid} session_kept=1 elapsed_ms=${Date.now() - t0} note=会话内即时生效，未重连`);
          return { ok: true, via: 'bitrate_api', kbps, clientName };
        }
        writeQ(`${base} via=bitrate_api result=fail kbps=${kbps} clientname=${JSON.stringify(clientName)} http=${r.http || 0} xml=${r.xmlStatus || 0} root.bitrate=${r.rootBitrate || 0} reason=${r.reason || 'fail'} fallback=auto_reconnect note=未做到会话内即时，改走重连`);
      }
    } else if (type === 'bps' && item.auto) {
      writeQ(`${base} via=auto_reconnect reason=auto-select note=自动档无明确数值，未做到会话内即时，改走重连重新选档`);
    }

    const via = type === 'bps' ? 'auto_reconnect' : 'remount';
    writeQ(`${base} via=${via} start old_pid=${oldPid} reason=画质改动触发重连`);
    /* 旧会话先停干净并等主机回落（/serverinfo FREE）再挂新会话：
       主机断开后要异步还原显示设备/采集，紧接着 /displays 会短暂失败，导致新会话误报「所选显示器不在列表」。 */
    if (sessions.has(key)) {
      await stopSession(key, 'remount');
      // 0.11-F 卡7：计数归零才发 /cancel；同主机还有别的会话时只 teardown + 直接重挂（主机 BUSY 是那一路在串流）
      const rel = host ? await releaseHostIfIdle(host, key, 'remount') : { issued: false, count: 0, ok: false };
      const freed = rel.issued ? rel.ok : false;
      let settle = '-';
      if (host && rel.issued) {
        const w = await waitHostFree(host, 4000);
        settle = w.state || '-';
        if (!w.free) await new Promise((r) => setTimeout(r, 300));
      } else if (host) {
        settle = `skip(other-sessions=${rel.count},no-cancel)`;
      }
      writeQ(`${base} via=${via} settle state=${settle} freed=${freed} old_exited=1`);
    }
    /* 主机收尾会把物理屏模式改回去，Windows 重新枚举期间 /displays 可能短暂缺屏/缺主屏模式；
       先轮询到目标屏与跟随信息都就绪再进 doMount，避免连续失败。 */
    if (host) {
      const needDisplayId = String(opts.displayId || '').trim();
      const needFollowHost = opts.followHost === true || opts.followHost === 1 || opts.followHost === '1' || opts.followHost === 'true';
      const needFollowFps = opts.followFps === true || opts.followFps === 1 || opts.followFps === '1' || opts.followFps === 'true';
      if (needDisplayId || needFollowHost || needFollowFps) {
        let waited = 0;
        let fails = 0;
        for (let i = 0; i < 15; i++) {
          const d = await fetchPeerDisplays(host);
          if (!d || !d.reached) {
            fails++;
            if (fails >= 2) break;
          } else {
            fails = 0;
            if (d.ok) {
              const dispOk = !needDisplayId || (d.displays || []).some((x) => x && x.deviceId && x.deviceId.toLowerCase() === needDisplayId.toLowerCase());
              const followOk = (!needFollowHost && !needFollowFps) || resolveFollowFromDisplaysData(d).ok;
              if (dispOk && followOk) {
                writeQ(`${base} via=${via} displays_ready waited_ms=${waited} displays=${(d.displays || []).length}`);
                break;
              }
            }
          }
          await new Promise((r) => setTimeout(r, 400));
          waited += 400;
        }
      }
    }
    const mountOpts = { ...opts, key, qualityApply: { type, oldValue, newValue, source, priority, via } };
    let res = null;
    for (let attempt = 1; attempt <= 6; attempt++) {
      try {
        res = await doMount(mountOpts);
      } catch (e) {
        res = { ok: false, error: String((e && e.message) || e) };
      }
      if (res && res.ok) break;
      const transient = res && (
        res.code === 'display_not_found' ||
        (res.code === 'follow_failed' && ['no_primary', 'no_current_mode', 'primary_ambiguous'].includes(res.reason))
      );
      if (!transient || attempt >= 6) break;
      /* 主机收尾时 /displays 会短暂缺屏或主屏 current_mode 为空（显示恢复窗口），等一拍重试。 */
      writeQ(`${base} via=${via} retry attempt=${attempt + 1} code=${res.code}${res.reason ? (':' + res.reason) : ''} wait_ms=350`);
      await new Promise((r) => setTimeout(r, 350));
    }
    const newSess = sessions.get(key);
    const newPid = (newSess && newSess.proc && newSess.proc.pid) || 0;
    writeQ(`${base} via=${via} result=${res && res.ok ? 'ok' : 'fail'} old_pid=${oldPid} new_pid=${newPid} elapsed_ms=${Date.now() - t0}${res && res.error ? (' error=' + String(res.error).slice(0, 120)) : ''}`);
    return res || { ok: false, error: 'mount no result' };
  }

  function scheduleQualityApply(payload) {
    return new Promise((resolve) => {
      const key = String(payload.key || (payload.opts && payload.opts.key) || 'default');
      const item = { ...payload, key, resolve };
      const prev = qualityPending.get(key);
      if (prev) {
        qualityPending.delete(key);
        try { prev.resolve({ ok: true, superseded: true }); } catch { /* ignore */ }
      }
      qualityPending.set(key, item);
      if (qualityRunning.has(key)) return;
      qualityRunning.add(key);
      (async () => {
        try {
          // 80ms 合并窗：连续快速点选只跑最后一次，避免并发多次 /launch。
          await new Promise((r) => setTimeout(r, 80));
          while (qualityPending.has(key)) {
            const it = qualityPending.get(key);
            qualityPending.delete(key);
            let result;
            try {
              result = await runQualityItem(key, it);
            } catch (e) {
              const msg = String((e && e.message) || e);
              writeRenderLog(`QUALITY apply key=${key} type=${it.type} result=exception error=${msg.slice(0, 160)}`);
              result = { ok: false, error: msg };
            }
            try { it.resolve(result); } catch { /* ignore */ }
          }
        } finally {
          qualityRunning.delete(key);
        }
      })();
    });
  }

  ipcMain.handle('render:rect', (event, payload) => {
    const ctx = ctxOfEvent(event);
    if (!hostAlive(ctx)) return { ok: false };
    const rawKey = (payload && payload.key) || 'default';
    const key = keyForCtx(ctx, rawKey);
    const sess = sessions.get(key);
    if (!sess || !sess.proc.stdin || !sess.proc.stdin.writable) return { ok: false };
    // 渲染层每 100ms 发一次心跳：要么是 {x,y,w,h}，要么带调试信息的 {rect, css, dpr, inner}
    const slot = payload && payload.rect ? payload.rect : payload;
    if (!slot) return { ok: false };
    // 进程正在退出时管道可能已关，write 抛 EPIPE/error 不能炸主进程（0.2-04 重连收尾会多写几次）。
    try { sess.proc.stdin.write(renderRectLine(slot)); } catch { /* 管道已关，忽略 */ }
    if (payload && payload.rect) {
      // 0.10-A 卡2：记住渲染层下发的实际画面矩形（render:rect 同一份 rectOfEl 几何，÷dpr 回到视口 CSS/DIP），
      // 供浮层窗贴画面矩形定位；不是 .vslot 含工具栏的原始 css 框。
      const dpr = Number(payload.dpr) > 0 ? Number(payload.dpr) : 1;
      const r = payload.rect;
      /* 0.11-E 卡6：画面矩形非 0×0 = 这一路可见（videoFollow 对隐藏路持续发 0×0）。
         只在「可见↔不可见」翻转时记时间并重挑发声会话，避免多宿主窗口心跳打架。 */
      {
        const visNow = !!(r && Number(r.w) > 0 && Number(r.h) > 0);
        if (sess.audioRectVisible !== visNow) {
          sess.audioRectVisible = visNow;
          if (visNow) sess.audioVisibleAt = Date.now();
          audioNoteVisibility(sess);
        }
      }
      if (r && Number(r.w) > 0 && Number(r.h) > 0) {
        ctx.chromeSlots.set(rawKey, { x:Number(r.x) / dpr, y:Number(r.y) / dpr, w:Number(r.w) / dpr, h:Number(r.h) / dpr });
        const cw = ctx.chromeWin;
        if (cw && !cw.isDestroyed() && cw.isVisible() &&
            ctx.chromePosMode === 'slot' && rawKey === ctx.chromeSlotKeyCur) {
          const b = chromeSlotBounds(ctx, rawKey);
          if (b) setChromeBounds(cw, b);
        }
      }
      // 实时回显给验收脚本：带时间戳，脚本只认 100ms 内的那条（hwnd 取本会话宿主窗）
      const hostHwndNow = hostAlive(ctx) ? hwndToHex(ctx.win.getNativeWindowHandle()) : renderHostHwnd;
      try {
        fs.writeFileSync(
          RENDER_PROBE_FILE,
          JSON.stringify({ t: Date.now(), ...payload, hwnd: hostHwndNow })
        );
      } catch (err) {
        writeRenderLog(`probe write failed: ${err.message}`);
      }
    }
    return { ok: true };
  });

  /* 0.3-15 S1.3：界面告诉主进程「这一路现在是不是真全屏」。
   * 主进程据此决定：全屏时命中条件不弹、只留 hintPending（且不消耗 120 秒冷却）；
   * 退出全屏时把 pending 清掉并记一次提示时间，保证同一会话只补显示一次，不会连弹。
   * 这个通道只影响提示，绝不动码率/会话。 */
  ipcMain.on('render:hint-fullscreen', (event, payload) => {
    const ctx = ctxOfEvent(event);
    if (!hostAlive(ctx)) return;
    const key = keyForCtx(ctx, (payload && payload.key) || '');
    const sess = key ? sessions.get(key) : null;
    if (!sess) return;
    const full = !!payload.full;
    sess.hintFs = full;
    if (!full && sess.hintPending) {
      sess.hintPending = false;
      sess.hintAt = Date.now();
    }
  });

  ipcMain.on('render:hover', (event, payload) => {
    // 悬停判定已改由 C++ 自己算（GetCursorPos + 镜头矩形），这个通道只为兼容旧页面保留。
    const ctx = ctxOfEvent(event);
    if (!hostAlive(ctx)) return;
    const key = keyForCtx(ctx, (payload && payload.key) || 'default');
    const sess = sessions.get(key);
    if (!sess || !sess.proc.stdin || !sess.proc.stdin.writable) return;
    const on = typeof payload === 'object' ? !!payload.on : !!payload;
    sess.proc.stdin.write(on ? 'hover 1\n' : 'hover 0\n');
  });

  // 0.2-03：界面点画面 → 锁定/解锁相对鼠标。invoke 返 {ok}，会话没了就 false，界面静默。
  ipcMain.handle('render:lock', (event, payload) => {
    const ctx = ctxOfEvent(event);
    if (!hostAlive(ctx)) return { ok: false };
    const key = keyForCtx(ctx, (payload && payload.key) || 'default');
    return { ok: setLock(key, !!(payload && payload.on)) };
  });

  // 0.2-11 仅观看：smcore 收到 watch 1 就一个输入包都不发（画面照收）。
  // 键/鼠标按下的状态由 core 自己补松，主进程不下场猜。
  ipcMain.handle('render:watch', (event, payload) => {
    const ctx = ctxOfEvent(event);
    if (!hostAlive(ctx)) return { ok: false };
    const key = keyForCtx(ctx, (payload && payload.key) || 'default');
    const sess = sessions.get(key);
    if (!sess || !sess.proc.stdin || !sess.proc.stdin.writable) return { ok: false };
    const on = !!(payload && payload.on);
    try { sess.proc.stdin.write(on ? 'watch 1\n' : 'watch 0\n'); } catch { /* 管道已关，忽略 */ }
    return { ok: true };
  });

  // 0.10 卡5：菜单闸（menugate 1/0）。与 render:watch 的仅观看位独立并存，互不覆盖；
  // 0.11 卡2：按发起宿主取自己的会话（命令仍写到该宿主 core 会话的 stdin，核心 gate 粒度不变）。
  // 0.13-1：停发恢复硬口径——开闸挂 MENU_GATE_MAX_MS(2000ms) 超时兜底，到点无条件恢复；
  // 关闸必须带恢复原因（destroy/tab-switch/page-leave/timeout），重复关幂等不重复下发。
  ipcMain.handle('render:menugate', (event, payload) => {
    const ctx = ctxOfEvent(event);
    if (!hostAlive(ctx)) return { ok: false };
    const rawKey = (payload && payload.key) || 'default';
    const key = keyForCtx(ctx, rawKey);
    const sess = sessions.get(key);
    if (!sess || !sess.proc.stdin || !sess.proc.stdin.writable) return { ok: false };
    const on = !!(payload && payload.on);
    if (on) {
      if (!menuGateHold(sess)) return { ok: false };
      return { ok: true };
    }
    const reason = normalizeMenuGateReason(payload && payload.reason);
    menuGateRelease(sess, reason); // 幂等：已经恢复过就什么都不做
    return { ok: true, released: true };
  });

  /* 0.11-H 卡9：标签拖出成真独立窗口 / 合回主窗标签栏 */
  ipcMain.handle('detach:open', (event, payload) => {
    const ctx = ctxOfEvent(event);
    return detachOpenImpl(ctx, payload || {});
  });
  ipcMain.handle('detach:init', (event) => {
    const ctx = ctxOfEvent(event);
    return detachInitImpl(ctx);
  });
  ipcMain.handle('detach:merge', (event) => {
    const ctx = ctxOfEvent(event);
    return mergeDetachedToMainImpl(ctx, 'merge_action');
  });

  /* 0.6-B2：仅测试环境（SML_GP_TEST=1）使用的虚拟手柄取证通道。 */
  ipcMain.handle('render:pads-get', () => lastPads);
  ipcMain.handle('render:gptest', (event, payload) => {
    if (process.env.SML_GP_TEST !== '1') return { ok: false, error: 'disabled' };
    const line = String((payload && payload.line) || '').trim();
    if (!/^gpvirt /.test(line)) return { ok: false, error: 'bad command' };
    const ctx = ctxOfEvent(event);
    const rawKey = (payload && payload.key) || '';
    let sess = (ctx && rawKey) ? sessions.get(keyForCtx(ctx, rawKey)) : null;
    if (!sess && ctx) sess = [...sessions.values()].find((s) => s.ctx === ctx) || null;
    if (!sess) sess = sessions.values().next().value;
    if (!sess || !sess.proc || !sess.proc.stdin || !sess.proc.stdin.writable) {
      return { ok: false, error: 'no session' };
    }
    try { sess.proc.stdin.write(line + '\n'); } catch (e) { return { ok: false, error: String(e) }; }
    writeRenderLog(`GP_TEST key=${sess.key} line=${line}`);
    return { ok: true, key: sess.rawKey || wireKey(sess.key) };
  });

  /* ---------- 0.2-11：控制权与“被删除” ----------
   * 0.2-23：claim 带 id —— 被拒(401/403) 由主进程落盘 revoked，成功(200) 落盘清除；
   * 探活改成入队（通道 B），结果走 devices:peer 推回渲染层。 */
  ipcMain.handle('peer:claim', async (_event, payload) => {
    const body = payload && typeof payload === 'object' ? payload : {};
    const host = String(body.host || '').trim();
    const id = String(body.id || '').trim();
    const res = await peerClaim(host);
    if (id) applyPeerVerdictById(id, res.verdict);
    return res;
  });
  ipcMain.handle('peer:release', (_event, payload) => peerRelease(String((payload && payload.host) || '').trim()));
  ipcMain.handle('peer:probe', (_event, payload) => {
    const body = payload && typeof payload === 'object' ? payload : {};
    let id = String(body.id || '').trim();
    const host = String(body.host || '').trim();
    if (!id && host && configStore) {
      const dev = configStore.listDevices().find((d) => !d.self && String(d.host || '') === host);
      if (dev) id = dev.id;
    }
    return { queued: requestProbe(id, String(body.why || 'event')) };
  });

  ipcMain.handle('render:unmount', async (event, info) => {
    const ctx = ctxOfEvent(event);
    if (!hostAlive(ctx)) return { ok: false, remain: sessions.size };
    const key = keyForCtx(ctx, (info && info.key) || 'default');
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
    // 0.2-04：关标签/切标签先取消这一路的自动重连计时器，再停进程（stopReason=user，不触发重连）。
    cancelAutoReconnect(key);
    // 0.11-F 卡7：关标签是终态——封住这一路 key 的自动重连，别让在飞尝试/残留进程再拉起幽灵会话
    reconnectClosedKeys.add(key);
    await stopSession(key, 'unmount');
    return { ok: true, remain: sessions.size };
  });

  /* ---------- 配置读写 ---------- */
  // 同步通道：渲染层要在首次渲染前拿到设置，避免先闪一下默认外观
  ipcMain.on('config:get-sync', (event) => {
    event.returnValue = configStore.get();
  });
  ipcMain.handle('config:get', () => configStore.get());
  ipcMain.handle('config:set', (_event, patch) => {
    const before = configStore.get();
    const next = configStore.set(patch);
    // 0.6-B1：鼠标三档 / 系统键捕获三态改了立刻推给运行中的 core，串流中切换即生效。
    const bOpts = (before && before.opts) || {};
    const nOpts = (next && next.opts) || {};
    if (normalizeMouseModeLabel(bOpts.mouseMode) !== normalizeMouseModeLabel(nOpts.mouseMode) ||
        normalizeSysKeysMode(bOpts.captureSysKeysMode) !== normalizeSysKeysMode(nOpts.captureSysKeysMode) ||
        JSON.stringify(gamepadPrefsFromConfig(before)) !== JSON.stringify(gamepadPrefsFromConfig(next))) {
      pushInputPrefsAll();
    }
    // 0.6.3-A3：释放鼠标 / 停流键位变更立刻写给运行中的 core，串流中改键即时生效、不重连。
    if (hotkeyValOf(bOpts, 'keyRelease') !== hotkeyValOf(nOpts, 'keyRelease')) {
      pushHotkeyPrefsAll('release', hotkeyValOf(nOpts, 'keyRelease'));
    }
    if (hotkeyValOf(bOpts, 'keyStop') !== hotkeyValOf(nOpts, 'keyStop')) {
      pushHotkeyPrefsAll('stop', hotkeyValOf(nOpts, 'keyStop'));
    }
    // 0.2-09b：密码或设备名变了就立刻把验证材料推给 core，不用重启服务。
    // 0.3-45 B2：改密码时 core 已存旧 verifier，必须用旧密码做 current_password 校验。
    if (next.pairingPassword !== before.pairingPassword || next.hostDeviceName !== before.hostDeviceName) {
      // 用户主动改过密码后不再弹"默认密码"提示，这是有意语义，不是遗漏。
      pushPairingSecret(next.pairingPassword !== before.pairingPassword ? '配对密码变更' : '设备名变更', {
        currentPassword: before.pairingPassword,
        newPassword: next.pairingPassword
      });
      refreshTraySoon(0);
    }
    return next;
  });
  ipcMain.handle('config:reset', () => configStore.reset());

  /* ---------- T08：设备列表 + 真实配对 ----------
   * 配对不自己实现协议：起一个 smcore --pair，它复用串流那条路走完 5 步。
   * 主进程只做参数校验和退出码翻译，界面拿 code 决定提示哪一种。
   */
  /**
   * 0.2-09b：对端配进来后 core 会记住它的地址；这里在“刷新/启动”这种显式时机
   * 把这些对端补成设备卡，让被连的一方也能直接回连。只按 IP 去重，不建重复卡。
   *
   * 0.2-20：改成以「本机信任名单（named_certs）+ 设备卡」互为镜像重建。
   *   - 有证书、没卡片 → 按证书补一张卡（peerUuid 用证书的 uuid，host 取 sml_peers 里的 ip）
   *   - 有卡片、没证书 → 标记 revoked（对方删掉了本机，或本机删掉了它）
   *   - 老版本留下的空 peerUuid 卡片，按 sml_peers 的 ip 认领一次，不重复建卡
   * 只走 127.0.0.1 的 47990，单次几毫秒，没有 PowerShell。
   */
  /* 旧证书日志去重：每 5 秒同步一轮，同一条只写一次日志 */
  const orphanLogged = new Set();
  async function rebuildDevicesFromCerts(source = 'list') {
    /* 0.2-20 返工：这条路径现在只允许四个时机 —— 启动、配对返回、收到推送、
       窗口 focus（外加用户手点「刷新」的 devices:list）。
       每次读都在日志里留一行递增计数，挂机判断「有没有周期读取」就数这些行。 */
    devSyncReads += 1;
    appLog('INFO', `SMLDevSync: read n=${devSyncReads} source=${source}`);
    if (!hostManager || !hostManager.api) return configStore.listDevices();
    /* 0.2-28：先过一遍时间衰减，再把列表读出来。旧墓碑在这一步就降级成 unknown，
       后面的吊销判定只可能给「当前态」下结论。 */
    decayRevokedDevices(source);
    let certs = [];
    try {
      const r = await hostManager.api.clients();
      clientsListReads += 1;
      certs = (r && (r.named_certs || r.named_devices || r.clients)) || [];
    } catch {
      return configStore.listDevices(); // 服务没起来：保持原样，别把卡片全标成吊销
    }
    let peers = [];
    try {
      peers = (await hostManager.api.peers()) || [];
    } catch {
      peers = [];
    }
    const byUuid = new Map();
    for (const p of peers) {
      const u = String((p && p.uuid) || '').trim().toUpperCase();
      if (u) byUuid.set(u, p);
    }
    const ukey = (v) => String(v || '').trim().toUpperCase();
    /* 0.2-28：每次拿到本机名单都顺手校一次 peerUuid 错值。
       （启动那一刻被控端服务可能还没起、clients() 会失败；这里是补那次漏掉的迁移。）
       必须先迁移再读 list，否则这一轮还是拿着旧值在跑。 */
    migratePeerUuids(certs, source);
    let list = configStore.listDevices();
    const known = new Set(certs.map((c) => ukey(c && c.uuid)).filter(Boolean));
    /* 0.3-45b：卡片状态只看 state 事实 —— 条目缺失或 enabled=false 都算「对方已删除」，
       条目存在且启用就是「已配对」。探活结果只当提示，不许覆盖这个事实。 */
    const enabledKnown = new Set(
      certs
        .filter((c) => c && !(c.enabled === false || String(c.enabled).toLowerCase() === 'false'))
        .map((c) => ukey(c && c.uuid))
        .filter(Boolean)
    );
    /* 0.2-28：本机自己的 uuid 集合。信任名单里挑出来的 uuid 天然属于本机命名空间，
       但如果某个自条目混进了名单（自配对），也不许把它写成对端的 peerUuid。 */
    const selfSet = localSelfUuidSet(certs, true);

    // 按 uuid 找卡；其次按 sml_peers 的 ip 认领一张老卡（peerUuid 为空或同一证书）
    const findCard = (uuid, ip) => {
      const key = ukey(uuid);
      let card = list.find((d) => !d.self && ukey(d.peerUuid) === key);
      if (!card && ip) {
        card = list.find((d) => !d.self && String(d.host || '') === ip &&
          (ukey(d.peerUuid) === key || !String(d.peerUuid || '').trim()));
      }
      return card;
    };
    const upsertCard = (uuid, ip, name, from) => {
      const key = ukey(uuid);
      /* 0.2-28：宁可这张卡暂时没有 peerUuid，也不把本机 uuid 写进去。
         空值不参与吊销判定，删除设备还有 name/ip 兜底。 */
      if (selfSet.has(key)) {
        appLog('WARN', `设备列表：跳过本机自己的 uuid=${uuid} name=${name || '-'} via=${from}（不写进对端卡片）`);
        return;
      }
      const card = findCard(uuid, ip);
      if (card) {
        const patch = {};
        if (ukey(card.peerUuid) !== key) patch.peerUuid = uuid;
        if (!card.host && ip) patch.host = ip;
        if (card.revoked) {
          patch.revoked = false;
          patch.revokedAt = 0;
        }
        if (!card.paired) patch.paired = true;
        if (Object.keys(patch).length) {
          list = configStore.updateDevice(card.id, patch);
          appLog('INFO', `设备列表：卡片对齐证书 ${card.name || ip || '-'} uuid=${uuid} via=${from}`);
        }
        return;
      }
      list = configStore.addDevice({
        name: pickDeviceName('', name),
        host: ip || '',
        paired: true,
        bidirectional: true,
        bidirReason: '',
        revoked: false,
        peerUuid: uuid,
        lastConnectedAt: 0,
        screensList: [{ n: '屏幕 1', d: '物理显示器', virtual: false }]
      });
      appLog('INFO', `设备列表：按证书补建卡片 uuid=${uuid} host=${ip || '-'} via=${from}`);
    };

    /* 1) 先按 sml_peers 一一锚定：一条 peer 对应一张卡（同一台机器多张旧证书也只出一张卡） */
    for (const p of peers) {
      const uuid = String((p && p.uuid) || '').trim();
      if (!uuid) continue;
      if (!known.has(ukey(uuid))) continue;
      upsertCard(uuid, String((p && p.ip) || '').trim(), p && p.name, 'peer');
    }
    /* 2) 其余证书：已对齐就不动；没有 peer 记录的老证书只在日志里列出，不建第二张卡 */
    for (const c of certs) {
      const uuid = String((c && c.uuid) || '').trim();
      if (!uuid) continue;
      const key = ukey(uuid);
      if (list.some((d) => !d.self && ukey(d.peerUuid) === key)) continue;
      const peer = byUuid.get(key);
      if (peer) {
        upsertCard(uuid, String(peer.ip || '').trim(), peer.name, 'cert');
        continue;
      }
      if (!orphanLogged.has(key)) {
        orphanLogged.add(key);
        appLog('WARN', `设备列表：旧证书无对应 peer（name=${(c && c.name) || '-'} uuid=${uuid}）只记录不建卡；从未产生会话，建议重新配对`);
      }
    }

    for (const d of list) {
      if (d.self || !d.paired) continue;
      const u = ukey(d.peerUuid);
      /* 0.2-28：只有「本机名单里确实找不到这条证书」才落 revoked，且必须带时间戳
         （走唯一入口，别在这里裸写字段）。peerUuid 为空的卡不参与——
         空值是「不知道」，不是「被删了」。 */
      if (u && !enabledKnown.has(u) && !d.revoked) {
        if (applyPeerVerdictById(d.id, 'revoked')) {
          appLog('INFO', `设备列表：证书已不在信任名单，标记 revoked ${d.name || d.host}`);
        }
      }
      /* 0.3-45b：反过来也要收 —— 条目确实在本机信任名单里（且 enabled），
         列表就必须显示「已配对」。revoked 只能来自 state 的真实缺失或
         enabled=false，不能停留在上一次会话的探活结论上。 */
      else if (u && enabledKnown.has(u) && d.revoked) {
        if (applyPeerVerdictById(d.id, 'ok')) {
          appLog('INFO', `设备列表：证书已回到信任名单，清除 revoked ${d.name || d.host}`);
        }
      }
    }
    return list;
  }

  /* 0.2-20：旧版配对留下的「只有证书、从没产生会话」的条目。只提示，不自动删。 */
  ipcMain.handle('devices:orphans', async () => {
    try {
      if (!hostManager || !hostManager.api) return [];
      const r = await hostManager.api.clients();
      const certs = (r && (r.named_certs || r.named_devices || r.clients)) || [];
      const peers = (await hostManager.api.peers()) || [];
      const cards = configStore.listDevices().filter((d) => !d.self && d.paired);
      if (certs.length <= cards.length) return [];
      const used = new Set(cards.map((d) => ukey(d.peerUuid)).filter(Boolean));
      const peerUuids = new Set(peers.map((p) => ukey(p && p.uuid)).filter(Boolean));
      return certs.filter((c) => {
        const u = ukey(c && c.uuid);
        if (!u || used.has(u) || peerUuids.has(u)) return false;
        return !c.last_seen && !Number(c.lastSessionEnded);
      }).map((c) => ({ name: String(c.name || ''), uuid: String(c.uuid || '') }));
    } catch {
      return [];
    }
  });

  ipcMain.handle('devices:list', async () => rebuildDevicesFromCerts('list'));
  /* 0.2-20 返工：不再有 5 秒轮询。这个通道只由渲染层的四个时机调用一次，
     source 只用于日志（startup / pair / push / focus）。 */
  ipcMain.handle('devices:sync', async (_e, source) => rebuildDevicesFromCerts(String(source || 'sync')));
  /* 0.2-20 返工：挂机取证用的进程内打点，只读计数器，不触发任何读取。 */
  ipcMain.handle('devices:stats', () => ({
    syncReads: devSyncReads,
    clientsListReads,
    eventsReceived: devEventsEventCount,
    connects: devEventsConnectCount,
    failedReconnects: devEventsFails,
    gaveUp: devEventsGiveUp,
    // 0.2-23 通道 B：验收 18 就数这几个（挂机应为 0，来回切窗口每台最多 +1）
    probeRuns,
    probeSkips,
    probeQueuePeak,
    firstForegroundDone
  }));
  ipcMain.handle('devices:add', (_event, dev) => {
    /* 0.2-28：渲染层是 peerUuid 的另一个写入口（配对成功后带着 res.peerUuid 落盘）。
       这里统一消毒：本机自己的 uuid、空串都不许覆盖已有的正确值。 */
    const raw = dev && typeof dev === 'object' ? dev : {};
    /* 0.5-B5：新卡的 certFp 由主进程补（配对时记下的），渲染层不用知道指纹这件事。 */
    if (!raw.certFp) {
      const fp = pendingCertFp.get(String(raw.host || '').trim());
      if (fp) raw.certFp = fp;
    }
    const identity = localSelfIdentity(null);
    const { patch, dropped } = peerState.sanitizePeerUuidPatch(raw, null, identity.allSet, identity);
    if (dropped.length) {
      appLog('WARN', `devices:add 丢弃 peerUuid（${dropped.join(',')}）name=${patch.name || '-'}`);
    }
    return configStore.addDevice(patch);
  });
  ipcMain.handle('devices:update', (_event, payload) => {
    const p = payload && typeof payload === 'object' ? payload : {};
    const existing = configStore.listDevices().find((d) => d.id === p.id) || null;
    const identity = localSelfIdentity(null);
    const { patch, dropped } = peerState.sanitizePeerUuidPatch(p.patch, existing, identity.allSet, identity);
    /* 0.5-B5：同 devices:add，指纹由主进程补，不让渲染层的整份覆盖把 certFp 抹掉 */
    if (!patch.certFp) {
      const h = String(patch.host || (existing && existing.host) || '').trim();
      const fp = pendingCertFp.get(h) || (existing && existing.certFp) || '';
      if (fp) patch.certFp = fp;
    }
    if (dropped.length) {
      appLog('WARN', `devices:update 丢弃 peerUuid（${dropped.join(',')}）id=${p.id} incoming=${(p.patch && p.patch.peerUuid) || '-'}`);
    }
    return configStore.updateDevice(p.id, patch);
  });
  /* 0.2-11 删除即失效；0.2-20 改成两边一起删：
   *   1) 先打对端 47984 POST /sml/unpair（带本机 client.crt，5 秒超时）——
   *      200 / 403 都算对方已经处理（403 not_paired = 对方早删了本机）；
   *   2) 再让本机 core 把对端证书从信任名单摘掉（47990 回环 + 本地 token）；
   *   3) 最后删本地卡片。网络不通也照删，只把 peerNotified=false 交给界面说明。 */
  ipcMain.handle('devices:remove', async (_event, id) => {
    /* 0.2-15 的单向伪 id 入口保留兼容（界面已不再渲染这一行）：只摘本机授权名单。 */
    if (typeof id === 'string' && id.startsWith('host:')) {
      const uuid = id.slice(5).trim();
      if (!uuid) return { ok: false, error: '缺少设备 uuid', list: configStore.listDevices() };
      try {
        const r = await hostManager.api.removeClient({ uuid });
        if (r && r.status === true) {
          appLog('INFO', `删除授权条目：已从本机授权名单摘掉 uuid=${uuid}`);
          return { ok: true, uuid: r.uuid || uuid, list: configStore.listDevices() };
        }
        appLog('WARN', `删除授权条目：名单未摘除 uuid=${uuid} 返回=${JSON.stringify(r).slice(0, 200)}`);
        return { ok: false, error: (r && r.error) || '核验失败', list: configStore.listDevices() };
      } catch (e) {
        appLog('ERROR', `删除授权条目失败 uuid=${uuid} ${e && e.message}`);
        return { ok: false, error: String(e && e.message), list: configStore.listDevices() };
      }
    }

    const dev = configStore.listDevices().find((d) => d.id === id);
    if (!dev) return { ok: false, error: '设备不存在', list: configStore.listDevices() };

    // 1) 通知对端摘掉本机证书。对方离线时不要拦着本地删除。
    let peerNotified = false;
    let peerReason = '';
    if (dev.paired && dev.host) {
      const r = await peerHttps(dev.host, '/sml/unpair', { method: 'POST', timeout: 5000 });
      if (r.reached && (r.status === 200 || r.status === 403)) {
        peerNotified = true;
        appLog('INFO', `删除设备：对端已处理 unpair host=${dev.host} status=${r.status}`);
      } else {
        peerReason = r.reached ? `http_${r.status}` : String(r.code || 'unreachable');
        appLog('WARN', `删除设备：unpair 未确认 host=${dev.host} reason=${peerReason}`);
      }
    }

    // 2) 本机信任名单里摘掉对端证书（按 uuid，退到 name/ip）
    if (dev.paired && hostManager && hostManager.api) {
      try {
        const r = await hostManager.api.removeClient({
          uuid: dev.peerUuid || '',
          name: dev.name || '',
          ip: dev.host || ''
        });
        if (r && r.status === true) {
          appLog('INFO', `删除设备：已从本机信任名单摘掉 ${dev.name || dev.host}`);
        } else {
          appLog('WARN', `删除设备：信任名单未摘除 name=${dev.name} 返回=${JSON.stringify(r).slice(0, 200)}`);
        }
      } catch (e) {
        appLog('WARN', `删除设备：调用 /api/clients/remove 失败 name=${dev.name} ${e && e.message}`);
      }
    }

    // 3) 删卡片
    const list = configStore.removeDevice(id);
    return { ok: true, list, peerNotified, peerReason };
  });
  ipcMain.handle('devices:clear', () => configStore.clearDevices());
  ipcMain.handle('devices:pair', (_event, payload) => pairDevice(payload));
  // 用户不想等了：掐掉正在跑的 smcore --pair，让上层立刻拿到 cancelled
  ipcMain.handle('devices:paircancel', () => cancelPair());

  // 0.2-04：自动重连状态机复用 doMount 这一条挂载路径（reconnectSession 在模块级）。
  mountSessionImpl = doMount;
}

/* 0.2-09b：配对实现见下方 pairDevice（47984 POST /sml/pair，应用层交换证书）。 */

/* ---------- 0.2-09b：配对 = 应用层交换证书 ----------
 * 客户端打被控端 47984 的 POST /sml/pair，body 只有三样：配对密码、本机证书 PEM、本机设备名。
 * 被控端验密码 → 把这张证书写进它自己的信任名单 → 回传它自己的证书与设备名。
 * 回到本机后走 47990 importClient 把对端证书写进本机名单，双向建卡；
 * Sunshine 的 PIN 通道一个字没动，Moonlight 客户端照旧走它。
 * 任何导入失败都只降级为单向，不回滚已经成功的那一半。 */
const PAIR_PORT = 47984;
const PAIR_TIMEOUT_MS = 12000;
const PAIR_BODY_LIMIT = 16 * 1024;
const DEFAULT_DEVICE_NAME = '本机';

function localClientCertPaths() {
  const base = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const dir = path.join(base, 'SunMoonLink');
  return { crt: path.join(dir, 'client.crt'), key: path.join(dir, 'client.key') };
}

/* ---------- 0.2-28：本机身份 ↔ 对端身份的边界 ----------
 * peerUuid 只认「对端证书在本机信任名单里的 uuid」。为了把「本机自己的 uuid」
 * 认出来（它是唯一一种能明确判定为错值的情况），这里收三个来源：
 * 客户端身份 id、被控端 uniqueid、以及本机 client.crt 在自家名单里的自条目。 */
let selfUuidCache = { at: 0, n: -1, set: new Set(), identity: null };

/* 0.9-C3：本机网卡地址（不含端口），给「host 指向本机」判定用。回环名在 peer-state 里自带。 */
function localIPv4Addrs() {
  const out = [];
  try {
    for (const list of Object.values(os.networkInterfaces())) {
      for (const a of list || []) {
        if (a && a.address) out.push(a.address);
      }
    }
  } catch { /* 取不到网卡就只认回环 */ }
  out.push('127.0.0.1', '::1', 'localhost');
  return out;
}

/** 证书指纹 / 主题：用来认「这条信任记录是不是本机自己」。
 *  光比 base64 正文不够——身份重新生成过之后，名单里留着的是旧的自条目（旧证书），
 *  正文对不上，但 CN 里带着本机身份 id（SunMoonLink-<uid>）。 */
function certFingerprint(pem) {
  try {
    return new crypto.X509Certificate(String(pem)).fingerprint256.replace(/:/g, '').toLowerCase();
  } catch {
    return '';
  }
}
function certSubject(pem) {
  try {
    return String(new crypto.X509Certificate(String(pem)).subject || '');
  } catch {
    return '';
  }
}

function buildLocalSelfIdentity(certs = []) {
  const { crt } = localClientCertPaths();
  let clientUid = '';
  let myPem = '';
  try {
    clientUid = fs.readFileSync(path.join(path.dirname(crt), 'client.uid'), 'utf8').trim().slice(0, 64);
  } catch {
    clientUid = '';
  }
  try {
    myPem = fs.readFileSync(crt, 'utf8');
  } catch {
    myPem = '';
  }
  const myFp = myPem ? certFingerprint(myPem) : '';
  /* 身份重新生成过之后，旧的自条目正文已经对不上，靠 CN 里的身份 id 认 */
  const myTag = clientUid ? `sunmoonlink-${clientUid.toLowerCase()}` : '';
  let state = null;
  try {
    state = JSON.parse(fs.readFileSync(path.join(hostManager.configDir, 'sunshine_state.json'), 'utf8'));
  } catch {
    state = null;
  }
  /* 证书正文只在 state 文件里有：官方 0.2.0 的 /api/clients/list 只回
     enabled/family/name/uuid/... 不回 cert，拿 API 结果比证书是比不出来的。 */
  const withCert = ((state && state.root && state.root.named_devices) || []).length
    ? state.root.named_devices
    : certs;
  const selfCertUuids = [];
  for (const c of withCert) {
    if (!c || !c.uuid) continue;
    const pem = c.cert;
    const fp = pem ? certFingerprint(pem) : '';
    const subj = pem ? certSubject(pem).toLowerCase() : '';
    if ((myFp && fp && fp === myFp) || (myTag && subj.includes(myTag))) {
      selfCertUuids.push(String(c.uuid));
    }
  }
  const hostUniqueId = String((state && state.root && state.root.uniqueid) || '');
  const allSet = peerState.selfUuids({ clientUid, hostUniqueId, selfCertUuids });
  return {
    allSet,
    selfPairSet: peerState.selfPairUuids({ hostUniqueId, selfCertUuids }),
    localCertFp: myFp,
    localAddrs: localIPv4Addrs()
  };
}

/** 30 秒缓存：一次设备列表同步只读一次身份文件，别在每个循环里 stat。 */
function localSelfIdentity(certs = null, force = false) {
  const now = Date.now();
  if (!force && selfUuidCache.identity && selfUuidCache.at && now - selfUuidCache.at < 30000) return selfUuidCache.identity;
  const identity = buildLocalSelfIdentity(certs || []);
  selfUuidCache = { at: now, n: certs ? certs.length : 0, set: identity.allSet, identity };
  return identity;
}

function localSelfUuidSet(certs = null, force = false) {
  return localSelfIdentity(certs, force).allSet;
}

/** 按证书正文在本机信任名单里反查 uuid——跨命名空间唯一可靠的对齐方式。
 *  老主机的 import 只回 status 不回 uuid 时，靠它把 peerUuid 补对。 */
async function resolveLocalTrustUuid(peerCertPem) {
  const body = peerState.certBody(peerCertPem);
  if (!body || !hostManager || !hostManager.api) return '';
  try {
    const r = await hostManager.api.clients();
    const certs = (r && (r.named_certs || r.named_devices || r.clients)) || [];
    const hit = certs.find((c) => c && peerState.certBody(c.cert) === body);
    return hit ? String(hit.uuid || '') : '';
  } catch {
    return '';
  }
}

/**
 * 0.3-45 A3：推给 core 的不再是无盐 SHA-256，而是 PBKDF2-HMAC-SHA256 验证材料。
 * salt 每次推送随机生成（16B），iter≥100000，verifier 32B；明文密码只在内存里参与派生。
 */
const PAIRING_PBKDF2_ITER = 100000;
const PAIRING_SALT_BYTES = 16;
const PAIRING_VERIFIER_BYTES = 32;

function pairingVerifier(password) {
  const salt = crypto.randomBytes(PAIRING_SALT_BYTES);
  const verifier = crypto.pbkdf2Sync(
    String(password), salt, PAIRING_PBKDF2_ITER, PAIRING_VERIFIER_BYTES, 'sha256'
  );
  return {
    salt: salt.toString('hex'),
    iter: PAIRING_PBKDF2_ITER,
    verifier: verifier.toString('hex')
  };
}

/**
 * 把当前配对密码的 PBKDF2 verifier 与设备名同步给 core；core 没起时只记日志，下次服务启动再推。
 * 0.3-45 B2：core 已有 verifier 时必须带 current_password（改密码场景由 config:set 传旧密码）；
 * 首次 bootstrap（core 无 verifier，含老 hash 迁移）core 不校验它。
 */
async function pushPairingSecret(reason, opts = {}) {
  if (!configStore) return { ok: false, reason: 'no_config' };
  if (!hostManager || !hostManager.api) return { ok: false, reason: 'no_host_api' };
  const cfg = configStore.get();
  const password = opts.newPassword || cfg.pairingPassword;
  const currentPassword = opts.currentPassword || cfg.pairingPassword;
  try {
    const material = pairingVerifier(password);
    const r = await hostManager.api.setPairingSecret({
      currentPassword,
      ...material,
      deviceName: cfg.hostDeviceName
    });
    if (r && r.status === true) {
      appLog('INFO', `配对密码验证材料已同步到 core（${reason}）`);
      return { ok: true };
    }
    // 响应体只含 error 码，不含密码/verifier，可安全记日志
    appLog('WARN', `配对密码同步被拒（${reason}）: ${JSON.stringify(r).slice(0, 200)}`);
    return { ok: false, reason: 'rejected' };
  } catch (e) {
    appLog('WARN', `配对密码同步失败（${reason}）: ${e && e.message}`);
    return { ok: false, reason: 'unreachable' };
  }
}

/** 建卡命名：表单填了就用 → 对端报来的名字 → 新设备N（跳过已占用）→ 重名加序号 */
function pickDeviceName(formName, peerName) {
  const list = configStore ? configStore.listDevices() : [];
  const taken = (n) => list.some((d) => String(d.name || '').trim() === n);

  const form = String(formName || '').trim();
  if (form) return form.slice(0, 24);

  const peer = String(peerName || '').trim();
  if (!peer || peer === DEFAULT_DEVICE_NAME) {
    let i = 1;
    while (taken(`新设备${i}`)) i += 1;
    return `新设备${i}`;
  }

  const base = peer.slice(0, 24);
  if (!taken(base)) return base;
  let n = 2;
  while (taken(`${base} ${n}`)) n += 1;
  return `${base} ${n}`;
}

/** 打对端 /sml/pair：带本机证书做客户端认证（TLS 层不校验链），body 不超过 16 KB 由 core 卡 */
function postPairRequest(host, password, certPem, deviceName) {
  return new Promise((resolve) => {
    let keyPem = '';
    try {
      keyPem = fs.readFileSync(localClientCertPaths().key, 'utf8');
    } catch {
      return resolve({ ok: false, reason: 'local_identity_missing' });
    }

    const body = JSON.stringify({ password, cert: certPem, name: deviceName });
    if (Buffer.byteLength(body) > PAIR_BODY_LIMIT) return resolve({ ok: false, reason: 'body_too_large' });

    const req = https.request({
      host,
      port: PAIR_PORT,
      path: '/sml/pair',
      method: 'POST',
      rejectUnauthorized: false,
      cert: certPem,
      key: keyPem,
      timeout: PAIR_TIMEOUT_MS,
      // 0.2-20：必须每次新建 TLS 连接。Node 的全局 agent 会保活连接，而核心
      // 服务端会主动关掉空闲连接；复用那条已经死掉的 socket 只会得到
      // ECONNRESET，第一次配对/删除就误报“对方没有回应”，重试才成功。
      agent: false,
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) }
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = text ? JSON.parse(text) : null; } catch { /* XML = 老版本门禁 */ }
        resolve({ ok: true, status: res.statusCode, json, text: text.slice(0, 400) });
      });
    });
    // 超时用带 code 的 Error 结束，别被吞成 no_response
    req.on('timeout', () => {
      const err = new Error('pair timeout');
      err.code = 'ETIMEDOUT';
      req.destroy(err);
    });
    req.on('error', (e) => {
      const code = (e && e.code) || '';
      const reason = code === 'ECONNREFUSED' ? 'unreachable' : code === 'ETIMEDOUT' ? 'timeout' : 'no_response';
      resolve({ ok: false, reason, detail: String(e && e.message).slice(0, 120) });
    });
    req.end(body);
  });
}

/* ---------- 0.2-11：控制权 / 被删除探活 ----------
 * 全部走同一条 mTLS 通道（对端 47984 + 本机 client.crt），一共三种请求：
 *   连接时 claim 一次、退出控制（或切换）时 release 一次、进设备详情时探活一次。
 * 没有轮询定时器，也没有长连接：仅观看的一方不知道对方何时退出，点一下才知道。 */
const CTL_TIMEOUT_MS = 6000;
/* 0.2-23：探活单次 1.5 秒（原来 3 秒）。通道 B 会排队打多台，慢一点就拖住整条队列。 */
const PROBE_TIMEOUT_MS = 1500;

function localIdentity() {
  const { crt, key } = localClientCertPaths();
  try {
    return { cert: fs.readFileSync(crt, 'utf8'), key: fs.readFileSync(key, 'utf8') };
  } catch {
    return null;
  }
}

/**
 * 带本机证书打对端 47984。
 * 返回 {reached,status,json,text,xmlStatus,code}：reached=false 才是网络层没通，
 * 被信任名单拒掉时是一个真的 HTTP 响应（Sunshine 门禁写 401，或 200 + XML status_code 401）。
 */
function peerHttps(host, pathName, { method = 'POST', body = null, timeout = CTL_TIMEOUT_MS } = {}) {
  return new Promise((resolve) => {
    const id = localIdentity();
    if (!id) return resolve({ reached: false, code: 'identity_missing' });
    const payload = body ? JSON.stringify(body) : null;
    const headers = payload
      ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) }
      : {};
    let req;
    try {
      req = https.request({
        host, port: PAIR_PORT, path: pathName, method, rejectUnauthorized: false,
        cert: id.cert, key: id.key, timeout, headers,
        // 0.2-20：同 pairDevice，一次一连接，避免复用被服务端关掉的 socket
        // （表现为 ECONNRESET，被误判成对端离线）。
        agent: false
      }, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try { json = text ? JSON.parse(text) : null; } catch { /* XML 门禁 */ }
          // 0.2-27：门禁拒绝有两种 XML 形态——元素 <status_code>401</status_code>
          // （部分路由/老版本）和属性 <root status_code="401" .../>（配对门 on_verify_failed
          // 不写 HTTP 状态码，HTTP 仍是 200）；新 peercheck 端点用元素 <status>403</status>。
          // 两种都要抓到，否则「HTTP 200 + XML 401」会被误判成 ok。
          const xmlEl = /<status(?:_code)?>\s*(\d+)\s*<\/status(?:_code)?>/i.exec(text || '');
          const xmlAttr = /\bstatus(?:_code)?\s*=\s*["'](\d+)["']/i.exec(text || '');
          const xmlStatus = xmlEl ? Number(xmlEl[1]) : (xmlAttr ? Number(xmlAttr[1]) : null);
          resolve({ reached: true, status: res.statusCode, json, text: text.slice(0, 400), xmlStatus });
        });
      });
    } catch (e) {
      return resolve({ reached: false, code: 'request_failed', detail: String(e && e.message).slice(0, 120) });
    }
    req.on('timeout', () => {
      const err = new Error('peer timeout');
      err.code = 'ETIMEDOUT';
      req.destroy(err);
    });
    req.on('error', (e) => {
      resolve({ reached: false, code: (e && e.code) || 'no_response', detail: String(e && e.message).slice(0, 120) });
    });
    req.end(payload || undefined);
  });
}

/* ---------- 0.7-C：被控端 /displays（配对 mTLS）----------
   0.7-B1 起 /displays 每屏带 is_primary 与 current_mode:{width,height,refresh_hz}|null，
   顶层带 vdd:{capability_version,state}。0.7-C 起客户端运行路径只用这条官方接口：
   C1 虚拟屏能力/物理屏选择、C3 跟随被控端主屏模式、C4 虚拟屏能力态。
   旧 /sml/vdd/* 七条路由已在主机 0.7-B0 退场，客户端旧源码已于 0.7-F 删除、运行路径零调用。 */
const VDD_STATE_UNKNOWN = 'unknown';
const VDD_STATE_TEXT = {
  driver_missing: '被控端未安装虚拟显示驱动（需在被控端安装 SunMoonLink 自带的 ZakoVDD）',
  driver_unreachable: '被控端虚拟显示驱动已安装但控制接口没有响应',
  unsupported_platform: '被控端系统不支持虚拟屏（仅 Windows 被控端支持）'
};

async function fetchPeerDisplays(host) {
  if (!host) return { reached: false, ok: false, code: 'no_host', error: '没有主机地址', displays: null, vdd: null };
  const r = await peerHttps(host, '/displays', { method: 'GET', timeout: 8000 });
  if (!r.reached) {
    return {
      reached: false, ok: false, code: r.code || 'no_response',
      error: `连不上被控端（${r.code || 'no_response'}${r.detail ? '：' + r.detail : ''}）`,
      displays: null, vdd: null
    };
  }
  const gate = r.xmlStatus || ((r.status === 401 || r.status === 403) ? r.status : 0);
  if (r.status === 200 && r.json && r.json.status_code === 200 && Array.isArray(r.json.displays)) {
    const displays = r.json.displays.filter((x) => x && typeof x === 'object').map((x, i) => {
      const cm = x.current_mode;
      const cw = cm ? Number(cm.width) : 0;
      const ch = cm ? Number(cm.height) : 0;
      const chz = cm ? Number(cm.refresh_hz) : 0;
      // 0.8-B2：current_mode.max_fps = 该分辨率下显示模式支持的最高刷新率（链路侧上限，
      // 整数 Hz）；缺值/旧主机未上报为 null，不做默认值猜测。
      const cmaxRaw = (cm && cm.max_fps !== undefined && cm.max_fps !== null) ? Number(cm.max_fps) : NaN;
      const cmax = (Number.isFinite(cmaxRaw) && cmaxRaw > 0) ? Math.round(cmaxRaw) : null;
      return {
        index: i,
        deviceId: String(x.device_id || ''),
        displayName: String(x.display_name || ''),
        friendlyName: String(x.friendly_name || ''),
        isPrimary: x.is_primary === true,
        currentMode: (cm && Number.isFinite(cw) && cw > 0 && Number.isFinite(ch) && ch > 0 && Number.isFinite(chz) && chz > 0)
          ? { width: Math.round(cw), height: Math.round(ch), refreshHz: Math.round(chz), maxFps: cmax }
          : null,
        width: Math.round(Number(x.width) || 0),
        height: Math.round(Number(x.height) || 0),
        refreshHz: Math.round(Number(x.refresh_hz) || 0)
      };
    });
    // 0.8-B：/displays 读数落日志（两字段消费落点之一，含 current_mode.max_fps）。
    try {
      writeRenderLog(`displays source=/displays count=${displays.length} ` + displays.map((d) =>
        `${d.displayName || d.deviceId || '-'}:` + (d.currentMode
          ? `${d.currentMode.width}x${d.currentMode.height}@${d.currentMode.refreshHz} max_fps=${d.currentMode.maxFps === null ? 'null' : d.currentMode.maxFps}`
          : 'no_mode')
      ).join(' | '));
    } catch (_) { /* 诊断日志失败不影响功能 */ }
    let vdd = null;
    if (r.json.vdd && typeof r.json.vdd === 'object') {
      vdd = {
        capability_version: Math.max(0, Math.round(Number(r.json.vdd.capability_version) || 0)),
        state: (typeof r.json.vdd.state === 'string' && r.json.vdd.state) ? r.json.vdd.state : VDD_STATE_UNKNOWN
      };
    }
    return { reached: true, ok: true, status: r.status, displays, vdd };
  }
  let code = 'displays_bad_response';
  let error = `被控端 /displays 返回异常（HTTP ${r.status}${r.xmlStatus ? ' xml=' + r.xmlStatus : ''}）`;
  if (gate === 401 || gate === 403) {
    code = 'not_paired';
    error = '主机不认本机配对证书（请重新配对）';
  } else if (r.status === 404) {
    code = 'no_displays_route';
    error = '被控端不支持 /displays（主机版本过旧，需要 0.4-51 及以上）';
  }
  return { reached: true, ok: false, code, error, status: r.status, xmlStatus: r.xmlStatus || null, displays: null, vdd: null };
}

/* ---------- 0.12 卡2：被控端 /display-modes（配对 mTLS）----------
   GET /display-modes?device_id=<GUID>（主机 0.12-1 起提供，与 /displays 同一套配对 mTLS 鉴权）。
   返回该屏 Windows 上报的全部模式 [{width,height,refresh_hz}]。
   任何失败（400/404/409/500/501/超时/证书问题）一律回退到 /displays 该屏 current_mode 单条，
   source='fallback'，不抛异常到界面、不弹窗。
   缓存按（配对设备 + display device_id）记，只作「读不到时」的兜底；
   每次查询 / 每次挂载都先重读真实能力并覆盖缓存，不把一次结果记成永久结论。 */
const DISPLAY_MODES_CACHE = new Map(); // key -> { displayName, modes:[{width,height,refresh_hz}], at }
function displayModesCacheKey(devId, host, displayId) {
  return `${String(devId || host || '').toLowerCase()}|${String(displayId || '').toLowerCase()}`;
}
function normalizeDisplayModes(arr) {
  const out = [];
  if (!Array.isArray(arr)) return out;
  for (const m of arr) {
    if (!m || typeof m !== 'object') continue;
    const w = Math.round(Number(m.width) || 0);
    const h = Math.round(Number(m.height) || 0);
    const hz = Math.round(Number(m.refresh_hz) || 0);
    if (!(w > 0 && h > 0 && hz > 0)) continue;
    out.push({ width: w, height: h, refresh_hz: hz });
  }
  return out;
}
async function fetchPeerDisplayModes({ host, devId, displayId } = {}) {
  const hostS = String(host || '').trim();
  const displayS = String(displayId || '').trim();
  const key = displayModesCacheKey(devId, hostS, displayS);
  if (!hostS || !displayS) {
    return { ok: false, source: 'fallback', displayName: '', modes: [], error: '缺少主机地址或显示器 device_id' };
  }
  let hostErr = '';
  let displayName = '';
  let modes = [];
  let r = null;
  try {
    r = await peerHttps(hostS, `/display-modes?device_id=${encodeURIComponent(displayS)}`, { method: 'GET', timeout: 8000 });
  } catch (e) {
    r = { reached: false, code: 'request_failed', detail: String((e && e.message) || e).slice(0, 120) };
  }
  if (r && r.reached && r.status === 200 && !r.xmlStatus && r.json && r.json.success === true && Array.isArray(r.json.modes)) {
    const list = normalizeDisplayModes(r.json.modes);
    if (list.length > 0) {
      modes = list;
      displayName = String(r.json.display_name || r.json.friendly_name || '');
      DISPLAY_MODES_CACHE.set(key, { displayName, modes: list.slice(), at: Date.now() });
      try {
        writeRenderLog(`display-modes host=${hostS} device_id=${displayS} source=host ok=1 count=${list.length} display=${displayName || '-'}`);
      } catch (_) { /* 诊断日志失败不影响功能 */ }
      return { ok: true, source: 'host', displayName, modes: list, error: '' };
    }
    hostErr = '主机返回了空的模式列表';
  } else if (!r || !r.reached) {
    hostErr = `连不上被控端（${(r && r.code) || 'no_response'}${r && r.detail ? '：' + r.detail : ''}）`;
  } else if (r.status === 404 && !(r.json && r.json.error_code === 'display_not_found')) {
    hostErr = '被控端不支持 /display-modes（主机版本过旧）';
  } else if ((r.status === 401 || r.status === 403) || r.xmlStatus === 401 || r.xmlStatus === 403) {
    hostErr = '主机不认本机配对证书（请重新配对）';
  } else {
    const code = (r.json && (r.json.error_code || r.json.status_code)) || ('HTTP ' + r.status);
    hostErr = `被控端 /display-modes 失败（${code}）`;
  }
  // 失败一律回退到 /displays 该屏 current_mode 单条
  let d = null;
  try {
    d = await fetchPeerDisplays(hostS);
  } catch (_) { d = null; }
  const disp = (d && d.ok && Array.isArray(d.displays))
    ? d.displays.find((x) => x.deviceId && x.deviceId.toLowerCase() === displayS.toLowerCase())
    : null;
  if (disp && disp.currentMode && disp.currentMode.width > 0 && disp.currentMode.height > 0) {
    const cm = disp.currentMode;
    const single = [{ width: cm.width, height: cm.height, refresh_hz: cm.refreshHz }];
    const name = disp.displayName || disp.friendlyName || '';
    try {
      writeRenderLog(`display-modes host=${hostS} device_id=${displayS} source=fallback ok=1 count=1 mode=${cm.width}x${cm.height}@${cm.refreshHz} reason=${hostErr}`);
    } catch (_) { /* ignore */ }
    return { ok: true, source: 'fallback', displayName: name, modes: single, error: hostErr };
  }
  // /display-modes 与 /displays 都读不到：才用缓存兜底（缓存只存上一次真实枚举结果）
  const cached = DISPLAY_MODES_CACHE.get(key);
  if (cached && Array.isArray(cached.modes) && cached.modes.length) {
    try {
      writeRenderLog(`display-modes host=${hostS} device_id=${displayS} source=fallback ok=1 count=${cached.modes.length} from=cache reason=${hostErr}`);
    } catch (_) { /* ignore */ }
    return { ok: true, source: 'fallback', displayName: cached.displayName || '', modes: cached.modes.map((x) => ({ ...x })), error: hostErr };
  }
  const why2 = (d && !d.ok)
    ? `；/displays 也失败：${d.error || d.code || ''}`
    : '；/displays 里没有这块屏的 current_mode';
  try {
    writeRenderLog(`display-modes host=${hostS} device_id=${displayS} source=fallback ok=0 count=0 reason=${hostErr}${why2}`);
  } catch (_) { /* ignore */ }
  return { ok: false, source: 'fallback', displayName: '', modes: [], error: `${hostErr}${why2}` };
}

/** C4：把一次 /displays 结果翻成能力态；不缓存、不把一次失败记死。 */
function hostVddCapabilityFromDisplays(host, d) {
  const checked_at = new Date().toISOString();
  if (!d || !d.ok) {
    return {
      ok: false, host, reached: !!(d && d.reached), code: (d && d.code) || 'displays_failed',
      state: '', capability_version: 0, error: (d && d.error) || '读取被控端 /displays 失败', checked_at
    };
  }
  if (!d.vdd) {
    return {
      ok: false, host, reached: true, code: 'vdd_capability_missing', state: '',
      capability_version: 0, error: '被控端主机版本过旧，未上报虚拟屏能力（/displays 无 vdd 字段）', checked_at
    };
  }
  const state = d.vdd.state;
  const capability_version = d.vdd.capability_version;
  const ready = state === 'ready';
  const error = ready ? '' : (VDD_STATE_TEXT[state] || `被控端虚拟屏不可用（状态：${state || '-'}）`);
  return { ok: ready, host, reached: true, code: ready ? 'ok' : state, state, capability_version, error, checked_at };
}

async function hostVddCapability(host) {
  return hostVddCapabilityFromDisplays(host, await fetchPeerDisplays(host));
}

/** C3：跟随被控端只认 /displays 里 is_primary=true 的那块屏的 current_mode。
   不取数组第一条、不取 /serverinfo FsDisplayModes 字典序、拿不到就拒绝，绝不回退固定默认值。 */
function resolveFollowFromDisplaysData(d) {
  if (!d || !d.ok) {
    return { ok: false, reached: !!(d && d.reached), code: (d && d.code) || 'displays_failed', error: `读取被控端显示器列表失败：${(d && d.error) || '未知原因'}` };
  }
  const primaries = d.displays.filter((x) => x.isPrimary === true);
  if (primaries.length === 0) return { ok: false, reached: true, code: 'no_primary', error: '被控端 /displays 没有 is_primary=true 的屏幕' };
  if (primaries.length > 1) return { ok: false, reached: true, code: 'primary_ambiguous', error: `被控端 /displays 有 ${primaries.length} 块 is_primary=true 的屏幕，无法确定跟随主屏` };
  const p = primaries[0];
  if (!p.currentMode) return { ok: false, reached: true, code: 'no_current_mode', error: `被控端主屏 ${p.displayName || p.deviceId || '-'} 未上报当前模式（current_mode=null）` };
  return {
    ok: true, reached: true,
    width: p.currentMode.width, height: p.currentMode.height, refreshHz: p.currentMode.refreshHz,
    maxFps: p.currentMode.maxFps === undefined ? null : p.currentMode.maxFps,
    display: { deviceId: p.deviceId, displayName: p.displayName, friendlyName: p.friendlyName, index: p.index },
    source: '/displays is_primary=true current_mode'
  };
}

/* 0.7-F：0.3-41/0.3-42/0.3-44/0.3-47 的旧 /sml/vdd/* 客户端源码（vddStatus/vddPrepare/vddConfirm/vddClearManual/
   vddRestore/vddRestoreIfArmed/startVddBeat/stopVddBeat/vddRestoreHostDisplay、vddArmed/vddBeatTimer/
   VDD_DEFAULT_MODE/VDD_BEAT_MS/vddFailureText）已整体删除；虚拟屏会话改由主机官方路径
   （/displays.vdd + launch useVdd=1 + 主机 display_device 收尾）负责。这里只保留 doMount 用的判定。 */
function vddWanted(opts) {
  /* 0.7-D D3 / 0.7-D-R E1：extend（customScreenMode=4）和 exclusive（customScreenMode=3）都走官方 VDD 路径（useVdd=1）；physlock 不走 VDD；physical 不走。 */
  return !!opts && (opts.mode === 'extend' || opts.mode === 'exclusive' ||
    opts.vddMode === 'extend' || opts.vddMode === 'exclusive');
}


/* 0.7-D D4：0.3-42 T05 的「启动时把老配置 physlock/exclusive 重置为 physical」已删除；
   独占两档已接通，老配置里的 mode 原样保留并可直接发起对应会话。 */

/** 申请控制权。ok=false 时 code 可能是 occupied（by=对方名字）/ not_paired / unreachable
 *  0.2-23：返回里带 verdict（ok/revoked/offline/unknown），由主进程统一落盘。 */
async function peerClaim(host) {
  if (!host) return { ok: false, code: 'bad_host', verdict: 'unknown' };
  const claimPath = '/sml/session/claim';
  /* 0.3-06l V6b V2 A3：控制权申请打点。计时用单调时钟 process.hrtime.bigint()，
     不拿 Date.now() 的差值当耗时（系统时间被校正时会算出负数或跳变）。
     只记 host / 时长 / 结果码，不记请求体。 */
  const startedAt = new Date().toISOString();
  const t0 = process.hrtime.bigint();
  const r = await peerHttps(host, claimPath, { body: { action: 'claim' } });
  // 0.2-27：配对门拒绝 claim 的实测形态有两种——显式 HTTP 401/403，或 HTTP 200 +
  // XML <root status_code="401" .../>（on_verify_failed 不写 HTTP 状态码，见基底
  // src/nvhttp.cpp）。peerHttps 已把元素/属性两种 XML 状态解析成 xmlStatus，
  // classifyPeer 据此落 revoked。若抓到其它不明形态，classifyPeer 只给 unknown，
  // 绝不靠猜写 revoked；被删判定的唯一权威是 /sml/peercheck 探活。
  const verdict = classifyPeer(r, claimPath);
  const durationMs = Math.round(Number(process.hrtime.bigint() - t0) / 1e6);
  const claimLog = (res) => {
    appLog('INFO', `[SMLClaim] host=${host} start=${startedAt} end=${new Date().toISOString()} `
      + `duration_ms=${durationMs} ok=${res.ok ? 1 : 0} code=${res.code || '-'} verdict=${verdict}`);
    return res;
  };
  if (!r.reached) return claimLog({ ok: false, code: r.code, detail: r.detail, verdict });
  if (r.status === 404) return claimLog({ ok: false, code: 'peer_old_version', verdict }); // 老版本：unknown，不动 revoked
  if (verdict === 'revoked') return claimLog({ ok: false, code: 'not_paired', verdict });
  if (!r.json) return claimLog({ ok: false, code: 'bad_response', verdict });
  if (r.json.ok === true) return claimLog({ ok: true, verdict });
  // 200 + ok:false = 对方在线、只是不给控制权（occupied 等）：verdict 仍是 ok，不算被删
  return claimLog({ ok: false, code: String(r.json.reason || 'refused'), by: String(r.json.by || ''), verdict });
}

/** 交还控制权：只有当前持有者有效，别人交还只会拿到 not_controller */
async function peerRelease(host) {
  if (!host) return { ok: false, code: 'bad_host' };
  const r = await peerHttps(host, '/sml/session/claim', { body: { action: 'release' } });
  if (!r.reached) return { ok: false, code: r.code, detail: r.detail };
  if (r.status === 404) return { ok: false, code: 'peer_old_version' };
  if (!r.json) return { ok: false, code: r.status === 409 ? 'not_controller' : 'bad_response' };
  return r.json.ok === true ? { ok: true } : { ok: false, code: String(r.json.reason || 'refused') };
}

/* ---------- 0.2-23：一次探活的结果只有四档 ----------
 *   ok      = 200（含 XML 200）：对方名单里还有本机 → 清 revoked
 *   revoked = 401/403（含 XML 401/403）：对方明确删了本机 → 标 revoked
 *   offline = 超时 / ECONNREFUSED / ECONNRESET / DNS 失败 → 只算离线，绝不标被删
 *   unknown = 500 / 404 / 200 但 XML 既非 200 也非 401/403 → 原样不动
 *
 * 0.2-27 硬约束（锁死，勿改）：/serverinfo 是免鉴权端点，配对门拒绝它时 HTTP 状态
 * 仍是 200（body 为 XML status_code=401 属性）。它的任何「已到达」响应一律只能算
 * unknown —— 禁止用它清 revoked，也禁止用它写 revoked。探活权威端点已改为
 * /sml/peercheck（mTLS：名单内 200 / 不在名单显式 403 XML）。本分支只为锁住旧
 * 调用点，任何人不得再把 /serverinfo 当权威判据。
 */
function classifyPeer(r, pathName) {
  /* 0.2-28：判定规则整体搬到 main/peer-state.js（纯函数，可单测）。
     这里只做转发，避免「验收跑的是 A 版、线上跑的是 B 版」。 */
  return peerState.classifyPeer(r, pathName);
}

/** 落盘唯一入口（revoked 的写/清都走这里，渲染层一行都不写）。
 *  0.2-28：写入时一律带 revokedAt（这次判断被确认的时刻），清除时把它归零。
 *  offline/unknown 保持原状。 */
function applyPeerVerdictById(id, kind) {
  if (!configStore || !id || (kind !== 'revoked' && kind !== 'ok')) return false;
  const dev = configStore.listDevices().find((d) => d.id === id);
  if (!dev) return false;
  const patch = peerState.verdictPatch(dev, kind, Date.now());
  if (!Object.keys(patch).length) return false;
  configStore.updateDevice(id, patch);
  const shown = 'revoked' in patch ? patch.revoked : dev.revoked;
  appLog('INFO', `PeerVerdict id=${id} host=${dev.host || '-'} kind=${kind} revoked=${!!shown} revokedAt=${patch.revokedAt || 0}`);
  return true;
}

function applyPeerVerdictByHost(host, kind) {
  if (!configStore || !host) return false;
  const dev = configStore.listDevices().find((d) => !d.self && String(d.host || '') === String(host));
  return dev ? applyPeerVerdictById(dev.id, kind) : false;
}

/** 正面证据清 revoked 的统一出口：三条清除路径（串流成功 / peercheck enabled / 时间衰减）
 *  都从这里落盘并推一行给渲染层，保证「清掉之后界面上也不再是灰点」。 */
function clearRevokedById(id, reason) {
  if (!configStore || !id) return false;
  const dev = configStore.listDevices().find((d) => d.id === id);
  if (!dev || !dev.revoked) return false;
  const r = reason === 'decay_ttl' ? peerState.clearByDecay(dev, Date.now())
    : reason === 'peercheck_enabled' ? peerState.clearByPeercheck(dev, Date.now())
      : peerState.clearByStream(dev, Date.now());
  if (!r) return false;
  configStore.updateDevice(id, r.patch);
  appLog('INFO', `PeerClear id=${id} host=${dev.host || '-'} reason=${r.reason} revokedAt=${dev.revokedAt || 0}→0`);
  pushPeerStatus(id, 'ok', true);
  return true;
}

function clearRevokedByHost(host, reason) {
  if (!configStore || !host) return false;
  const dev = configStore.listDevices().find((d) => !d.self && String(d.host || '') === String(host));
  return dev ? clearRevokedById(dev.id, reason) : false;
}

/** 时间衰减扫描：revoked 超过 TTL 没被再次确认 → 降级 unknown（只提示不阻断）。
 *  启动、每次设备列表同步、每次探活前都会扫一遍，保证「旧墓碑」不会把用户挡在门外。 */
function decayRevokedDevices(source = 'sync') {
  if (!configStore) return 0;
  let n = 0;
  for (const d of configStore.listDevices()) {
    if (d.self || !d.revoked) continue;
    if (!peerState.shouldDecay(d, Date.now())) continue;
    if (clearRevokedById(d.id, 'decay_ttl')) {
      n += 1;
      appLog('INFO', `PeerDecay id=${d.id} host=${d.host || '-'} source=${source} ttl=${peerState.REVOKED_TTL_MS}ms → unknown（只提示不阻断）`);
    }
  }
  return n;
}

/** 只更新一行：渲染层收到后做行级 DOM 修改，不整页 render、不 toast。 */
function pushPeerStatus(id, status, changed) {
  broadcastHosts('devices:peer', { id, status, changed: !!changed, at: Date.now() });
}

/* ---------- 0.2-28 T2.1：启动迁移 ----------
 * 只处理「明显错值」：peerUuid == 本机自己的 uuid（0.9-C3：同机自配对的自条目 uuid 除外）。
 * 置空，然后什么都不拦：卡片还是已配对，串流照起，
 * 用户点一次配对（或下一次 devices:sync 按证书对齐）就把值补回来。
 * 0.9-C3：不再写 needsRepair（旧的脏标记没有界面消费方，config 层读回时直接丢弃）。
 * 这里刻意不做「认出所有错值」的尝试——认不出来的错值最多是删设备时退化到 name/ip 兜底，
 * 而误判会直接把用户锁死，代价不对等。 */
async function migrateDeviceState(source = 'startup') {
  if (!configStore) return;
  let certs = [];
  try {
    if (hostManager && hostManager.api) {
      const r = await hostManager.api.clients();
      certs = (r && (r.named_certs || r.named_devices || r.clients)) || [];
    }
  } catch {
    certs = [];
  }
  migratePeerUuids(certs, source);
  // 同一时机扫一遍时间衰减：老配置里没有 revokedAt 的墓碑在这里就降级
  decayRevokedDevices(source);
}

/** 迁移主体（certs 由调用方给，避免重复读本机名单）。
 *  启动时被控端服务可能还没起、clients() 会失败，所以设备列表同步也会再调一次。 */
function migratePeerUuids(certs, source) {
  if (!configStore) return 0;
  const identity = localSelfIdentity(certs, true);
  let n = 0;
  for (const d of configStore.listDevices()) {
    if (d.self) continue;
    const m = peerState.migratePeerUuid(d, identity.allSet, identity);
    if (!m) continue;
    configStore.updateDevice(d.id, m.patch);
    n += 1;
    appLog('WARN', `迁移：peerUuid 是本机自己的 uuid，已置空 id=${d.id} host=${d.host || '-'} was=${m.from} source=${source}（卡片仍是已配对，不阻断串流）`);
  }
  return n;
}

/* ---------- 0.2-23 通道 B：探活队列（事件驱动，零定时器） ----------
 * 触发只有五个：配对返回 / 进设备详情 / 点连接失败 / 启动后首次前台 / blur→focus 且离开 ≥3 秒。
 * 每台 60 秒冷却、并发 2、单次 1.5 秒；没有「每隔 N 秒检查」，失败也不延时重试。 */
const PROBE_COOLDOWN_MS = 60000;
const PROBE_MAX_CONCURRENT = 2;
const probeQueue = [];          // [{ id, why }]
const probeActive = new Set();  // 正在飞的设备 id
const probeAt = new Map();      // id -> 上次真正发起的时间戳
let probeRuns = 0;
let probeSkips = 0;
let probeQueuePeak = 0;

function requestProbe(id, why = 'event') {
  if (!configStore || !id) return false;
  const dev = configStore.listDevices().find((d) => d.id === id);
  if (!dev || dev.self || !dev.paired || !dev.host) return false;
  if (probeActive.has(id) || probeQueue.some((q) => q.id === id)) return false;
  const last = probeAt.get(id) || 0;
  if (Date.now() - last < PROBE_COOLDOWN_MS) {
    probeSkips += 1;
    return false;
  }
  probeQueue.push({ id, why });
  if (probeQueue.length > probeQueuePeak) probeQueuePeak = probeQueue.length;
  pumpProbes();
  return true;
}

function pumpProbes() {
  while (probeActive.size < PROBE_MAX_CONCURRENT && probeQueue.length) {
    const job = probeQueue.shift();
    probeActive.add(job.id);
    probeAt.set(job.id, Date.now());
    probeRuns += 1;
    peerProbe(job.id)
      .catch((e) => appLog('WARN', `SMLProbe 异常 id=${job.id} ${e && e.message}`))
      .then(() => {
        probeActive.delete(job.id);
        pumpProbes();
      });
  }
}

async function peerProbe(id) {
  const dev = configStore ? configStore.listDevices().find((d) => d.id === id) : null;
  if (!dev || !dev.host) return;
  // 0.2-27：探活权威端点改为 /sml/peercheck（mTLS）。/serverinfo 免鉴权，其 200
  // 不能证明本机仍在对方信任名单（配对门拒绝时也是 200 + XML 401），已在 classifyPeer
  // 锁死为 unknown。peercheck：200→ok、403(含 XML403)→revoked、网络错误→offline 不动字段、
  // 404→unknown 不动字段。
  const probePath = '/sml/peercheck';
  // 0.2-28：探活前先做一次时间衰减扫描——旧墓碑不该再挡住这一轮判断
  decayRevokedDevices('probe');
  const r = await peerHttps(dev.host, probePath, { method: 'GET', timeout: PROBE_TIMEOUT_MS });
  const kind = classifyPeer(r, probePath);
  /* 0.2-28 T2.3：主机是官方 0.2.0（没有 /sml/peercheck）时，404 只能算「不知道」。
     不动字段、不阻断串流，但必须留一行人能看懂的说明——这行措辞是验收口径，别改。 */
  if (peerState.isPeercheckMissing(r)) {
    appLog('INFO', `${peerState.PEERCHECK_MISSING_LOG} id=${id} host=${dev.host} path=${probePath} code=http_404`);
  }
  const changed = applyPeerVerdictById(id, kind);
  // 原始状态码 + XML/body 片段入 app 日志，供 docs/evidence 逐条取证
  const bodySnippet = String(r.text || '').replace(/\s+/g, ' ').slice(0, 160);
  appLog('INFO', `SMLProbe id=${id} host=${dev.host} status=${kind} changed=${changed} code=${r.reached ? 'http_' + r.status : r.code} xml=${r.xmlStatus == null ? '-' : r.xmlStatus} body=${bodySnippet}`);
  // 只更新这一行：渲染层收到后做行级 DOM 修改，不整页 render、不 toast
  pushPeerStatus(id, kind, changed);
}

function requestProbeAll(why = 'event') {
  if (!configStore) return;
  for (const d of configStore.listDevices()) requestProbe(d.id, why);
}

/* 取消：界面已经不再提供「停止等待」，这里只做兜底，让还在飞的那一次立刻作废 */
let pairBusy = false;

/* 0.5-B5：配对成功后记住「这台主机的证书指纹」，给 hostCaps 缓存当键。
   落点有两个：
     1) 设备列表里同 host 的老记录（上次配对时还没有 certFp 的）就地补写；
     2) 本次新卡的 devices:add / devices:update 在写盘时补进 certFp（渲染层不用知道这件事）。
   指纹只从对端证书算，跟 IP 无关；拿不到就对端证书没带 → 不写、当次只走实时值。 */
const pendingCertFp = new Map(); // host -> fp
function rememberPeerCertFp(host, fp) {
  const h = String(host || '').trim();
  const f = String(fp || '').trim().toLowerCase();
  if (!h || !/^[0-9a-f]{64}$/.test(f)) return;
  pendingCertFp.set(h, f);
  if (!configStore) return;
  try {
    for (const d of configStore.listDevices()) {
      if (d && d.host === h && !d.certFp) configStore.updateDevice(d.id, { certFp: f });
    }
  } catch (e) {
    appLog('WARN', `配对：certFp 补写老设备失败 host=${h} ${e && e.message}`);
  }
}

function cancelPair() {
  return { ok: true, code: pairBusy ? 'cancelled' : 'idle' };
}

async function pairDevice(payload) {
  const host = String((payload && payload.host) || '').trim();
  const password = String((payload && payload.password) || '');
  const formName = String((payload && payload.name) || '').trim();
  const isIPv4 = /^(25[0-5]|2[4-9]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[4-9]\d|1\d\d|[1-9]?\d)){3}$/.test(host);
  const pwOk = /^[A-Za-z0-9]{4,16}$/.test(password);

  if (!isIPv4) return { ok: false, code: 'bad_host' };
  if (!pwOk) return { ok: false, code: 'bad_password_format' };
  if (pairBusy) return { ok: false, code: 'pairing_busy' };

  const { crt } = localClientCertPaths();
  let certPem = '';
  try {
    certPem = fs.readFileSync(crt, 'utf8');
  } catch {
    appLog('ERROR', `devices:pair 失败：本机客户端证书不存在 ${crt}`);
    return { ok: false, code: 'identity_missing' };
  }
  if (!certPem.includes('BEGIN CERTIFICATE')) {
    appLog('ERROR', 'devices:pair 失败：本机客户端证书内容异常');
    return { ok: false, code: 'identity_missing' };
  }

  const cfg = configStore ? configStore.get() : {};
  const deviceName = String(formName || cfg.hostDeviceName || DEFAULT_DEVICE_NAME).slice(0, 24);

  pairBusy = true;
  appLog('INFO', `devices:pair 开始 host=${host} name=${deviceName}`, [password]);
  let r;
  try {
    r = await postPairRequest(host, password, certPem, deviceName);
  } finally {
    pairBusy = false;
  }

  if (!r.ok) {
    appLog('WARN', `devices:pair 结束 code=${r.reason} host=${host} ${r.detail || ''}`);
    return { ok: false, code: r.reason === 'local_identity_missing' ? 'identity_missing' : r.reason };
  }

  // 老版本对端没有这条路由：门禁吐的是 XML（HTTP 200 + status_code 401），不是 JSON
  if (!r.json) {
    appLog('WARN', `devices:pair 结束 code=peer_old_version host=${host} status=${r.status}`);
    return { ok: false, code: 'peer_old_version', detail: r.text };
  }

  if (r.status === 429) {
    const wait = Number(r.json.retry_after) || 60;
    appLog('WARN', `devices:pair 结束 code=locked host=${host} retry_after=${wait}`);
    return { ok: false, code: 'locked', retryAfter: wait };
  }
  if (r.status === 401) {
    const code = r.json.error === 'no_secret' ? 'no_secret' : 'bad_password';
    appLog('WARN', `devices:pair 结束 code=${code} host=${host}`);
    return { ok: false, code };
  }
  if (r.status === 403) {
    /* 0.2-23：403 是对方明确拒掉本机证书（被删过）→ 落 revoked。
       401 是配对密码错，不在这里处理——密码打错不等于对方删了本机。 */
    appLog('WARN', `devices:pair 结束 code=peer_rejected host=${host} status=403`);
    applyPeerVerdictByHost(host, 'revoked');
    return { ok: false, code: 'peer_rejected' };
  }
  if (r.status === 404) {
    appLog('WARN', `devices:pair 结束 code=peer_old_version host=${host} status=404`);
    return { ok: false, code: 'peer_old_version' };
  }
  /* 0.2-20：对端回的是它自己的 client.crt（能和本机互相发起连接的那张），
     cert 字段是老的 server.crt，只留给老客户端。新对端优先用 client_cert。 */
  const hasClientCert = typeof r.json.client_cert === 'string' && r.json.client_cert.includes('BEGIN CERTIFICATE');
  const hasLegacyCert = typeof r.json.cert === 'string' && r.json.cert.includes('BEGIN CERTIFICATE');
  if (r.status !== 200 || (!hasClientCert && !hasLegacyCert)) {
    appLog('WARN', `devices:pair 结束 code=pair_failed host=${host} status=${r.status} body=${String(r.text).slice(0, 200)}`);
    return { ok: false, code: 'pair_failed' };
  }

  const peerCert = hasClientCert ? r.json.client_cert : r.json.cert;
  const peerCertKind = hasClientCert ? 'client' : 'legacy_server';
  /* 0.5-B5：这台主机的证书指纹（hostCaps 的键）。配对这一刻是唯一稳拿对端证书的地方。 */
  const peerCertFp = certFingerprint(peerCert);
  rememberPeerCertFp(host, peerCertFp);
  const peerName = String(r.json.name || '').trim();
  /* 对端给本机证书登记的那条记录的 uuid（在对方那台机器上）。仅用于日志/排查：
     本机删证书要用的是「对端证书在本机名单里的 uuid」，即下面 importClient 的返回值。 */
  const peerUuidOnPeer = String(r.json.uuid || '').slice(0, 64);
  const displayName = pickDeviceName(formName, peerName);

  // 落一份临时副本供排查：只写 .crt，任何分支都不写 .key
  try {
    fs.writeFileSync(path.join(os.tmpdir(), `sml-peer-${host}.crt`), peerCert, 'utf8');
  } catch (e) {
    appLog('WARN', `配对：临时证书写入失败: ${e && e.message}`);
  }

  let bidirectional = false;
  let bidirReason = 'local_host_unavailable';
  /* 对端证书在本机信任名单里的 uuid：删除设备时要按它摘除（0.2-11） */
  let peerUuid = '';
  if (hostManager && hostManager.api) {
    try {
      // 0.3-45 B1：导入本机信任表必须带本机配对密码（与 /sml/pair 同闸）。
      // 这里取的是「本机」密码（safeStorage 解密后的内存值），不是用户输入的对端密码。
      const imp = await hostManager.api.importClient(displayName, peerCert, cfg.pairingPassword);
      if (imp && imp.status === true) {
        bidirectional = true;
        bidirReason = '';
        /* 0.2-28：peerUuid 只认「对端证书在本机信任名单里的 uuid」。
           r.json.uuid 是对方给「本机证书」登记的 uuid，属于另一套命名空间，
           拿它当本机键会导致：删设备摘不掉证书、名单里找不到它于是被误标 revoked、
           下一轮刷新又从头错一遍。所以：
             1) 优先用 importClient 的返回值；
             2) 老主机只回 status 不回 uuid 时，按证书正文在本机名单里反查；
             3) 都不行就留空（空值不参与吊销判定，删除还有 name/ip 兜底），
                绝不回退到 uuidOnPeer。 */
        const resolved = await resolveLocalTrustUuid(peerCert);
        const identity = localSelfIdentity(null, true);
        /* 0.9-C3：同机自配对（host 指向本机 + 对端证书就是本机身份证书）时，
           本机被控端自条目的 uuid 是合法 peerUuid，不再丢弃。 */
        const sameMachine = peerState.isLocalHost(host, identity.localAddrs) &&
          !!peerCertFp && peerCertFp === identity.localCertFp;
        peerUuid = peerState.pickPeerUuid({
          importedUuid: imp.uuid,
          resolvedUuid: resolved,
          selfSet: identity.allSet,
          selfPairSet: identity.selfPairSet,
          sameMachine
        });
        appLog('INFO', `配对：已导入对端证书 host=${host} uuid=${peerUuid || '-'} (import=${imp.uuid || '-'} byCert=${resolved || '-'}) name=${displayName} kind=${peerCertKind} uuidOnPeer=${peerUuidOnPeer || '-'}` +
          (peerUuid ? '' : '（本机名单里查不到可用 uuid，peerUuid 留空待同步补齐）'));
        if (imp.uuid && !peerUuid) {
          appLog('WARN', `配对：importClient 回的 uuid 是本机自己的，已丢弃 host=${host} uuid=${imp.uuid}`);
        }
      } else {
        bidirReason = 'import_rejected';
        appLog('WARN', `配对：导入本机信任名单被拒 host=${host} body=${JSON.stringify(imp).slice(0, 200)}`);
      }
    } catch (e) {
      // 0.3-45 B1：401 可能是配对密码闸（bad_password/no_secret/缺 password），
      // 与本地 token 失效区分开；429 是共享限流桶锁定。错误码不含密码，可记日志。
      let gateCode = '';
      try { gateCode = e && e.body ? JSON.parse(e.body).error : ''; } catch { /* 非 JSON 响应 */ }
      if (e && e.status === 429) {
        bidirReason = 'local_pairing_locked';
      } else if (e && (e.status === 401 || e.status === 403)) {
        bidirReason = ['bad_password', 'no_secret', 'password required'].includes(gateCode)
          ? 'local_pairing_gate'
          : 'local_token';
      } else if (e && e.code === 'ECONNREFUSED') {
        bidirReason = 'host_service_down';
      } else {
        bidirReason = 'import_failed';
      }
      appLog('WARN', `配对：导入本机信任名单失败 host=${host} reason=${bidirReason} gate=${gateCode || '-'} err=${e && e.message}`);
    }
  }

  /* 0.2-23：配对成功 = 200 + 对方证书 → 对方信任名单里有本机，清掉历史 revoked（重启后也不该再是已删除）。 */
  applyPeerVerdictByHost(host, 'ok');
  lastPairResult = { ok: true, code: 'ok', host, name: displayName, at: new Date().toISOString() };
  appLog('INFO', `devices:pair 结束 code=ok host=${host} name=${displayName} bidirectional=${bidirectional} cert=${peerCertKind}`);
  return { ok: true, code: 'ok', name: displayName, peerName, pairedName: deviceName, bidirectional, bidirReason, peerUuid, peerUuidOnPeer, peerCertKind };
}

/* 0.2-02：应用启动时调一次 smcore --gen-identity，确保本机有 client.crt。
 * 不阻塞界面；失败只写日志，不影响启动和配对（配对流程自身也会生成身份）。 */
function ensureLocalIdentity() {
  try {
    const p = spawn(STREAM_EXE, ['--gen-identity'], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let buf = '';
    p.stdout.on('data', (d) => { buf += d.toString('utf8'); });
    p.stderr.on('data', (d) => { buf += d.toString('utf8'); });
    p.on('error', (e) => appLog('WARN', `--gen-identity spawn 失败: ${e && e.message}`));
    p.on('exit', (code) => {
      if (code === 0 && /SMLIDENTITY result=ok/.test(buf)) {
        appLog('INFO', `客户端身份就绪: ${buf.trim()}`);
      } else {
        appLog('WARN', `--gen-identity 未成功退出 code=${code}: ${buf.trim().slice(0, 300)}`);
      }
    });
  } catch (e) {
    appLog('WARN', `--gen-identity 异常: ${e && e.message}`);
  }
}

/* 0.2-09b：配对不再起 smcore --pair，实现见上面 pairDevice（47984 /sml/pair）。 */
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
    /* 0.7-D D4：不再把老配置里的 physlock / exclusive 改写为 physical（legacy exclusive reset 已移除）。 */
    lagLogPath = path.join(app.getPath('userData'), 'loop-lag.log');
    try {
      fs.mkdirSync(LOG_DIR, { recursive: true });
    } catch (e) {
      console.error('LOG_DIR mkdir failed', e);
    }
    cleanupOldLogs();
    // 0.2-09b：清掉历史僵尸卡（配对没成或后来又失效的记录）。只动 paired !== true 的，写一条日志。
    try {
      const list = configStore.listDevices();
      const alive = list.filter((d) => d.paired === true);
      if (alive.length !== list.length) {
        configStore.set({ devices: alive });
        appLog('INFO', `设备列表清理：移除未配对的历史记录 ${list.length - alive.length} 条`);
      }
    } catch (e) {
      appLog('WARN', `设备列表清理失败: ${e && e.message}`);
    }
    appLog('INFO', `应用启动 version=${app.getVersion()} packaged=${app.isPackaged} electron=${process.versions.electron} userData=${app.getPath('userData')} logDir=${LOG_DIR}`);
    ensureLocalIdentity();
    startLoopLagProbe();
    registerIpc();
    registerDevHostIpc();   // 0.11 卡2：仅未打包 + SML_DEV_HOST2=1 时注册测试第二宿主入口
    hostManager = new HostManager({ app, configStore });
    registerHostIpc();
    /* 0.2-28：启动先做一轮状态迁移 + 衰减。
       - peerUuid 等于本机自己的 uuid（明显错值；0.9-C3 同机自配对除外）→ 置空，之后靠配对/同步补回；
       - revoked 没有本次确认时间或已超时 → 降级 unknown，只提示不阻断。
       这两个都是「恢复」不是「拦截」：卡片仍是已配对，仍能起流。 */
    migrateDeviceState('startup');
    // 0.2-20：订阅 core 的推送通道（一条只读长连接，不是轮询）。
    // core 没起时按 1s/3s/9s 三次退避，全失败就停手，之后只靠窗口 focus。
    devEventsConnect();
    // 0.2-09b：启动后推一次配对密码哈希；core 没起就等它起来后再推（host:start / 托盘启动都会补推）
    pushPairingSecret('启动');
    Menu.setApplicationMenu(null); // 无边框窗口不需要系统菜单

    /* 0.3-07 修订：全屏的默认快捷键先按出厂值注册一次，页面加载后用配置里的实际键位覆盖。
      退出全屏只认这一个入口（Esc 之类的误触路径已移除）。 */
    registerFullHotkey('Ctrl + Alt + F', 'startup');

    // 首次启动按配置写一次自启（默认开）；setLoginItemSettings 幂等且会自动纠正安装路径
    applyLoginItem(configStore.get().autoStart !== false);

    // --tray（开机自启）只驻托盘，不弹主窗口；托盘菜单可随时打开主界面
    if (!startToTray) createMainWindow();

    // 托盘：唯一图标。状态只在启动、服务起停、菜单弹出前、主窗显示/聚焦、配置变更后刷新
    trayMod.createTray(trayOpts({ status: { state: 'stopped' }, primaryIp: null }));
    trayAlive = true;
    refreshTray();

    // 0.2-09 首次运行：不再弹第二个窗口；主窗口加载后打开「+」弹窗并停在「连接其他设备」。
    // --tray 开机自启只驻托盘，不主动弹窗。
    if (!startToTray && hostManager.needsSetup()) openPairDialog('client', true);

    // 0.3-45 A1b：升级后首次启动仍是默认密码时，弹一次原生提示（异步、不阻塞）。
    // --tray 驻托盘模式也允许弹（parent 为 null），用户点「修改」时再唤起主窗口。
    maybePromptDefaultPairingPassword();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
    });
  });

  /* ---------- 0.3-48 卡 1：退出路径（唯一一处，别的分支不许自己 app.exit） ----------
   * 顺序固定：先优雅收尾（让主机收屏）→ 再退进程；收尾最多 QUIT_GRACE_MS，超时就强退。
   * 强退兜底是硬定时器，不依赖任何网络/子进程回调，所以断网时也一定会退。 */
  function forceQuit(why) {
    for (const p of sessionProcs) {
      appLog('WARN', `强退前清子进程 pid=${p && p.pid} why=${why}`);
      try { p.kill(); } catch { /* 已经退了 */ }
    }
    sessionProcs.clear();
    trayAlive = false;
    try { trayMod.destroyTray(); } catch { /* 已销毁 */ }
    appLog('WARN', `强退 app.exit(0) why=${why}`);
    // app.exit 不走 before-quit/will-quit，上面几步就是它要的全部收尾
    app.exit(0);
  }

  app.on('before-quit', (event) => {
    appLog('INFO', `应用退出 before-quit reason=${quitReason}`);
    try { globalShortcut.unregisterAll(); } catch { /* 已注销 */ }
    stopTopmostWatch(); // 0.10 卡7：退出流程清掉置顶判定/巡检定时器
    devEventsStop();
    if (quitReady) {
      if (configStore) configStore.flush();
      return;
    }
    quitReady = true;
    // Holding the quit for a moment is the only way smcore gets to run its own teardown
    // (LiStopConnection + /cancel). Killing the child on quit leaves the host BUSY.
    event.preventDefault();
    // 托盘先收掉：退出过程里不许再留一个图标（以前关窗不退、图标也在，用户只能去任务管理器杀）
    trayAlive = false;
    try { trayMod.destroyTray(); } catch { /* 已销毁 */ }
    stopAllSessions(quitReason, QUIT_GRACE_MS);
    if (quitDeadline) clearTimeout(quitDeadline);
    // 兜底比预算晚半秒：正常收尾先走完，走不完就强退
    quitDeadline = setTimeout(() => forceQuit('quit-timeout'), QUIT_GRACE_MS + 500);
    quitDeadline.unref?.();
    Promise.race([renderExit, new Promise((resolve) => setTimeout(resolve, QUIT_GRACE_MS))]).then(() => {
      if (configStore) configStore.flush();
      app.quit();
    });
  });

  app.on('will-quit', () => {
    // 走到这里说明收尾已经完成，兜底定时器没用了
    if (quitDeadline) { clearTimeout(quitDeadline); quitDeadline = null; }
    stopTopmostWatch(); // 0.10 卡7：退出流程再兜一道，保证巡检定时器不残留
    trayAlive = false;
    try { trayMod.destroyTray(); } catch { /* 已销毁 */ }
  });

  app.on('window-all-closed', () => {
    /* 0.3-48：以前这里 `if (trayAlive) return;`——托盘一建好，关窗就只关窗口不退进程，
       主进程就地变幽灵（A 机残留 41848 就是这么来的）。现在只有 --tray（开机自启）才允许驻托盘，
       普通启动关窗一律真退出；驻托盘时真退出走托盘菜单「退出 SunMoonLink」（tray.js:40）。 */
    if (startToTray) return;
    quitReason = 'window closed';
    if (process.platform !== 'darwin') app.quit();
  });
}
