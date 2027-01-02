'use strict';

/**
 * 「让别人连我」这一侧的门面：服务状态、47990 接口、本机地址、日志、首次引导判定。
 * 所有能力都建立在阶段 A 的 core 上，这里不实现任何串流/协议逻辑。
 */

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { HostApi } = require('./api');
const svc = require('./service');
const net = require('./net');
const displays = require('./displays');

const GUI_AGENT_LINE = /GUI agent is not running/i;

/* ===== 0.3-04 第二刀：编码加速（本机被控端）=====
   这个开关原先叫「编码显卡」但什么都不控制（只在渲染层内存里躺着）。现在它落到本机被控端
   （core 的 sunshine.conf `encoder`）上，粒度是「编码家族」：
     - 选家族 = 让本人当被控端时这一族编码器上场；
     - 选自动 = 按 nvenc → amdvce → quicksync → 软件 的顺序逐个实测，第一个能初始化的就用。
   为什么不能叫「编码显卡」：core 的 `encoder` 只认家族（nvenc/amdvce/quicksync/software），
   没有 device index 这种「第几块卡」的说法；同一家族里有多块卡时它也自己挑。
   名字必须跟能力对上，所以界面上叫「编码加速」。 */
const ENC_FAMILIES = [
  { id: 'nvenc', label: 'NVENC', h264: 'h264_nvenc', doctor: 'encoder.nvenc' },
  { id: 'amdvce', label: 'AMF', h264: 'h264_amf', doctor: 'encoder.amdvce' },
  { id: 'quicksync', label: 'QSV', h264: 'h264_qsv', doctor: 'encoder.quicksync' },
  { id: 'software', label: '软件编码（CPU）', h264: 'libx264', doctor: 'encoder.software' }
];
const ENC_AUTO_CHAIN = ['nvenc', 'amdvce', 'quicksync', 'software'];
const encFamilyOf = (id) => ENC_FAMILIES.find((f) => f.id === id) || null;
const ENC_PROBE_TTL_MS = 5 * 60 * 1000;

/* 0.13.1：运行时接口失败时给一句中文人话，不把 HTTP 状态码和内部路径端到界面。 */
function runtimeErrorText(e) {
  const status = e && e.status;
  let msg = '';
  try {
    const j = e && e.body ? JSON.parse(e.body) : null;
    if (j) msg = j.status_message || j.error || j.message || '';
  } catch { /* 非 JSON 响应 */ }
  if (msg) return String(msg);
  if (status === 401 || status === 403) return '本机被控端验证没通过，请重启服务后再试';
  if (e && /timeout/i.test(String(e.message || ''))) return '本机被控端没响应，请稍后再试';
  return '本机被控端服务没在运行，或接口连不上';
}

const KICK_MOD_NAMES = { ctrl: 'Ctrl', control: 'Ctrl', alt: 'Alt', shift: 'Shift', win: 'Win', windows: 'Win', meta: 'Win' };
const KICK_KEY_NAMES = {
  space: 'Space', '空格': 'Space', tab: 'Tab', insert: 'Insert', delete: 'Delete', del: 'Delete',
  home: 'Home', end: 'End', pageup: 'PageUp', pagedown: 'PageDown', pause: 'Pause',
  printscreen: 'PrintScreen', esc: 'Esc', escape: 'Esc', enter: 'Enter', return: 'Enter'
};

