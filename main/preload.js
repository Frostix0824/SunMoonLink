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

  /** 0.3-13：本屏刷新率（hz），帧率档位置灰要用；拿不到返回 0 */
  sys: {
    screenHz: () => ipcRenderer.invoke('sys:screenHz')
  },

  /** 0.4-C：本机默认播放设备声道能力（smcore --audio-probe），声道档位置灰用；探测不到返回 ok:false */
  audio: {
    caps: (opts) => ipcRenderer.invoke('audio:caps', opts || {}),
    /* 0.11-E 卡6：设备级静音 setter 通道（数据层/脚本通道；本卡界面不加任何静音按钮）。
       同一设备所有标签/窗口共用 muted：改一次广播到全部宿主窗口（含卡8之后拖出的窗口）。 */
    setDeviceMuted: (payload) => ipcRenderer.invoke('audio:set-device-muted', payload || {}),
    deviceStates: () => ipcRenderer.invoke('audio:device-states'),
    onDeviceState: (cb) => {
      const handler = (_e, p) => cb(p);
      ipcRenderer.on('audio:device-state', handler);
      return () => ipcRenderer.removeListener('audio:device-state', handler);
    }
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
    // 0.3-07 屏幕模式：window / borderless / actual，只换窗口形态不重启会话
    setDisplayMode: (mode) => ipcRenderer.invoke('win:display-mode', { mode }),
    // 0.3-07 修订：全屏退出只认这一个系统级快捷键，键位由设置页的 opt('kFull') 决定，
    // 页面加载/改键时推过来，主进程按它重新注册（改键立即生效，不用重启）
    setFullHotkey: (expr) => ipcRenderer.invoke('win:full-hotkey', expr),
    // 全屏时页面可能拿不到按键，退出靠主进程转发的同一个快捷键
    onHotkeyFull: (cb) => {
      const handler = () => cb();
      ipcRenderer.on('hotkey:full', handler);
      return () => ipcRenderer.removeListener('hotkey:full', handler);
    },
    onMaximizeChange: (cb) => {
      const handler = (_event, maximized) => cb(!!maximized);
      ipcRenderer.on('win:maximized', handler);
      return () => ipcRenderer.removeListener('win:maximized', handler);
    },
    // 0.11-H 卡9：本窗口最小化/还原（可见性按窗口各算各的：最小化=隐藏，被别的软件盖住不算）
    onMinimized: (cb) => {
      const handler = (_event, min) => cb(!!min);
      ipcRenderer.on('win:minimized', handler);
      return () => ipcRenderer.removeListener('win:minimized', handler);
    }
  },

  /** 0.11-H 卡9：标签拖出成真独立窗口 / 合回主窗标签栏 */
  detach: {
    open: (payload) => ipcRenderer.invoke('detach:open', payload || {}),
    init: () => ipcRenderer.invoke('detach:init'),
    merge: () => ipcRenderer.invoke('detach:merge'),
    onReturned: (cb) => {
      const handler = (_e, p) => cb(p || {});
      ipcRenderer.on('detach:returned', handler);
      return () => ipcRenderer.removeListener('detach:returned', handler);
    },
    onClosed: (cb) => {
      const handler = (_e, p) => cb(p || {});
      ipcRenderer.on('detach:closed', handler);
      return () => ipcRenderer.removeListener('detach:closed', handler);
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

  /**
   * 0.11 卡2：仅开发/测试用的第二宿主窗口控制入口。
   * 主进程只在「未打包 + 环境变量 SML_DEV_HOST2=1」时注册 dev:host2 通道；
   * 正式默认路径不注册、页面无任何入口、不影响界面。
   */
  dev: {
    host2: (action) => ipcRenderer.invoke('dev:host2', String(action || ''))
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
    // 0.2-20 返工：core 推送驱动。只有四个时机各读一次（启动 / 配对返回 / 推送 / 窗口 focus），
    // 没有任何定时器；source 只用于日志打点。
    sync: (source) => ipcRenderer.invoke('devices:sync', source),
    // core 说「信任名单变了」——渲染层只重读一次列表，不在这里做别的
    onChanged: (cb) => {
      const handler = () => cb();
      ipcRenderer.on('devices:changed', handler);
      return () => ipcRenderer.removeListener('devices:changed', handler);
    },
    // 窗口重新获得焦点：推送断掉之后的唯一兜底
    onFocus: (cb) => {
      const handler = () => cb();
      ipcRenderer.on('devices:focus', handler);
      return () => ipcRenderer.removeListener('devices:focus', handler);
    },
    // 0.2-23 通道 B：主进程探活回包。渲染层只更新这一行，不整页重绘、不 toast。
    onPeerPush: (cb) => {
      const handler = (_e, p) => cb(p);
      ipcRenderer.on('devices:peer', handler);
      return () => ipcRenderer.removeListener('devices:peer', handler);
    },
    // 挂机取证：进程内计数（读了几次 clients/list、收到几条推送、重连几次），只读
    stats: () => ipcRenderer.invoke('devices:stats'),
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
   * 0.2-23：claim 必须带 id —— 被拒(not_paired)由主进程落盘 revoked，渲染层不再自己改状态。
   * probe 只入队（{ id, why }），结果走 devices.onPeerPush 推回来。
   */
  peer: {
    claim: (host, id) => ipcRenderer.invoke('peer:claim', { host, id }),
    release: (host) => ipcRenderer.invoke('peer:release', { host }),
    probe: (payload) => ipcRenderer.invoke('peer:probe', payload)
  },

  /**
   * T04 阶段 B：原生渲染画面（独立子进程，不是 Chromium 的视频层）
   * slot 用窗口客户区物理像素，主进程原样转发给 smlrender.exe。
   */
  renderer: {
    mount: (opts) => ipcRenderer.invoke('render:mount', opts),
    // 0.7-E：画质改动真生效（res/fps 自动重连；bps 先走主机 /bitrate 会话内即时，失败/自动档退回重连）
    qualityApply: (payload) => ipcRenderer.invoke('render:quality-apply', payload),
    // 0.11-B 卡3：按会话隐藏/恢复时走既有 /bitrate 通道压最低档/还原原码率（失败不重连、不阻塞切回）
    sessionBitrate: (payload) => ipcRenderer.invoke('render:session-bitrate', payload),
    // 0.7-C C4：虚拟屏能力态 = 现读被控端 /displays（配对 mTLS）的 vdd 字段（不缓存、不置灰记死）。
    vddStatus: (payload) => ipcRenderer.invoke('vdd:status', payload || {}),
    // 0.6.3-C1.5：设置页「本机虚拟屏」节只读查询本机 VDD 安装记录（HKLM\SOFTWARE\SunMoonLink\Vdd）
    vddHostRecord: () => ipcRenderer.invoke('vdd:host-record'),
    // 0.7-C：被控端 /displays 原始读数（显示方式选屏 + 能力态共用；旧 vddRestoreHostDisplay / vddClearManual 的 IPC 与客户端源码已于 0.7-C/0.7-F 移除）
    peerDisplays: (payload) => ipcRenderer.invoke('peer:displays', payload || {}),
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
    // 0.3-15 S1.3：报「这一路现在是不是真全屏」，主进程据此把提示先存成 pending、退出全屏补显示。
    hintFullscreen: (payload) => ipcRenderer.send('render:hint-fullscreen', payload || {}),
    // 0.2-03 相对模式：点进画面 → 主进程往 smcore stdin 写 lock/unlock。
    // 只发开关，位移由 core 用 raw delta 算，渲染层绝不自己算坐标。
    lock: (payload) => ipcRenderer.invoke('render:lock', payload),
    // 0.2-11 仅观看：watch 1 = core 一个输入包都不发（画面照收），watch 0 = 恢复
    watch: (payload) => ipcRenderer.invoke('render:watch', payload),
    // 0.10 卡5：菜单闸（与仅观看 watch 是两个独立位，互不覆盖）：1 = 置顶菜单打开、拦截输入并只上报首击；0 = 复位
    menuGate: (payload) => ipcRenderer.invoke('render:menugate', payload),
    // 0.10 卡5：core 菜单闸内首击左键按下（UIMENU down）→ 只服务「点画面收起置顶菜单」这一条专用通道
    onMenuFirstDown: (cb) => {
      const handler = (_e, p) => cb(p || {});
      ipcRenderer.on('render:uimenu-down', handler);
      return () => ipcRenderer.removeListener('render:uimenu-down', handler);
    },
    // 0.10 卡5：置顶菜单开着时主窗失焦到别的应用（不是点菜单窗自己）→ 通知渲染层收起菜单
    onMenuBlur: (cb) => {
      const handler = () => cb();
      ipcRenderer.on('render:menu-blur', handler);
      return () => ipcRenderer.removeListener('render:menu-blur', handler);
    },
    // 0.6-B2：仅 SML_GP_TEST=1 的虚拟手柄取证通道（正常环境主进程拒绝）
    gpTest: (payload) => ipcRenderer.invoke('render:gptest', payload || {}),
    // 0.6-B2：已识别手柄列表（core 的 PADS 行）
    pads: () => ipcRenderer.invoke('render:pads-get'),
    onPads: (cb) => {
      const handler = (_e, p) => cb(p || { count: 0, items: [] });
      ipcRenderer.on('render:pads', handler);
      return () => ipcRenderer.removeListener('render:pads', handler);
    },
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
    // 0.11-D 卡5：标签显示器编号/类型（主进程 mount 时按被控端 /displays 顺序算好回传；重连后也会刷新）
    onSessionLabel: (cb) => {
      const handler = (_e, p) => cb(p || {});
      ipcRenderer.on('render:session-label', handler);
      return () => ipcRenderer.removeListener('render:session-label', handler);
    },
    // 0.6.3-A3：用户按停流快捷键（core 的 EVT user-stop）→ 页面关闭对应标签
    onUserStop: (cb) => {
      const handler = (_e, payload) => cb(payload || {});
      ipcRenderer.on('render:user-stop', handler);
      return () => ipcRenderer.removeListener('render:user-stop', handler);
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
    },
    // 0.2-23：非致命提示（AV1 超时但判定为链路抖动时用），只 toast，不改会话状态
    onNotice: (cb) => {
      const handler = (_e, n) => cb(n);
      ipcRenderer.on('render:notice', handler);
      return () => ipcRenderer.removeListener('render:notice', handler);
    },
    // 0.3-15：超发提示（受损率高位）。只提示，主进程不会因此改任何参数；
    // 渲染层拿到事件只画一条轻提示 +「去调整」入口，别的地方一概不动。
    onBitrateHint: (cb) => {
      const handler = (_e, p) => cb(p);
      ipcRenderer.on('render:bitrate-hint', handler);
      return () => ipcRenderer.removeListener('render:bitrate-hint', handler);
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
    clientsState: () => ipcRenderer.invoke('host:clients-state'),
    logs: (n) => ipcRenderer.invoke('host:logs', n),
    savePin: (pin, name) => ipcRenderer.invoke('host:pin', { pin, name }),
    // 0.7-C C5：host:displays / host:save-display 已移除（旧本机选屏旁路；串流选屏改走 /displays + launch display_name）
    // 0.12 卡2：查某块被控端屏的全部显示模式（失败由主进程回退 /displays 该屏 current_mode 单条，不抛到界面）
    displayModes: (payload) => ipcRenderer.invoke('host:display-modes', payload || {}),
    encoderStatus: () => ipcRenderer.invoke('host:encoder-status'),
    applyEncoder: (family) => ipcRenderer.invoke('host:encoder-apply', family),
    // 0.13.1：设置页「踢人键」读写本机主机配置（只碰本机 Core）
    kickHotkeyStatus: () => ipcRenderer.invoke('host:kick-hotkey-status'),
    applyKickHotkey: (value) => ipcRenderer.invoke('host:kick-hotkey-apply', value),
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
  },

  /**
   * 0.3-07 修订：全屏浮层窗（透明置顶，专门画状态栏和悬浮球）。
   * 主窗口用 sync(payload) 推状态；浮层窗用 onState/hover/ballClick。
   * 之所以要单开一个窗：全屏画面是 core 的原生画面窗，永远盖在页面上，页面里的元素浮不上去。
   */
  chrome: {
    sync: (payload) => ipcRenderer.invoke('chrome:sync', payload),
    onState: (cb) => {
      const handler = (_e, p) => cb(p || {});
      ipcRenderer.on('chrome:state', handler);
      return () => ipcRenderer.removeListener('chrome:state', handler);
    },
    hover: (over) => ipcRenderer.send('chrome:hover', !!over),
    /* 0.10-A 卡2：主进程轮询光标位置（绕开窗口模式下 forward:true 转发丢失），浮层页用它做小件命中 */
    onCursorPos: (cb) => {
      const handler = (_e, p) => cb(p || {});
      ipcRenderer.on('chrome:cursor-pos', handler);
      return () => ipcRenderer.removeListener('chrome:cursor-pos', handler);
    },
    /* 0.11-I 卡10：球点下时把球在浮层窗 CSS 坐标里的 rect 一起带给主进程（独立窗口全屏把菜单锚到球旁） */
    ballClick: (rect) => ipcRenderer.send('chrome:ball-click', { rect: rect || null }),
    /* 0.5-B7-4：球菜单项（菜单画在浮层窗里，点了回主窗走既有 rballitem 动作）
       0.10 卡6：带被点项 rect（浮层窗 CSS 坐标），主进程换算成主窗 CSS 坐标作全屏菜单锚点 */
    ballPick: (m, rect) => ipcRenderer.send('chrome:ball-pick', { m: String(m || ''), rect: rect || null }),
    onBallPick: (cb) => {
      const handler = (_e, p) => cb(p);
      ipcRenderer.on('chrome:ball-pick', handler);
      return () => ipcRenderer.removeListener('chrome:ball-pick', handler);
    },
    onBallClick: (cb) => {
      const handler = (_e, p) => cb(p || null);
      ipcRenderer.on('chrome:ball-click', handler);
      return () => ipcRenderer.removeListener('chrome:ball-click', handler);
    },
    /* 0.10-A 卡2：中央提示框里的按钮（重试）→ 主进程转回主窗口走 videoReconnect() */
    promptAction: (action) => ipcRenderer.send('chrome:prompt-action', String(action || '')),
    onPromptAction: (cb) => {
      const handler = (_e, a) => cb(String(a || ''));
      ipcRenderer.on('chrome:prompt-command', handler);
      return () => ipcRenderer.removeListener('chrome:prompt-command', handler);
    },
    /* 0.10 卡4：全屏状态栏上的右键/点帧率 → 主进程换算坐标后转回主窗口（主窗口注册 onStatMenu） */
    statMenu: (p) => ipcRenderer.send('chrome:stat-menu', p || {}),
    onStatMenu: (cb) => {
      const handler = (_e, p) => cb(p || {});
      ipcRenderer.on('chrome:stat-menu', handler);
      return () => ipcRenderer.removeListener('chrome:stat-menu', handler);
    }
  },

  /**
   * 0.2-18 第五轮：独立置顶菜单窗（主进程创建的透明 alwaysOnTop BrowserWindow）。
   * 主窗口用 open/close/onAction/onControl/onClosed；菜单窗用 onShow/sendAction/sendControl/requestClose/ready。
   * 菜单窗里的点击/改值经主进程转发回主窗口，主窗口在原元素上 click()/派发事件复用既有动作。
   */
  menuWin: {
    open: (payload) => ipcRenderer.invoke('menu:open', payload),
    close: () => ipcRenderer.invoke('menu:close'),
    onAction: (cb) => {
      const handler = (_e, p) => cb(p);
      ipcRenderer.on('menu:action', handler);
      return () => ipcRenderer.removeListener('menu:action', handler);
    },
    onControl: (cb) => {
      const handler = (_e, p) => cb(p);
      ipcRenderer.on('menu:control', handler);
      return () => ipcRenderer.removeListener('menu:control', handler);
    },
    onClosed: (cb) => {
      const handler = () => cb();
      ipcRenderer.on('menu:closed', handler);
      return () => ipcRenderer.removeListener('menu:closed', handler);
    },
    onHoverLeave: (cb) => {
      const handler = (_e, p) => cb(p);
      ipcRenderer.on('menu:hover-leave', handler);
      return () => ipcRenderer.removeListener('menu:hover-leave', handler);
    },
    onShow: (cb) => {
      const handler = (_e, p) => cb(p);
      ipcRenderer.on('menu:show', handler);
      return () => ipcRenderer.removeListener('menu:show', handler);
    },
    sendAction: (p) => ipcRenderer.send('menu:action', p),
    sendControl: (p) => ipcRenderer.send('menu:control', p),
    sendHoverLeave: () => ipcRenderer.send('menu:hover-leave'),
    /* 0.10 卡4：主窗口→主进程→菜单窗的纯内容更新通道（不重开窗/不重定位/不抢焦点） */
    update: (p) => ipcRenderer.send('menu:update', p || {}),
    onUpdate: (cb) => {
      const handler = (_e, p) => cb(p || {});
      ipcRenderer.on('menu:update', handler);
      return () => ipcRenderer.removeListener('menu:update', handler);
    },
    requestClose: () => ipcRenderer.send('menu:close-request'),
    ready: () => ipcRenderer.send('menu:ready')
  }
});
