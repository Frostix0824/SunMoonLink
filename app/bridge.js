'use strict';

/**
 * T03 渲染层桥接。
 * 原型脚本（内联）负责界面与交互，本文件只做两件事：
 *   1. 启动时把 userData/config.json 里的设置套回原型的状态对象 S；
 *   2. 把用户在界面上的每一次改动写回 config.json，并提供窗口按钮 IPC。
 *
 * 加载顺序很关键：本文件在 <head> 里、原型脚本之前加载，
 * 所以能在原型第一次 render() 之前完成设置恢复（不会先闪一下默认外观）。
 */

(function () {
  // 0.2-18 第五轮：独立置顶菜单窗（main 进程以 index.html?menu=1 打开）只做菜单面板渲染与交互回传，
  // 不跑配置同步/写盘，避免第二个窗口重复落盘。
  if (new URLSearchParams(location.search).get('menu') === '1') return;
  const api = window.sunmoon || null;
  const state = {
    config: null,     // 启动时同步读到的配置
    armed: false,     // 首次渲染完成后才允许写盘
    lastJSON: ''      // 上次写盘的快照，避免无意义重复写
  };

  const clampNum = (v, min, max) => {
    const n = Number(v);
    if (!Number.isFinite(n)) return null;
    return Math.min(max, Math.max(min, n));
  };

  /* 0.3-37/0.3-38：本版本未接入手柄三项，以及设置页里「界面有、实际不生效」的那些项。
     界面已按集中清单（index.html 的 UNAVAIL_OPTS / UNAVAIL_TG）统一置灰；这里两头都掐掉：
     启动时不把它们套进界面（免得显示成「已开启」），写盘时也不带上它们（免得点一下界面就把旧值再写一遍）。
     历史遗留值留在 config.json 里，由主进程原样保住（main/config.js keepLegacyUnavail），不在这里删。
     清单要和 index.html 保持一致；新增/恢复一项时两边一起改。 */
  const UNAVAIL_OPTS = [
    'pad', 'deadzone',                                                   // 手柄（0.3-37）
    'lang', 'privMask', 'mouseSpeed', 'kb',                              // mouseSpeed/kb 0.6-B1 删界面，旧值留盘
    'micMode', 'micKey', 'micDev', 'micGain', 'fwdBps',
    'tlimit', 'aQuality', 'kBall', 'kMini'                              // 0.3-38
  ];
  const UNAVAIL_TG = [
    'rumble',                                                            // 手柄（0.3-37）
    'nosleep', 'privScreen', 'privAuto', 'winKey', 'sticky',             // winKey/sticky 0.6-B1 被系统键三态替换
    'lockPointer',                                                       // 0.6-B1：点击捕获入口按 mouseMode 语义
    'fwdOn', 'resume', 'clip', 'audioOn', 'muteRemote', 'micNs',
    'gFull', 'gBall', 'gWatch', 'gMini'                                  // 0.3-38
  ];
  const dropKeys = (obj, keys) => {
    for (const k of keys) delete obj[k];
    return obj;
  };

  /* ===================== 1. 启动时同步读配置 ===================== */
  function readConfigSync() {
    if (!api || !api.config) return null;
    try {
      return api.config.getSync();
    } catch (err) {
      console.error('[SunMoonLink] 读取配置失败', err);
      return null;
    }
  }
  state.config = readConfigSync();

  /* ===================== 2. 首次渲染前套用设置 ===================== */
  window.smlApplyConfig = function smlApplyConfig() {
    const c = state.config;
    if (!c || typeof c !== 'object') return;

    if (c.opts && typeof c.opts === 'object') dropKeys(Object.assign(S.opts, c.opts), UNAVAIL_OPTS);
    // 0.6-B1：鼠标三档 / 系统键捕获三态（旧占位值按语义迁移，脏值回落默认）
    if (S.opts.mouseMode !== undefined) {
      const m = String(S.opts.mouseMode);
      S.opts.mouseMode = (m === '使用被控端鼠标' || m === '绝对') ? '使用被控端鼠标'
        : (m === '使用主控端鼠标' || m === '相对') ? '使用主控端鼠标' : '智能';
    }
    if (S.opts.captureSysKeysMode !== undefined) {
      const k = String(S.opts.captureSysKeysMode);
      S.opts.captureSysKeysMode = (k === 'CSK_ALWAYS' || k === 'always') ? 'CSK_ALWAYS'
        : (k === 'CSK_FULLSCREEN' || k === 'fullscreen') ? 'CSK_FULLSCREEN' : 'CSK_OFF';
    }
    if (c.tg && typeof c.tg === 'object') dropKeys(Object.assign(S.tg, c.tg), UNAVAIL_TG);
    // 开机自启以主进程 canonical 字段 autoStart 为准，同步到界面开关 tg.boot
    if (typeof c.autoStart === 'boolean') S.tg.boot = c.autoStart;
    if (c.rd && typeof c.rd === 'object') Object.assign(S.rd, c.rd);
    // 0.2-19：默认迁移后 codec 可能只有 ['H.264'] 一项，不能再要求 length===3
    if (Array.isArray(c.codec) && c.codec.length > 0) S.codec = c.codec.slice();
    /* 0.3-06y：编码格式的唯一权威字段（auto / av1 / hevc / h264）。脏值丢掉，回落自动。
       注意 codec 数组（上面那一行）只用来兼容老配置，不参与任何决策，也不参与下发。 */
    if (typeof c.codecMode === 'string' && ['auto', 'av1', 'hevc', 'h264'].includes(c.codecMode)) {
      S.codecMode = c.codecMode;
    }
    /* 0.3-40：优先请求的编码格式顺序（三项）。脏值丢掉；缺的那项由页面 codecOrderCur 补在后面，
       这里不替用户决定顺序。 */
    if (Array.isArray(c.codecOrder)) {
      const ok = c.codecOrder.filter((x) => x === 'av1' || x === 'hevc' || x === 'h264');
      if (ok.length) S.codecOrder = ok.slice(0, 3);
    }
    if (typeof c.accent === 'string') S.accent = c.accent;
    if (typeof c.accentCustom === 'string') S.accentCustom = c.accentCustom;
    if (typeof c.selfPerm === 'string') S.selfPerm = c.selfPerm;
    if (typeof c.pwd === 'string') S.pwd = c.pwd;
    if (Array.isArray(c.fwdDev)) S.fwdDev = c.fwdDev.slice();
    if (c.bk && typeof c.bk === 'object') Object.assign(S.bk, c.bk);
    // 设备列表已经搬进配置：这里把主进程存的真实设备套进页面对象（首次渲染之前）
    if (Array.isArray(c.devices) && typeof smlSetDevices === 'function') smlSetDevices(c.devices);
    // 0.2-09b：本机卡片的名字就是配置里的设备名（配对时也报这个名字）
    if (typeof c.hostDeviceName === 'string' && c.hostDeviceName.trim() &&
        typeof DEVICES !== 'undefined' && DEVICES.me) {
      DEVICES.me.name = c.hostDeviceName.trim();
    }
    /* 0.3 收尾 D：配对弹窗要预填的「本机设备名」存一份独立的，别让 loadSelfHardware
       把 DEVICES.me.name 改成主机名之后把它带跑（那个是显示用的硬件名，不是配对上报名）。 */
    if (typeof c.hostDeviceName === 'string' && c.hostDeviceName.trim()) {
      S.pairName = c.hostDeviceName.trim();
    }

    if (c.ui && typeof c.ui === 'object') {
      if (typeof SET_DEFS === 'object' && SET_DEFS[c.ui.set]) S.set = c.ui.set;
    }

    // 数值兜底：配置文件被手改坏了也不至于把界面撑变形
    const fix = (obj, key, min, max) => {
      if (!obj || !(key in obj)) return;
      const v = clampNum(obj[key], min, max);
      obj[key] = v === null ? min : v;
    };
    fix(S.opts, 'scale', 100, 200);
    fix(S.opts, 'sbtnAlpha', 10, 100);
    fix(S.opts, 'mouseSpeed', 10, 200);
    fix(S.opts, 'micGain', -20, 20);
    fix(S.opts, 'deadzone', 0, 100);
    fix(S.opts, 'fwdBps', 0, 100);
    fix(S.opts, 'tlimit', 0, 100);
    fix(S.rd, 'statWinOp', 20, 100);
    fix(S.rd, 'statFullOp', 20, 100);
    fix(S.rd, 'winAlpha', 0, 100);
    fix(S.rd, 'vol', 0, 100);

    state.lastJSON = JSON.stringify(snapshot());
  };

  /* ===================== 3. 写盘 ===================== */
  function snapshot() {
    // 0.2-06：hostDisplay 由「本机」详情页选屏块经 host:save-display 单独写（0.2-09 起并入主窗口），
    // 主窗口保存设置时必须原样带回，否则整份快照覆盖会把选屏记录抹掉。
    let hostDisplay = null;
    try {
      const fresh = api && api.config && api.config.getSync ? api.config.getSync() : null;
      hostDisplay = (fresh && fresh.hostDisplay) || (state.config && state.config.hostDisplay) || null;
    } catch {
      hostDisplay = (state.config && state.config.hostDisplay) || null;
    }
    return {
      version: 1,
      // 0.3-37：手柄三项不写盘（界面已置灰，这两个键不该由界面再维护）
      opts: dropKeys({ ...S.opts }, UNAVAIL_OPTS),
      tg: dropKeys({ ...S.tg }, UNAVAIL_TG),
      autoStart: !!S.tg.boot,
      rd: S.rd,
      /* 0.3-06y：codec 数组已不是决策字段（0.3-40 起没有读者），继续原样写回只为不抹掉老配置；
         真正决定下发的是下面这行 codecMode。 */
      codec: S.codec,
      codecMode: S.codecMode || 'auto',
      codecOrder: S.codecOrder,
      accent: S.accent,
      accentCustom: S.accentCustom,
      selfPerm: S.selfPerm,
      pwd: S.pwd,
      fwdDev: S.fwdDev,
      bk: S.bk,
      hostDisplay,
      ui: { set: S.set }
    };
  }

  function save(force) {
    if (!api || !api.config || !state.armed) return;
    let json;
    try {
      json = JSON.stringify(snapshot());
    } catch (err) {
      return;
    }
    if (!force && json === state.lastJSON) return;
    state.lastJSON = json;
    api.config.set(JSON.parse(json)).catch((err) => {
      console.error('[SunMoonLink] 保存设置失败', err);
    });
  }

  /* ===================== 3.5 渲染层未捕获异常转发（0.1.3-03） ===================== */
  if (api && api.logs) {
    const sendRenderer = (level, message) => {
      try { api.logs.renderer({ level, message: String(message || '').slice(0, 4000) }); } catch (e) { /* ignore */ }
    };
    window.addEventListener('error', (e) => {
      sendRenderer('ERROR', `window.onerror: ${e.message || ''} @ ${e.filename || ''}:${e.lineno || 0}:${e.colno || 0}`);
    });
    window.addEventListener('unhandledrejection', (e) => {
      const r = e.reason;
      sendRenderer('ERROR', `unhandledrejection: ${(r && (r.stack || r.message)) || String(r)}`);
    });
  }

  /* ===================== 4. 窗口按钮 ===================== */
  function syncMaxIcon(maximized) {
    document.body.classList.toggle('is-max', !!maximized);
    const btn = document.getElementById('btnMax');
    if (btn) btn.title = maximized ? '向下还原' : '最大化';
  }

  function wireWindow() {
    if (!api || !api.win) return;
    api.win.isMaximized().then(syncMaxIcon).catch(() => {});
    if (typeof api.win.onMaximizeChange === 'function') api.win.onMaximizeChange(syncMaxIcon);
  }

  function onClick(event) {
    const el = event.target.closest('[data-act]');
    if (el) {
      const act = el.dataset.act;
      if (act === 'win-min' || act === 'win-max' || act === 'win-close') {
        if (!api || !api.win) return;
        if (act === 'win-min') api.win.minimize();
        else if (act === 'win-max') api.win.toggleMaximize().then(syncMaxIcon).catch(() => {});
        else api.win.close();
        return; // 窗口按钮不涉及设置，跳过写盘
      }
    }
    save();
  }

  /* ===================== 5. 挂事件 ===================== */
  // 必须在原型脚本把它的委托监听注册完之后再注册（同一元素上后注册的后执行），
  // 否则读到的还是改动前的状态，所以放在 DOMContentLoaded 里。
  document.addEventListener('DOMContentLoaded', function () {
    state.armed = true;
    wireWindow();
    document.addEventListener('click', onClick);
    document.addEventListener('input', function () { save(); });
    document.addEventListener('change', function () { save(); });
    document.addEventListener('pointerup', function () { save(); });
    window.addEventListener('pagehide', function () { save(true); });
  });
})();