/** 把页面录制的「Ctrl + Alt + P」规范成 Core 认的「Ctrl+Alt+P」；不支持的键给出中文原因。 */
function normalizeKickHotkey(raw) {
  const spec = String(raw || '').trim();
  if (!spec) return { ok: false, error: '先按一个键' };
  const parts = spec.split('+').map((s) => s.trim()).filter(Boolean);
  if (parts.length < 2) return { ok: false, error: '踢人键要带修饰键和一个普通按键，比如 Ctrl + Alt + P' };
  const mods = [];
  for (let i = 0; i < parts.length - 1; i++) {
    const m = KICK_MOD_NAMES[parts[i].toLowerCase()];
    if (!m) return { ok: false, error: '这个组合里有本机不支持的修饰键，请换一个' };
    if (!mods.includes(m)) mods.push(m);
  }
  const keyPart = parts[parts.length - 1];
  const lower = keyPart.toLowerCase();
  let key = '';
  if (/^[a-z]$/i.test(keyPart)) key = keyPart.toUpperCase();
  else if (/^\d$/.test(keyPart)) key = keyPart;
  else if (/^f([1-9]|1[0-9]|2[0-4])$/i.test(keyPart)) key = keyPart.toUpperCase();
  else if (KICK_KEY_NAMES[lower]) key = KICK_KEY_NAMES[lower];
  else return { ok: false, error: '这个键本机踢人用不了，请换成字母、数字、F1~F24、空格、回车这类按键' };
  if (!mods.length) return { ok: false, error: '踢人键至少要带一个 Ctrl / Alt / Shift / Win 修饰键' };
  const ordered = ['Ctrl', 'Alt', 'Shift', 'Win'].filter((m) => mods.includes(m));
  return { ok: true, value: ordered.concat(key).join('+') };
}


/** 读安装器写的 HKCU\Software\SunMoonLink\InstallDir；要求该目录下 sunshine.exe 与 config\ 都存在才采用。 */
function readInstallDirFromRegistry() {
  try {
    const out = execFileSync('reg.exe', ['query', 'HKCU\\Software\\SunMoonLink', '/v', 'InstallDir'], {
      encoding: 'utf8',
      windowsHide: true
    });
    const line = out.split(/\r?\n/).find((l) => /InstallDir/i.test(l) && /REG_SZ/i.test(l));
    if (!line) return '';
    const dir = line.split(/REG_SZ/i)[1].trim();
    if (dir && fs.existsSync(path.join(dir, 'sunshine.exe')) && fs.existsSync(path.join(dir, 'config'))) {
      return dir;
    }
  } catch {
    /* 没装过 / 读不到：走后续兜底 */
  }
  return '';
}

function resolveInstallDir(app) {
  // 1) 显式环境变量最高优先
  if (process.env.SML_HOST_DIR) return process.env.SML_HOST_DIR;
  // 2) 安装器写入的注册表目录（开发态据此探到真正在跑的那份 config，local-auth.token 才对得上，消除 401）
  const regDir = readInstallDirFromRegistry();
  if (regDir) return regDir;
  // 3) 打包态：exe 所在目录
  if (app && app.isPackaged) return path.dirname(app.getPath('exe'));
  // 4) 开发态兜底：仓库里的 host/ 目录（安装器打包的就是它）
  const local = path.join(__dirname, '..', '..', 'host');
  if (fs.existsSync(path.join(local, 'sunshine.exe'))) return local;
  // 5) 旧兜底路径
  return 'D:\\dev_fork\\sml-stageB';
}

class HostManager {
  constructor({ app, configStore = null }) {
    this.installDir = resolveInstallDir(app);
    this.configDir = path.join(this.installDir, 'config');
    this.api = new HostApi({ configDir: this.configDir });
    this.configStore = configStore; // 0.2-06：选屏持久化记录写进 Electron config.json
    this.lastError = '';
    this._statusCache = null;
    // 0.3-04 第二刀：编码器探测缓存（5 分钟，键含适配器名单）
    this._encProbe = null;
    this._encProbeInFlight = null;
    this.seedConfig();
    this.cleanTelemetryIfStopped();
  }

  /**
   * 首次运行铺模板配置。必须在 core 起之前完成：core 第一次跑会用默认值改写 apps.json，
   * 并且会往里注入一条要调用未打包 GUI 的 Big Screen 条目。
   */
  seedConfig() {
    const tpl = path.join(this.installDir, 'config-template');
    const apps = path.join(this.configDir, 'apps.json');
    if (fs.existsSync(apps) || !fs.existsSync(tpl)) return false;
    try {
      fs.mkdirSync(this.configDir, { recursive: true });
      for (const f of fs.readdirSync(tpl)) {
        const src = path.join(tpl, f);
        if (fs.statSync(src).isFile()) fs.copyFileSync(src, path.join(this.configDir, f));
      }
      return true;
    } catch {
      return false;
    }
  }

