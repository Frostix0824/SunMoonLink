'use strict';

/* 0.2-09 单窗口：被控端能力并入主窗口（原 app/host.html + main/host-preload.js）。
 *  - 「+」弹窗「被其他设备连接」：本机地址（默认遮住）/ 改配对密码 / 服务未起提示
 *  - 「本机」详情页 viewSelf 的几块：服务状态 / 串流屏幕 / 已配对设备 / core 日志
 *  - 0.2-09b：零定时器。数据只在三处拉：首次进界面、切到本机页或打开弹窗、点刷新按钮。
 *  - 打开弹窗 / 本机详情页时让原生 overlay 走 rect 0x0 隐藏（core 语义），关闭恢复
 * 本文件只挂全局 window.HostView 与事件委托，不重构 index.html。 */

(function () {
  const $ = (id) => document.getElementById(id);
  const hostApi = () => (window.sunmoon && window.sunmoon.host) || null;

  function escHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
  }
  const esc = (typeof window.esc === 'function') ? window.esc : escHtml;

  /* ---------------- 可见性判定 ---------------- */
  function dialogOpen() {
    const m = $('addbox');
    return !!(m && m.classList.contains('show'));
  }
  function selfVisible() {
    // 以 DOM 实测为准：#hostSelfBlocks 只在 viewSelf 渲染时存在；
    // 不依赖 S.view / S.cur，避免「主页面」返回后状态残留导致误判。
    try {
      const el = document.getElementById('hostSelfBlocks');
      return !!(el && el.isConnected && el.offsetParent !== null);
    } catch (e) { return false; }
  }

  /* ---------------- 原生 overlay 隐藏（rect 0x0） ---------------- */
  function updateHide() {
    try {
      /* 0.11-B 卡3：全局遮挡只做「+ 弹窗/本机详情页时把原生画面置 0×0」；
         串流会话的隐藏/恢复由每个会话自己的 hidden 标记（按视图/标签）决定，不再读这个全局布尔。 */
      const on = dialogOpen() || selfVisible();
      if (typeof window.smlSetOverlayHide === 'function') window.smlSetOverlayHide(on);
      else if (typeof VIDEO !== 'undefined') VIDEO.overlayHide = on;
    } catch (e) { /* VIDEO 尚未初始化时忽略 */ }
  }

  /* ---------------- 「本机」详情页几块 ---------------- */
  /* ---------------- 被控中横幅 ----------------
     0.2-15：数据源就是 47990 /api/clients/list 的 streaming（证书级状态，和授权名单是同一个对象，
     所以「谁在连」不会出现 UUID 对不上的情况）。
     core 没有「只掐断这一路会话」的接口（实测 /api/stop 返回 444），按裁决降级：
     按钮叫「停止服务」，横幅上写明会立刻断开所有正在连接的设备（实测：服务停止过程中 core 主动通知客户端终止，客户端立刻收到断连，不是等超时），验收文档记一笔。
     触发只有三处：进本机页、点刷新、窗口重获焦点 / 从最小化恢复。不加轮询、不加定时器。
     没有会话时容器是空 div（display:none），不占位。 */
  const SESS = { count: 0, names: [], at: 0, apiDown: false };
  let SESS_DISMISSED = false;   // 只存内存：本次运行点了「了解」就不再弹，重启复位

  function bannerBlock() {
    return '<div id="hostSessionBanner" style="display:none"></div>';
  }

  function paintBanner() {
    const box = $('hostSessionBanner');
    if (!box) return;
    /* 0.3-41 收尾：网页端（47990）不通时 /api/clients/list 读不到，被控中横幅不许一片空白——
       分不清「没人连」和「读不到」，就照实说「主机未响应（网页端未启用）」，带一颗刷新。 */
    if (SESS.apiDown && !SESS.count) {
      box.style.display = '';
      box.innerHTML = `
        <div class="panel host-block host-banner" style="border-color:#4a3a1f;background:#241d10">
          <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
            <span style="font-weight:600;color:#e8d3a1">主机未响应（网页端未启用）</span>
            <span class="host-mute" style="flex:1;min-width:200px">读不到 /api/clients/list，暂时无法确认是否有人在控制；服务起来后点「刷新」</span>
            <button class="btn-mini" data-host-act="sess-refresh">刷新</button>
          </div>
        </div>`;
      return;
    }
    if (!SESS.count || SESS_DISMISSED) {
      box.style.display = 'none';
      box.innerHTML = '';
      return;
    }
    const who = SESS.names.filter(Boolean).join('、');
    box.style.display = '';
    box.innerHTML = `
      <div class="panel host-block host-banner" style="border-color:#6b3a2b;background:#2a1712">
        <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
          <span style="font-weight:600;color:#ffd7c4">正在被其他设备控制${who ? '（' + esc(who) + '）' : ''}</span>
          <span class="host-mute" style="flex:1;min-width:200px">core 没有只断这一路的接口：点「停止服务」会立刻断开所有正在连接的设备</span>
          <button class="btn-mini" data-host-act="sess-stop">停止服务</button>
          <button class="btn-mini" data-host-act="sess-dismiss">了解</button>
        </div>
      </div>`;
  }

  async function refreshSession() {
    const h = hostApi();
    if (!h || typeof h.clients !== 'function') return SESS;
    /* host:clients 失败时返回 []（主进程吞掉错误），所以「通不通」单独问一次 clientsState，
       不能拿空数组当「没人连」。 */
    let apiOk = true;
    if (typeof h.clientsState === 'function') {
      try { const st = await h.clientsState(); apiOk = !!(st && st.ok); } catch (e) { apiOk = false; }
    }
    let list = [];
    try { list = await h.clients(); } catch (e) { list = []; apiOk = false; }
    const active = (Array.isArray(list) ? list : []).filter((c) => c && c.streaming);
    SESS.count = active.length;
    SESS.names = active.map((c) => String(c.name || ''));
    SESS.apiDown = !apiOk;
    SESS.at = Date.now();
    paintBanner();
    return SESS;
  }

  /** 三个触发点专用：焦点 / 可见性 / 刷新按钮，都只在本机页在眼前时才真的发请求。
      600ms 内的重复触发直接丢掉（focus 与 visibilitychange 常同时来），这不是定时器。 */
  function sessTrigger() {
    if (!selfVisible()) return;
    if (Date.now() - SESS.at < 600) return;
    refreshSession();
  }

  function selfBlocks() {
    return `
    <div class="host-blocks" id="hostSelfBlocks">
      ${bannerBlock()}
      <div class="panel host-block">
        ${row('服务状态', 'core 以 Windows 服务运行；停止服务会立刻断开所有正在连接的设备；这里不轮询，点「刷新」才更新', `
          <div class="host-svc">
            <span class="host-dot" id="hostSvcDot"></span>
            <span class="host-svc-state" id="hostSvcState">读取中…</span>
            <span class="host-svc-path" id="hostSvcPath"></span>
            <span class="host-svc-actions">
              <button class="btn-mini" data-host-act="svc-start" id="hostSvcStart">启动服务</button>
              <button class="btn-mini" data-host-act="svc-stop" id="hostSvcStop">停止服务</button>
            </span>
          </div>
          <div class="host-svc-note" id="hostSvcNote"></div>`)}
      </div>

      ${DEV ? coreLogPanel() : ''}
    </div>`;
  }

  /* ---------------- 开发模式判定 ---------------------------- */
  /* 0.2-15：core 日志只在开发态出现。判定口径：!app.isPackaged 或 SML_DEV=1（两个都认）。
   * 安装包里这块连 DOM 都不生成（不是 display:none），所以这里是字符串拼接前的短路。
   * 主进程在 app:info 里带 packaged 与 devEnv，渲染层只读，不碰 Node。 */
  let DEV = false;
  function loadDevFlag() {
    const api = window.sunmoon;
    if (!api || typeof api.getAppInfo !== 'function') return;
    Promise.resolve(api.getAppInfo()).then((i) => {
      const on = !!(i && (!i.packaged || i.devEnv));
      if (on === DEV) return;   // 只翻一次，避免重复 render
      DEV = on;
      try { if (typeof render === 'function') render(); } catch (e) { console.warn('[host-view] dev flag render', e); }
    }).catch(() => {});
  }

  function coreLogPanel() {
    return `
      <div class="panel host-block">
        ${row('core 日志', '已过滤服务包装层噪声；默认折叠，点刷新拉取最近 120 行（仅开发态可见）', `
          <details class="host-logs-details">
            <summary>展开 core 日志</summary>
            <div style="margin-top:8px"><button class="btn-mini" data-host-act="logs-refresh">刷新日志</button></div>
            <pre class="host-logs-pre" id="hostLogs">—</pre>
          </details>`)}
      </div>`;
  }

  function paintSelfStatus(st) {
    const dot = $('hostSvcDot'), state = $('hostSvcState'), path = $('hostSvcPath'),
      note = $('hostSvcNote'), bs = $('hostSvcStart'), bp = $('hostSvcStop');
    if (!dot) return;
    const map = { running: '运行中', stopped: '已停止', error: '异常', 'not-installed': '服务未安装' };
    dot.className = 'host-dot ' + (st.state || '');
    state.textContent = map[st.state] || st.state || '未知';
    path.textContent = (st.service && st.service.binPath) ? st.service.binPath : '';
    note.textContent = st.note || '';
    bs.disabled = st.state === 'running' || st.state === 'not-installed';
    bp.disabled = st.state !== 'running';
  }

  /* 已配对设备那份列表（API 保留）：0.2-15 起本机页不再画，单向对端改在左栏「其它设备」里出现 */
  async function listClients() {
    try { return await hostApi().clients(); } catch (e) { return []; }
  }

  async function loadSelfData() {
    if (!selfVisible()) return;
    paintBanner();
    const h = hostApi();
    if (!h) return;
    try { paintSelfStatus(await h.status()); } catch (e) { /* ignore */ }
  }

  async function refreshLogs() {
    const pre = $('hostLogs');
    if (!pre) return;
    pre.textContent = '加载中…';
    try {
      const r = await hostApi().logs(120);
      pre.textContent = (r.lines || []).join('\n') || '（空）';
    } catch (e) {
      pre.textContent = '读取失败：' + ((e && e.message) || '未知错误');
    }
  }

  /* ---------------- 「+」弹窗「被其他设备连接」页 ---------------- */
  /* 地址默认全遮成 _._._._；真值放在 data-ip 上，眼睛图标只切换显示，不额外请求。 */
  function fillDialogAddresses(a) {
    const box = $('addIpList');
    if (!box) return;
    const list = (a && a.list) || [];
    if (!list.length) { box.innerHTML = '<span class="host-mute">没有找到网卡地址</span>'; return; }
    // 真实网卡排前面，虚拟网卡统一沉底；sort 稳定，同类内部保持系统返回顺序
    const ordered = list.slice().sort((x, y) => (x.virtual ? 1 : 0) - (y.virtual ? 1 : 0));
    const masked = box.classList.contains('masked');
    box.innerHTML = ordered.map((x) => {
      const shown = masked ? '_._._._' : String(x.ip || '');
      const tag = x.virtual ? ' · 虚拟网卡' : '';
      return `<div class="add2-ip" data-ip="${esc(x.ip || '')}">` +
        `<span class="add2-ipv">${esc(shown)}</span>` +
        `<span class="add2-ipn">${esc(x.alias || '')}${esc(tag)}</span></div>`;
    }).join('');
  }

  function fillDialogStatus(st) {
    const down = $('hostSvcDown'), note = $('addSvcNote');
    const running = !!(st && st.state === 'running');
    if (down) down.hidden = running;
    if (note) {
      if (running) note.textContent = '';
      else note.textContent = '核心服务未运行：别的设备现在配不上来，先去本机页把服务启动。';
    }
  }

  function refreshDialog() {
    const h = hostApi();
    if (!h) return;
    h.status().then(fillDialogStatus).catch(() => {});
    h.addresses().then(fillDialogAddresses).catch(() => {});
  }

  function onDialogOpen() {
    updateHide();
    // 每次打开都回到「遮住」状态；密码框预填当前值并强制打码
    const box = $('addIpList');
    if (box) {
      box.classList.add('masked');
      box.innerHTML = '<span class="host-mute">读取中…</span>';
    }
    const ipw = $('pairPwdNew');
    if (ipw) { ipw.type = 'password'; ipw.value = '0000'; }
    if (window.sunmoon && window.sunmoon.config) {
      window.sunmoon.config.get().then((c) => {
        if (ipw && (!ipw.value || ipw.value === '0000')) ipw.value = (c && c.pairingPassword) || '0000';
      }).catch(() => {});
    }
    refreshDialog();
  }
  function onDialogClose() {
    updateHide();
  }

  /* ---------------- render 钩子：进入本机页时拉一次，之后静止 ---------------- */
  let wasSelfVisible = false;
  function onRender() {
    updateHide();
    const self = selfVisible();
    if (self && !wasSelfVisible) {
      paintBanner();       // render 刚重建容器：先用上次结果填上，避免闪一下空白
      loadSelfData();
      refreshSession();
    }
    wasSelfVisible = self;
  }

  function installHooks() {
    if (typeof window.render === 'function') {
      const origRender = window.render;
      window.render = function () {
        const r = origRender.apply(this, arguments);
        try { onRender(); } catch (e) { console.warn('[host-view] onRender', e); }
        return r;
      };
    }
    if (typeof window.askAdd === 'function') {
      const origAsk = window.askAdd;
      window.askAdd = function () {
        const r = origAsk.apply(this, arguments);
        onDialogOpen();
        return r;
      };
    }
    if (typeof window.closeAdd === 'function') {
      const origClose = window.closeAdd;
      window.closeAdd = function () {
        const r = origClose.apply(this, arguments);
        onDialogClose();
        return r;
      };
    }
  }

  /* 点左上「刷新」按钮时，本机页在眼前就顺手刷一次；不在就不多发请求 */
  function refreshAll() {
    if (selfVisible()) { loadSelfData(); refreshSession(); }
    if (dialogOpen()) refreshDialog();
  }

  /* 服务没起时从弹窗跳去本机页 */
  function goSelfService() {
    if (typeof closeAdd === 'function') closeAdd();
    const me = Object.values(typeof DEVICES !== 'undefined' ? DEVICES : {}).find((d) => d.self);
    if (me && typeof openDevice === 'function') openDevice(me.id);
    requestAnimationFrame(() => {
      const el = $('hostSelfBlocks');
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }

  /* ---------------- 事件委托 ---------------- */
  document.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-host-act]');
    if (!btn) return;
    const act = btn.dataset.hostAct;
    try {
      if (act === 'svc-start') { await hostApi().start(); await loadSelfData(); }
      else if (act === 'svc-stop') { await hostApi().stop(); await loadSelfData(); }
      else if (act === 'logs-refresh') { await refreshLogs(); }
      else if (act === 'go-self') { goSelfService(); }
      else if (act === 'sess-dismiss') {
        SESS_DISMISSED = true;   // 只关这一条，本次运行不再弹
        paintBanner();
      } else if (act === 'sess-refresh') {
        await refreshSession();   // 网页端起来后点它，横幅跟着变
      } else if (act === 'sess-stop') {
        await hostApi().stop();  // 降级：断的是所有连接，横幅上已写明
        SESS.count = 0; SESS.names = []; SESS.at = Date.now();
        paintBanner();
        await loadSelfData();
      }
    } catch (err) { console.warn('[host-view] act=' + act, err); }
  });

  /* ---------------- 主进程托盘 / 首次运行 → 打开「+」弹窗 ---------------- */
  if (window.sunmoon && window.sunmoon.onOpenPair) {
    window.sunmoon.onOpenPair((p) => {
      p = p || {};
      if (typeof askAdd === 'function') askAdd(null);
      onDialogOpen();
      if (p.segment === 'host' && typeof addShowTab === 'function') addShowTab('host');
      // 0.3-45 A1b：原生提示点「修改」→ 切到被控端面板后聚焦配对密码框，方便直接改
      if (p.focus === 'pairPwd') {
        setTimeout(() => {
          const ipw = document.getElementById('pairPwdNew');
          if (ipw) {
            ipw.focus();
            ipw.select();
          }
        }, 80);
      }
    });
  }

  /* 窗口重获焦点 / 从最小化恢复：本机页在眼前才查一次（不加轮询） */
  window.addEventListener('focus', sessTrigger);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) sessTrigger(); });

  window.HostView = {
    selfBlocks,
    listClients,
    refreshSession,
    onRender,
    onDialogOpen,
    onDialogClose,
    refreshAll,
    updateHide
  };

  installHooks();
  loadDevFlag();   // 0.2-15：core 日志是否进 DOM，由 packaged / SML_DEV 决定
  // 首屏 render() 在本脚本加载前已执行一次，补一次渲染把本机几块注入。
  try { if (typeof render === 'function') render(); } catch (e) { console.warn('[host-view] initial render', e); }
})();
