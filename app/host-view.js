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
      if (typeof VIDEO !== 'undefined') VIDEO.hostHide = dialogOpen() || selfVisible();
    } catch (e) { /* VIDEO 尚未初始化时忽略 */ }
  }

  /* ---------------- 「本机」详情页几块 ---------------- */
  function selfBlocks() {
    return `
    <div class="host-blocks" id="hostSelfBlocks">
      <div class="panel host-block">
        ${row('服务状态', 'core 以 Windows 服务运行；这里不轮询，点「刷新」才更新', `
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

      <div class="panel host-block">
        ${row('串流屏幕', '选择串流哪一块物理屏；保存时会把分辨率 / 刷新率适配设为「不操作」', `
          <div class="host-display">
            <select class="sel" id="hostDisplaySelect"></select>
            <button class="btn-mini" data-host-act="display-save">保存选屏</button>
            <span class="host-saveout" id="hostDisplaySaveOut"></span>
          </div>
          <div class="host-warn" id="hostDisplayWarn" hidden></div>
          <div class="host-warn" id="hostDisplayDiff" hidden></div>
          <div class="host-ok" id="hostDisplaySync" hidden></div>
          <div class="host-mute" id="hostDisplayCurrent"></div>
          <div class="host-mute" id="hostDisplayRec"></div>`)}
      </div>

      <div class="panel host-block">
        ${row('已配对设备', '名称与 UUID；后端暂无删除接口，不做移除', `
          <div class="host-clients" id="hostClients"><span class="host-mute">读取中…</span></div>`)}
      </div>

      <div class="panel host-block">
        ${row('core 日志', '已过滤服务包装层噪声；默认折叠，点刷新拉取最近 120 行', `
          <details class="host-logs-details">
            <summary>展开 core 日志</summary>
            <div style="margin-top:8px"><button class="btn-mini" data-host-act="logs-refresh">刷新日志</button></div>
            <pre class="host-logs-pre" id="hostLogs">—</pre>
          </details>`)}
      </div>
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

  function paintClients(cs) {
    const box = $('hostClients');
    if (!box) return;
    const list = Array.isArray(cs) ? cs : [];
    if (!list.length) { box.innerHTML = '<span class="host-mute">暂无已配对设备</span>'; return; }
    box.innerHTML = list.map((c) =>
      `<div class="host-client"><span>${esc(c.name || '—')}</span><span class="mono">${esc(c.uuid || '—')}</span></div>`
    ).join('');
  }

  async function loadSelfData() {
    if (!selfVisible()) return;
    const h = hostApi();
    if (!h) return;
    try { paintSelfStatus(await h.status()); } catch (e) { /* ignore */ }
    try { paintClients(await h.clients()); } catch (e) { /* ignore */ }
    loadDisplays();
  }

  /* ---- 选屏（搬自 host.html loadDisplays，ID 换成本页前缀） ---- */
  async function loadDisplays() {
    const sel = $('hostDisplaySelect');
    if (!sel) return;
    const warn = $('hostDisplayWarn'), diff = $('hostDisplayDiff'), sync = $('hostDisplaySync'),
      out = $('hostDisplaySaveOut');
    out.textContent = ''; out.className = 'host-saveout';
    diff.hidden = true; diff.textContent = '';
    sync.hidden = true; sync.textContent = '';
    let st;
    try {
      st = await hostApi().displays();
    } catch (e) {
      sel.innerHTML = '<option>读取失败</option>'; sel.disabled = true;
      warn.hidden = false; warn.textContent = '读取屏幕列表失败：' + ((e && e.message) || '未知错误');
      return;
    }
    if (st.serviceDown) {
      sel.innerHTML = '<option>服务未运行</option>'; sel.disabled = true;
      warn.hidden = false;
      warn.textContent = '核心服务未运行或 47990 接口不通，无法枚举屏幕。先点上方「启动服务」。';
      $('hostDisplayCurrent').textContent = '';
      $('hostDisplayRec').textContent = '';
      return;
    }
    const items = st.items || [];
    sel.innerHTML = '';
    if (!items.length) {
      sel.innerHTML = '<option>未枚举到物理屏幕</option>'; sel.disabled = true;
    } else {
      for (const it of items) {
        const opt = document.createElement('option');
        opt.value = it.name;
        const res = it.width && it.height ? ` · ${it.width}×${it.height}` : '';
        const prim = it.primary ? '（主屏）' : '';
        opt.textContent = `${it.name}${res}${prim}`;
        opt.dataset.deviceId = it.device_id || '';
        opt.dataset.width = String(it.width || 0);
        opt.dataset.height = String(it.height || 0);
        opt.dataset.x = String(it.x || 0);
        opt.dataset.y = String(it.y || 0);
        sel.appendChild(opt);
      }
      sel.disabled = items.length <= 1;
      if (st.selectedName) sel.value = st.selectedName;
    }
    if (st.warning) { warn.hidden = false; warn.textContent = st.warning; }
    else { warn.hidden = true; warn.textContent = ''; }
    if (st.diffFromPersisted) {
      const persistedName = st.persisted && st.persisted.selected ? st.persisted.selected.name : '';
      diff.hidden = false;
      diff.textContent = `与上次选择不同，已按实际配置显示：配置文件当前为 ${st.selectedName || '（空）'}，上次界面保存的是 ${persistedName || '（无记录）'}。`;
    }
    if (st.sync && st.sync.attempted) {
      sync.hidden = false;
      sync.className = 'host-ok' + (st.sync.ok ? '' : ' err');
      sync.textContent = st.sync.ok
        ? `已按解析结果把实际采集屏同步写入配置：${st.sync.from || '（空）'} → ${st.sync.to}（重启服务后生效）。`
        : `自动同步写回配置失败：${st.sync.error || '未知错误'}，请手动选择并保存。`;
    }
    const c = st.conf || {};
    const selItem = (st.items || []).find((i) => i.name === st.selectedName);
    const freqTxt = selItem && selItem.freq ? `，当前模式 ${selItem.width}×${selItem.height}@${selItem.freq}` : '';
    $('hostDisplayCurrent').textContent =
      `当前配置 output_name = ${c.output_name || '（空，core 自动选第一块）'}${freqTxt}；` +
      `分辨率适配 = ${c.resolution_change || '默认 automatic'}，刷新率适配 = ${c.refresh_rate_change || '默认 automatic'}`;
    const rec = st.selected;
    if (rec && rec.recommended && rec.recommended.width) {
      $('hostDisplayRec').textContent =
        `选中屏原生 ${rec.width}×${rec.height}，建议客户端请求 ${rec.recommended.width}×${rec.recommended.height}` +
        `（等比缩放，客户端加黑边，不要为填满画面而拉伸）。`;
    } else {
      $('hostDisplayRec').textContent = '';
    }
  }

  async function saveDisplay() {
    const sel = $('hostDisplaySelect');
    const opt = sel && sel.selectedOptions && sel.selectedOptions[0];
    const out = $('hostDisplaySaveOut');
    if (!opt || !opt.value) { out.textContent = '没有可保存的屏幕'; out.className = 'host-saveout err'; return; }
    const payload = {
      name: opt.value,
      device_id: opt.dataset.deviceId || '',
      width: Number(opt.dataset.width) || 0,
      height: Number(opt.dataset.height) || 0,
      x: Number(opt.dataset.x) || 0,
      y: Number(opt.dataset.y) || 0
    };
    out.textContent = '保存中…'; out.className = 'host-saveout';
    try {
      const r = await hostApi().saveDisplay(payload);
      if (r && r.ok) {
        out.textContent = '已保存，下次串流生效（若正在串流请断开重连）。';
        loadDisplays();
      } else {
        out.textContent = '保存失败：' + ((r && r.error) || '未知错误');
        out.className = 'host-saveout err';
      }
    } catch (e) {
      out.textContent = '保存异常：' + ((e && e.message) || '未知错误');
      out.className = 'host-saveout err';
    }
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
    if (self && !wasSelfVisible) loadSelfData();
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
    if (selfVisible()) loadSelfData();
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
      else if (act === 'display-save') { await saveDisplay(); }
      else if (act === 'logs-refresh') { await refreshLogs(); }
      else if (act === 'go-self') { goSelfService(); }
    } catch (err) { console.warn('[host-view] act=' + act, err); }
  });

  /* ---------------- 主进程托盘 / 首次运行 → 打开「+」弹窗 ---------------- */
  if (window.sunmoon && window.sunmoon.onOpenPair) {
    window.sunmoon.onOpenPair((p) => {
      p = p || {};
      if (typeof askAdd === 'function') askAdd(null);
      onDialogOpen();
      if (p.segment === 'host' && typeof addShowTab === 'function') addShowTab('host');
    });
  }

  window.HostView = {
    selfBlocks,
    onRender,
    onDialogOpen,
    onDialogClose,
    refreshAll,
    updateHide
  };

  installHooks();
  // 首屏 render() 在本脚本加载前已执行一次，补一次渲染把本机几块注入。
  try { if (typeof render === 'function') render(); } catch (e) { console.warn('[host-view] initial render', e); }
})();