  /**
   * 0.1.3-06：没走卸载的场景（直接删目录 / 服务被外部停掉等）下，启动时若服务未运行，
   * 清掉 config\telemetry 可再生遥测目录。服务在跑时遥测可能正在写，不动；任何失败都不阻塞启动。
   */
  async cleanTelemetryIfStopped() {
    try {
      const s = await svc.query(undefined, { fresh: true });
      if (s.exists && s.state === 'running') return;
      const telDir = path.join(this.configDir, 'telemetry');
      if (!fs.existsSync(telDir)) return;
      fs.rmSync(telDir, { recursive: true, force: true });
    } catch {
      /* 权限不足 / 文件占用等：清理是尽力而为，不影响主流程 */
    }
  }

  /** 服务状态 + 接口能不能通。这是界面上「运行中 / 已停止 / 异常」的唯一来源。
   *  0.1.3：服务查询走异步 + 3 秒缓存，接口探测结果也缓存 2 秒，避免轮询把主进程咬住。 */
  async status() {
    const now = Date.now();
    if (this._statusCache && now - this._statusCache.at < 2000) return this._statusCache.out;
    const s = await svc.query();
    const out = { service: s, api: null, state: 'stopped', note: '' };
    if (!s.exists) {
      out.state = 'not-installed';
      out.note = '服务未安装';
      this._statusCache = { at: now, out };
      return out;
    }
    if (s.state !== 'running') {
      out.state = 'stopped';
      out.note = `服务${s.state === 'stopped' ? '已停止' : s.state}`;
      this._statusCache = { at: now, out };
      return out;
    }
    try {
      const tel = await this.api.telemetryStatus();
      out.api = { ok: true, telemetry: tel };
      out.state = 'running';
    } catch (e) {
      out.state = 'error';
      out.note = `服务在跑但 47990 接口不通：${e.message}`;
      this.lastError = out.note;
    }
    this._statusCache = { at: now, out };
    return out;
  }

  async start() {
    if (!(await svc.query(undefined, { fresh: true })).exists) return { ok: false, error: '服务未安装' };
    const r = await svc.start();
    this._statusCache = null;
    return { ok: r.code === 0 || /already/i.test(r.out), out: r.out };
  }

  async stop() {
    const r = await svc.stop();
    this._statusCache = null;
    return { ok: r.code === 0 || /not started|已停止/i.test(r.out), out: r.out };
  }

  async addresses({ force = false } = {}) {
    const list = await net.listAddresses({ force });
    const primary = net.primaryAddress(list);
    return { list, primary: primary ? primary.ip : null };
  }

  /** 日志尾部：默认把服务包装层那条每秒/每 30 秒刷的噪音过滤掉。 */
  logTail(lines = 200, { keepGuiAgent = false } = {}) {
    const p = path.join(this.configDir, 'sunshine.log');
    if (!fs.existsSync(p)) return { path: p, lines: [], filtered: 0 };
    const all = fs.readFileSync(p, 'utf8').split(/\r?\n/);
    const kept = [];
    let filtered = 0;
    for (const line of all) {
      if (!line) continue;
      if (!keepGuiAgent && GUI_AGENT_LINE.test(line)) {
        filtered++;
        continue;
      }
      kept.push(line);
    }
    return { path: p, lines: kept.slice(-lines), filtered };
  }

  /** 首次引导判定：core 从没在这里跑过 = 还没生成身份。 */
  needsSetup() {
    const state = path.join(this.configDir, 'sunshine_state.json');
    return !fs.existsSync(state);
  }

