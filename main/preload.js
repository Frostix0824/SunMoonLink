'use strict';

/**
 * Preload：主进程与渲染层之间唯一的桥。
 * 规则：只暴露明确列出的方法，绝不把 ipcRenderer、require、process 原样交给页面。
 */

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('sunmoon', {
  /** 读取应用与运行时版本信息 */
  getAppInfo: () => ipcRenderer.invoke('app:info'),

  /**
   * 0.2-10：本机硬件信息（名称 / 系统 / CPU / 显卡 / 屏幕 / 局域网 IP）。
   * 主进程取一次缓存，refresh:true 才重查；渲染层只显示，不碰系统接口。
   */
  system: {
    info: (opts) => ipcRenderer.invoke('system:info', opts || {})
  },

  /** 设置开机自启（主进程写 HKCU Run），返回 { ok, openAtLogin|skipped } */
  setAutoStart: (on) => ipcRenderer.invoke('app:set-autostart', !!on),

  /** 0.1.3-03：日志目录 / 渲染层异常转发 / 诊断信息 */
  logs: {
    open: () => ipcRenderer.invoke('logs:open'),
    renderer: (payload) => ipcRenderer.send('logs:renderer', payload),
    diagnostics: () => ipcRenderer.invoke('logs:diagnostics')
  },

  /** 无边框窗口的自绘标题栏按钮 */
  win: {
    minimize: () => ipcRenderer.invoke('win:minimize'),
    toggleMaximize: () => ipcRenderer.invoke('win:toggle-maximize'),
    close: () => ipcRenderer.invoke('win:close'),
    isMaximized: () => ipcRenderer.invoke('win:is-maximized'),
    onMaximizeChange: (cb) => {
      const handler = (_event, maximized) => cb(!!maximized);
      ipcRenderer.on('win:maximized', handler);
      return () => ipcRenderer.removeListener('win:maximized', handler);
    }
  },

  /**
   * 0.2-14 界面缩放 = 整体放大窗口：页面只报百分比，主进程改 zoomFactor + 客户区尺寸。
   * 返回 { ok, scale, width, height, content:[w,h], displayId }
   */
  ui: {
    setScale: (v) => ipcRenderer.invoke('ui:set-scale', { scale: v }),
    getScale: () => ipcRenderer.invoke('ui:get-scale')
  },

  /** 本机配置（userData/config.json） */
  config: {
    getSync: () => ipcRenderer.sendSync('config:get-sync'),
    get: () => ipcRenderer.invoke('config:get'),
    set: (data) => ipcRenderer.invoke('config:set', data),
    reset: () => ipcRenderer.invoke('config:reset')
  },

  /** T08：设备列表（落 config.json）与配对 */
  devices: {
    list: () => ipcRenderer.invoke('devices:list'),
    // 0.2-20：按「本机信任名单 + 卡片」互为镜像重建，页面可见时每 5 秒一次
    sync: () => ipcRenderer.invoke('devices:sync'),
    // 0.2-20：旧版留下的「只有证书、从没产生会话」条目，供界面一次性提示
    orphans: () => ipcRenderer.invoke('devices:orphans'),
    add: (dev) => ipcRenderer.invoke('devices:add', dev),
    update: (id, patch) => ipcRenderer.invoke('devices:update', { id, patch }),
    remove: (id) => ipcRenderer.invoke('devices:remove', id),
    clear: () => ipcRenderer.invoke('devices:clear'),
    // 返回 { ok, code }：code = ok / bad_host / bad_password_format / bad_password / no_secret /
    // locked / peer_old_version / unreachable / no_response / identity_missing / pair_failed
    pair: (opts) => ipcRenderer.invoke('devices:pair', opts),
    // 不想等了：停掉正在进行的配对，pair() 会以 code=cancelled 结束
    cancel: () => ipcRenderer.invoke('devices:paircancel')
  },

  /**
   * 0.2-11 控制权（47984 /sml/session/claim，mTLS）：
   * claim 返回 { ok } 或 { ok:false, code:'occupied', by:'对方名字' }；
   * release 返回 { ok }。全程只有这几次请求，没有轮询。
   * probe 返回 { status:'ok' | 'revoked' | 'offline' }，顺便把 revoked 落到设备记录里。
   */
  peer: {
    claim: (host) => ipcRenderer.invoke('peer:claim', { host }),
    release: (host) => ipcRenderer.invoke('peer:release', { host }),
    probe: (payload) => ipcRenderer.invoke('peer:probe', payload)
  },

  /**
   * T04 阶段 B：原生渲染画面（独立子进程，不是 Chromium 的视频层）
   * slot 用窗口客户区物理像素，主进程原样转发给 smlrender.exe。
   */
  renderer: {
    mount: (opts) => ipcRenderer.invoke('render:mount', opts),
    setRect: (slot) => ipcRenderer.invoke('render:rect', slot),
    // 任务 B 状态提示：smcore 只在变化时推 {mouse, keyboard}
    // mouse = 光标在画面里（能操作，描边亮），keyboard = 键盘在转发（状态行单独写"键盘：远端"）
    onHud: (cb) => {
      const handler = (_e, st) => cb(st);
      ipcRenderer.on('render:hud', handler);
      return () => ipcRenderer.removeListener('render:hud', handler);
    },
    // 任务 B 悬停接管：网页层只报"光标在不在画面矩形里"这一个布尔值（C++ 侧已不依赖它）
    setHover: (on) => ipcRenderer.send('render:hover', !!on),
    // 0.2-03 相对模式：点进画面 → 主进程往 smcore stdin 写 lock/unlock。
    // 只发开关，位移由 core 用 raw delta 算，渲染层绝不自己算坐标。
    lock: (payload) => ipcRenderer.invoke('render:lock', payload),
    // 0.2-11 仅观看：watch 1 = core 一个输入包都不发（画面照收），watch 0 = 恢复
    watch: (payload) => ipcRenderer.invoke('render:watch', payload),
    unmount: (info) => ipcRenderer.invoke('render:unmount', info),
    // 断线后手动重连：主进程先让主机放掉旧会话（--release），再按参数重挂。
    // 必须把 { key, slot } 透传下去：丢了 key 就重挂到默认会话，丢了 slot 就用挂载时的旧矩形
    // （实测重连后画面尺寸和首次不一致，就是这里把参数吞了）。
    reconnect: (payload) => ipcRenderer.invoke('render:reconnect', payload),
    // 0.2-04：重连中界面点「取消」，停掉自动退避计时器
    reconnectCancel: (payload) => ipcRenderer.invoke('render:reconnect-cancel', payload),
    // 0.2-04：自动重连状态事件 { key, phase: start|trying|waiting|success|failed|cancelled, ... }
    onReconnect: (cb) => {
      const handler = (_e, st) => cb(st);
      ipcRenderer.on('render:reconnect', handler);
      return () => ipcRenderer.removeListener('render:reconnect', handler);
    },
    // 自动化测试用：主进程带 SML_RENDER_AUTOMOUNT=1 启动时会发这个（平时不发）
    onAutomount: (cb) => {
      const handler = () => cb();
      ipcRenderer.on('render:automount', handler);
      return () => ipcRenderer.removeListener('render:automount', handler);
    },
    // T06 任务 6：主进程每 500ms 从 smcore 日志里解析一次真实状态
    // { width, height, fps, format, budgetKbps, videoCapKbps, bytesPerFrame, actualFps, mbps, pool }
    onStatus: (cb) => {
      const handler = (_e, status) => cb(status);
      ipcRenderer.on('render:status', handler);
      return () => ipcRenderer.removeListener('render:status', handler);
    }
  },

  /**
   * 0.2-09：被控端能力并入主窗口（原 main/host-preload.js 的 12 个 host:* 通道，通道名不变）。
   * 页面在「+」弹窗下半段与「本机」详情页使用；主进程 registerHostIpc() 未改。
   */
  host: {
    status: () => ipcRenderer.invoke('host:status'),
    start: () => ipcRenderer.invoke('host:start'),
    stop: () => ipcRenderer.invoke('host:stop'),
    addresses: () => ipcRenderer.invoke('host:addresses'),
    identity: () => ipcRenderer.invoke('host:identity'),
    clients: () => ipcRenderer.invoke('host:clients'),
    logs: (n) => ipcRenderer.invoke('host:logs', n),
    savePin: (pin, name) => ipcRenderer.invoke('host:pin', { pin, name }),
    displays: () => ipcRenderer.invoke('host:displays'),
    saveDisplay: (payload) => ipcRenderer.invoke('host:save-display', payload),
    openClient: () => ipcRenderer.invoke('host:open-client'),
    close: () => ipcRenderer.invoke('host:close'),
    openLogs: () => ipcRenderer.invoke('logs:open'),
    rendererLog: (payload) => ipcRenderer.send('logs:renderer', payload)
  },

  /** 主进程托盘 / 首次运行 → 打开「+」弹窗：payload = { segment: 'client'|'host', firstRun } */
  onOpenPair: (cb) => {
    const handler = (_e, payload) => cb(payload || {});
    ipcRenderer.on('ui:open-pair', handler);
    return () => ipcRenderer.removeListener('ui:open-pair', handler);
  }
});