  identity() {
    const statePath = path.join(this.configDir, 'sunshine_state.json');
    try {
      const j = JSON.parse(fs.readFileSync(statePath, 'utf8'));
      const root = j.root || {};
      return { uniqueid: root.uniqueid || '', name: root.nickname || '' };
    } catch {
      return { uniqueid: '', name: '' };
    }
  }

  async clients() {
    try {
      const r = await this.api.clients();
      return (r && (r.named_devices || r.clients)) || [];
    } catch (e) {
      return [];
    }
  }

  /**
   * 0.2-06：枚举当前物理屏。Windows 优先 Win32 权威枚举（EnumDisplaySettings 物理分辨率/刷新率，
   * 按 \\.\DISPLAYx 与 core 精确合并），失败退 Electron screen。服务没起时 serviceDown=true。
   */
  async enumerateDisplayItems() {
    try {
      const cfg = await this.api.getConfig();
      const core = displays.parseCoreDevices(cfg.display_devices);
      const win32 = displays.win32Displays();
      if (win32.length) {
        return { items: displays.mergeWin32(core, win32), osSource: 'win32', serviceDown: false, apiError: '' };
      }
      return { items: displays.mergeDisplays(core, displays.electronScreens()), osSource: 'electron', serviceDown: false, apiError: '' };
    } catch (e) {
      return { items: [], osSource: '', serviceDown: true, apiError: String(e && e.message) };
    }
  }

  /* 0.7-C C5：旧「本机选屏」旁路（syncConfOutputName / displayStatus / saveDisplaySelection，
     写 output_name + 三个 no_operation 强制项）已删除；串流时按 /displays 的 device_id 走官方 launch display_name。 */

  /* ===================== 0.13.1：本机被控端运行控制（托盘 + 设置页） ===================== */

  /** 读当前暂停状态；接口不可达时 ok=false（外壳托盘据此灰显三项）。 */
  async admissionStatus() {
    try {
      const j = await this.api.runtimeAdmission();
      const paused = !!(j && j.paused);
      const remaining = Math.max(0, Math.round(Number(j && j.remaining_seconds) || 0));
      return { ok: true, paused, remaining_seconds: paused ? remaining : 0 };
    } catch (e) {
      return { ok: false, paused: false, remaining_seconds: 0, error: runtimeErrorText(e) };
    }
  }

  /** 暂停接受新连接；不传秒数时由 Core 按本机配置的暂停时长（默认 300 秒）处理。 */
  async admissionPause(seconds) {
    try {
      const j = await this.api.runtimePause(seconds);
      const remaining = Math.max(0, Math.round(Number(j && j.remaining_seconds) || 0));
      return { ok: true, paused: !!(j && j.paused), remaining_seconds: remaining };
    } catch (e) {
      return { ok: false, paused: false, remaining_seconds: 0, error: runtimeErrorText(e) };
    }
  }

  async admissionResume() {
    try {
      const j = await this.api.runtimeResume();
      const remaining = Math.max(0, Math.round(Number(j && j.remaining_seconds) || 0));
      return { ok: true, paused: !!(j && j.paused), remaining_seconds: remaining };
    } catch (e) {
      return { ok: false, paused: false, remaining_seconds: 0, error: runtimeErrorText(e) };
    }
  }

  /** 断开当前全部会话；没有会话时明确返回 none，不假报断开成功。 */
  async stopSessions() {
    try {
      const s = await this.api.runtimeSessions();
      const list = (s && Array.isArray(s.sessions)) ? s.sessions : [];
      const total = Number.isFinite(Number(s && s.total_sessions)) ? Number(s.total_sessions) : list.length;
      if (!total) return { ok: true, stopped: 0, none: true };
      await this.api.runtimeStopSessions();
      return { ok: true, stopped: total, none: false };
    } catch (e) {
      return { ok: false, error: runtimeErrorText(e) };
    }
  }

  /** 读本机主机配置里的踢人键（文件里没有这项时就是 Core 的默认键）。 */
  kickHotkeyStatus() {
    const map = displays.readConfMap(this.configDir);
    const has = Object.prototype.hasOwnProperty.call(map, 'kick_all_hotkey');
    const value = has ? String(map.kick_all_hotkey || '').trim() : 'Ctrl+Alt+Shift+P';
    let pauseSeconds = 300;
    if (map.kick_all_pause_seconds !== undefined) {
      const n = parseInt(String(map.kick_all_pause_seconds), 10);
      if (Number.isFinite(n) && n > 0) pauseSeconds = n;
    }
    return { ok: true, value, pauseSeconds, defaulted: !has };
  }

  /** 保存踢人键到本机主机配置（整表回提交，不抹别的键）；Core 收到后会让钩子即时按新键装。 */
  async applyKickHotkey(rawValue) {
    const norm = normalizeKickHotkey(rawValue);
    if (!norm.ok) return { ok: false, error: norm.error };
    const before = displays.readConfMap(this.configDir);
    const has = Object.prototype.hasOwnProperty.call(before, 'kick_all_hotkey');
    if (has && String(before.kick_all_hotkey || '').trim() === norm.value) {
      return { ok: true, value: norm.value, changed: false };
    }
    try {
      await this.api.setConfig({ ...before, kick_all_hotkey: norm.value });
    } catch (e) {
      return { ok: false, error: `保存失败：${runtimeErrorText(e)}` };
    }
    const after = displays.readConfMap(this.configDir);
    if (String(after.kick_all_hotkey || '').trim() !== norm.value) {
      return { ok: false, error: '保存后读回来的还是旧键位，没写进去' };
    }
    return { ok: true, value: norm.value, changed: true };
  }

  /* ===================== 0.3-04 第二刀：编码加速 ===================== */

  /** 探测结果缓存：5 分钟内复用，避免每点一次下拉都真的去初始化一遍编码器。
   *  缓存键带上 adapters 摘要，换显卡 / 换驱动后会自然失效。 */
  _encCacheKey(cfg) {
    const names = Array.isArray(cfg && cfg.adapters) ? cfg.adapters.map((a) => a && a.name).filter(Boolean) : [];
    return names.join('|');
  }

  /**
   * 真正探测：GET /api/doctor?only=encoder。
   * core 侧对每个后端都是「建一个私有编码器实例」的实初始化，不是看名字配不配；
   * 失败会带一句人话原因（如 This GPU does not support it）。
   * 返回 { at, key, results: { nvenc: {ok, reason, detail}, ... }, error }
   */
  async probeEncoders({ force = false } = {}) {
    if (this._encProbe && !force && this._encProbe.at && Date.now() - this._encProbe.at < ENC_PROBE_TTL_MS) {
      return this._encProbe;
    }
    if (this._encProbeInFlight) return this._encProbeInFlight;
    this._encProbeInFlight = (async () => {
      const cfg = await this.api.getConfig();
      const key = this._encCacheKey(cfg);
      if (!force && this._encProbe && this._encProbe.at && this._encProbe.key === key
          && Date.now() - this._encProbe.at < ENC_PROBE_TTL_MS) {
        return this._encProbe;
      }
      let json = null;
      let error = '';
      try {
        json = await this.api.doctorEncoders();
      } catch (e) {
        error = String((e && e.message) || e);
      }
      const results = {};
      for (const fam of ENC_FAMILIES) {
        results[fam.id] = { ok: false, reason: error || '未探测', detail: '' };
      }
      for (const item of ((json && json.items) || [])) {
        const hit = ENC_FAMILIES.find((f) => f.doctor === item.id);
        if (!hit) continue;
        const text = String(item.detail || '');
        // doctor 的 detail 里，能用的后端写的是能力摘要（H.264 ✓ …）；
        // 不能用的写的是「Not available here: <原因>」。
        const unavailable = /not available|does not support|could not|failed|unknown/i.test(text) && !/✓/.test(text);
        results[hit.id] = {
          ok: item.status === 'pass' && !unavailable,
          reason: unavailable ? text.replace(/^Not available here:\s*/i, '') : '-',
          detail: text
        };
      }
      this._encProbe = { at: Date.now(), key, results, error, raw: json };
      return this._encProbe;
    })().finally(() => { this._encProbeInFlight = null; });
    return this._encProbeInFlight;
  }

  /** 本机被控端当前编码状态：conf 里要求的家族 + core 运行时实际在用的 + 适配器名单。 */
  async encoderStatus() {
    const out = {
      ok: false,
      configured: '',
      active: '',
      adapters: [],
      device: '',
      streaming: false,
      families: ENC_FAMILIES.map((f) => ({ id: f.id, label: f.label })),
      error: ''
    };
    try {
      const cfg = await this.api.getConfig();
      const adapters = Array.isArray(cfg.adapters) ? cfg.adapters.map((a) => (a && a.name) || '').filter(Boolean) : [];
      out.adapters = Array.from(new Set(adapters));
      out.device = out.adapters.find((n) => !/basic render|software adapter/i.test(n)) || '';
      out.configured = String(cfg.encoder || '');
      out.active = String(cfg.active_encoder || '');
      out.ok = true;
    } catch (e) {
      out.error = String((e && e.message) || e);
      return out;
    }
    try {
      const r = await this.api.clients();
      const list = (r && (r.named_certs || r.named_devices || r.clients)) || [];
      out.streaming = list.some((c) => !!(c && c.streaming));
    } catch { /* 名单读不到就当没人在连，后面写配置那步还有一次 real 校验 */ }
    return out;
  }

  /** 停一次再起一次 core，让 conf 里的 encoder 真正进到运行时。
   *  token 会轮换，所以起来后要等 /api/config 真的能读通再返回。 */
  async restartCore() {
    const s = await svc.query(undefined, { fresh: true });
    if (!s.exists) return { ok: true, restarted: false, note: '服务未安装，写进 conf 后下次启动生效' };
    if (s.state !== 'running') return { ok: true, restarted: false, note: '服务当前没在跑，写进 conf 后下次启动生效' };
    const stop = await svc.stop();
    if (stop.code !== 0 && !/not started|已停止/i.test(stop.out)) {
      return { ok: false, restarted: false, error: `停止服务失败：${stop.out}` };
    }
    // sc stop 只是发起停止：要等它真的从 running 退下来，否则紧接 sc start 会撞 1056（已在运行）
    const stopDeadline = Date.now() + 15000;
    let st = null;
    while (Date.now() < stopDeadline) {
      st = await svc.query(undefined, { fresh: true });
      if (st.state === 'stopped' || st.state === 'not-installed') break;
      await new Promise((r) => setTimeout(r, 300));
    }
    if (!st || st.state !== 'stopped') {
      return { ok: false, restarted: false, error: `服务没停下来（当前 ${st ? st.state : 'unknown'}）` };
    }
    const start = await svc.start();
    if (start.code !== 0 && !/already/i.test(start.out)) {
      return { ok: false, restarted: false, error: `启动服务失败：${start.out}` };
    }
    this._statusCache = null;
    const deadline = Date.now() + 12000;
    while (Date.now() < deadline) {
      try {
        await this.api.getConfig();
        return { ok: true, restarted: true, note: '服务已重启，新编码器已生效' };
      } catch {
        await new Promise((r) => setTimeout(r, 300));
      }
    }
    return { ok: false, restarted: true, error: '服务已重启但 12 秒内接口没回来' };
  }

  /**
   * 套用编码家族。requested: 'auto' | 'nvenc' | 'amdvce' | 'quicksync' | 'software'。
   * 流程：有人正在串流就直接拒（重启会掐断别人的会话）→ 真探测 → 按顺序挑第一个能用的
   * → 写 conf（先读全量键再整体提交，避免抹掉别的键）→ 回读确认 → 需要时重启 core。
   * 每一步都产出一行 ENCODER 日志（由主进程落盘），不静默换家族。
   */
  async applyEncoderFamily(requested) {
    const want = String(requested || 'auto');
    if (want !== 'auto' && !encFamilyOf(want)) return { ok: false, error: `未知的编码家族：${want}`, logLines: [] };
    const logLines = [];
    const status = await this.encoderStatus();
    if (!status.ok) return { ok: false, error: `读不到本机被控端配置：${status.error}`, logLines };
    if (status.streaming) {
      return { ok: false, error: '有人正在串流这台电脑，改编码要先等他断开（会重启被控端服务）', logLines };
    }

    const probe = await this.probeEncoders({ force: true });
    const chain = want === 'auto' ? ENC_AUTO_CHAIN.slice() : [want, ...ENC_AUTO_CHAIN.filter((f) => f !== want)];
    let selected = '';
    let selectedReason = '';
    for (let i = 0; i < chain.length; i++) {
      const fam = encFamilyOf(chain[i]);
      const r = (probe.results && probe.results[fam.id]) || { ok: false, reason: '未探测' };
      const next = r.ok ? 'none' : (chain[i + 1] ? encFamilyOf(chain[i + 1]).h264 : 'none');
      logLines.push(`ENCODER try=${fam.h264} family=${fam.id} result=${r.ok ? 'ok' : 'fail'} reason=${r.ok ? '-' : (r.reason || 'unknown')} -> next=${next}`);
      if (r.ok) {
        selected = fam.id;
        break;
      }
      if (!selectedReason) selectedReason = r.reason || 'unknown';
    }
    if (!selected) {
      logLines.push(`ENCODER selected=none requested=${want} reason=所有候选实测都不可用`);
      return { ok: false, error: '所有候选编码器实测都不可用，配置没动', chain, logLines, probe };
    }

    const fam = encFamilyOf(selected);
    // 软件编码跑在 CPU 上，把显卡名写成「device」会误导人（日志里出现 device=NVIDIA 却其实是 libx264）
    const device = selected === 'software' ? 'CPU（不走显卡）' : (status.device || '（未知）');
    const fellBack = want !== 'auto' && selected !== want;
    logLines.push(`ENCODER selected=${fam.h264} family=${fam.id} device=${device} requested=${want}${fellBack ? ` fallback_reason=${selectedReason}` : ''}`);

    const before = displays.readConfMap(this.configDir);
    const needRestart = String(before.encoder || '') !== selected
      || !!(status.active && status.active !== selected);
    if (String(before.encoder || '') !== selected) {
      try {
        await this.api.setConfig({ ...before, encoder: selected });
      } catch (e) {
        return { ok: false, error: `写 /api/config 失败：${(e && e.message) || e}`, chain, logLines, probe };
      }
    }
    const after = displays.readConfMap(this.configDir);
    if (String(after.encoder || '') !== selected) {
      return {
        ok: false,
        error: `写回后 conf encoder 仍是 ${after.encoder || '（空）'}，没变成 ${selected}`,
        chain, logLines, probe
      };
    }

    const restart = needRestart
      ? await this.restartCore()
      : { ok: true, restarted: false, note: 'conf 里已经是这一族，运行时也在用，不用重启' };
    if (!restart.ok) logLines.push(`ENCODER restart=fail reason=${restart.error || 'unknown'}`);
    else if (restart.restarted) logLines.push('ENCODER restart=ok 被控端服务已重启，新编码器已生效');

    return {
      ok: true,
      requested: want,
      selected,
      family: fam.id,
      label: fam.label,
      encoderName: fam.h264,
      device,
      fellBack,
      fallbackReason: fellBack ? selectedReason : '',
      configuredBefore: String(before.encoder || ''),
      restarted: !!restart.restarted,
      restartNote: restart.note || '',
      chain,
      probe: probe.results,
      logLines
    };
  }

}

module.exports = { HostManager, resolveInstallDir };
