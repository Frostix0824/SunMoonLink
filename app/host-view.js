'use strict';

/* 0.2-09 单窗口：被控端能力并入主窗口（原 app/host.html + main/host-preload.js）。
 *  - 「+」弹窗下半段「允许其他设备连接」：本机地址 / 唯一 ID / 提交对方 4 位 PIN
 *  - 「本机」详情页 viewSelf 四块：服务状态 / 串流屏幕 / 已配对设备 / core 日志
 *  - 5 秒轮询只在「本机」详情页可见或「+」弹窗打开时运行，切走即停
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
  function needPoll() { return selfVisible() || dialogOpen(); }

  /* ---------------- 轮询控制器（5s，按需启停） ---------------- */
  const Poll = { timer: null, active: false, ticks: 0 };

  function startPolling(reason) {
    if (Poll.active) return;
    Poll.active = true;
    Poll.ticks = 0;
    console.warn('[host-poll] start reason=' + reason);
    pollTick();
    Poll.timer = setInterval(pollTick, 5000);
  }
  function stopPolling(reason) {
    if (!Poll.active) return;
    Poll.active = false;
    clearInterval(Poll.timer);
    Poll.timer = null;
    console.warn('[host-poll] stop reason=' + reason + ' ticks=' + Poll.ticks);
  }
  function updatePolling(reason) {
    if (needPoll()) startPolling(reason || 'show');
    else stopPolling(reason || 'hide');
  }

  async function pollTick() {
    const h = hostApi();
    if (!h) return;
    Poll.ticks++;
    // 串行：status → addresses → identity → clients（沿用 host.html refresh 顺序）
    try {
      const st = await h.status();
      paintSelfStatus(st);
      fillDialogStatus(st);
    } catch (e) { /* 服务未起 / 47990 不通：静默，下轮再试 */ }
    try {
      const a = await h.addresses();
      fillDialogAddresses(a);
    } catch (e) { /* ignore */ }
    try {
      const id = await h.identity();
      fillDialogIdentity(id);
    } catch (e) { /* ignore */ }
    try {
      const cs = await h.clients();
      paintClients(cs);
    } catch (e) { /* ignore */ }
  }

  /* ---------------- 原生 overlay 隐藏（rect 0x0） ---------------- */
  function updateHide() {
    try {
      if (typeof VIDEO !== 'undefined') VIDEO.hostHide = dialogOpen() || selfVisible();
    } catch (e) { /* VIDEO 尚未初始化时忽略 */ }
  }

  /* ---------------- 「本机」详情页四块 ---------------- */
  function selfBlocks() {
    return `
    <div class="host-blocks" id="hostSelfBlocks">
      <div class="panel host-block">
        ${row('服务状态', 'core 以 Windows 服务运行；状态随 5 秒轮询刷新', `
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

  /* ---------------- 「+」弹窗下半段 ---------------- */
  function fillDialogAddresses(a) {
    const big = $('hostAddrBig'), alias = $('hostAddrAlias'), tb = $('hostAddrTable');
    if (!big) return;
    big.textContent = a.primary || '未找到局域网地址';
    const prim = (a.list || []).find((x) => x.ip === a.primary);
    alias.textContent = prim ? `${prim.alias}${prim.description ? ' · ' + prim.description : ''}` : '';
    if (tb) {
      tb.innerHTML = '';
      for (const x of a.list || []) {
        const tr = document.createElement('tr');
        tr.innerHTML = `<td class="mono">${esc(x.ip)}</td><td>${esc(x.alias)}</td>` +
          `<td>${x.virtual ? '虚拟网卡（' + esc(x.reason || '') + '）' : '局域网'}</td>`;
        tb.appendChild(tr);
      }
    }
  }
  function fillDialogIdentity(id) {
    const el = $('hostUniqueId');
    if (el) el.textContent = id.uniqueid || '（还没生成身份）';
  }
  function fillDialogStatus(st) {
    const seg = $('hostPairSeg'), down = $('hostSvcDown'), pin = $('hostPin'), submit = $('hostPinSubmit');
    if (!down) return;
    const running = st.state === 'running';
    down.hidden = running;
    if (seg) seg.classList.toggle('is-down', !running);
    if (pin) pin.disabled = !running;
    if (submit) submit.disabled = !running;
  }

  async function submitHostPin() {
    const inp = $('hostPin'), out = $('hostPinOut');
    const pin = (inp && inp.value || '').trim();
    if (!/^\d{4}$/.test(pin)) { if (out) out.textContent = '请输入 4 位数字'; return; }
    try {
      const r = await hostApi().savePin(pin, '');
      if (out) out.textContent = r && r.status ? 'PIN 已提交' : '提交失败';
    } catch (e) {
      if (out) out.textContent = '提交异常：' + ((e && e.message) || '未知错误');
    }
  }

  function goSelfService() {
    if (typeof closeAdd === 'function') closeAdd();
    const me = Object.values(typeof DEVICES !== 'undefined' ? DEVICES : {}).find((d) => d.self);
    if (me && typeof openDevice === 'function') openDevice(me.id);
    setTimeout(() => {
      const el = $('hostSelfBlocks');
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 140);
  }

  function onDialogOpen() {
    updatePolling('dialog-open');
    updateHide();
    const h = hostApi();
    if (!h) return;
    h.status().then(fillDialogStatus).catch(() => {});
    h.addresses().then(fillDialogAddresses).catch(() => {});
    h.identity().then(fillDialogIdentity).catch(() => {});
  }
  function onDialogClose() {
    updatePolling('dialog-close');
    updateHide();
  }

  /* ---------------- render / 弹窗钩子 ---------------- */
  function onRender() {
    updatePolling('render');
    updateHide();
    if (selfVisible()) loadSelfData();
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
        setTimeout(onDialogOpen, 0);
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

  /* ---------------- 事件委托 ---------------- */
  document.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-host-act]');
    if (!btn) return;
    const act = btn.dataset.hostAct;
    try {
      if (act === 'svc-start') { await hostApi().start(); setTimeout(pollTick, 1500); }
      else if (act === 'svc-stop') { await hostApi().stop(); setTimeout(pollTick, 1500); }
      else if (act === 'display-save') { await saveDisplay(); }
      else if (act === 'logs-refresh') { await refreshLogs(); }
      else if (act === 'pin-submit') { await submitHostPin(); }
      else if (act === 'go-self') { goSelfService(); }
    } catch (err) { console.warn('[host-view] act=' + act, err); }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target && e.target.id === 'hostPin') submitHostPin();
  });

  /* ---------------- 主进程托盘 / 首次运行 → 打开「+」弹窗 ---------------- */
  if (window.sunmoon && window.sunmoon.onOpenPair) {
    window.sunmoon.onOpenPair((p) => {
      p = p || {};
      if (typeof askAdd === 'function') askAdd(null);
      setTimeout(() => {
        onDialogOpen();
        const seg = $('hostPairSeg');
        if (p.segment === 'host' && seg) seg.scrollIntoView({ block: 'start' });
        else {
          const top = document.querySelector('#addbox .hp-seg');
          if (top) top.scrollIntoView({ block: 'start' });
        }
      }, 90);
    });
  }

  window.HostView = {
    selfBlocks,
    onRender,
    onDialogOpen,
    onDialogClose,
    updatePolling,
    updateHide,
    pollStats: () => ({ active: Poll.active, ticks: Poll.ticks })
  };

  installHooks();
  // 首屏 render() 在本脚本加载前已执行一次，补一次渲染把本机四块注入。
  try { if (typeof render === 'function') render(); } catch (e) { console.warn('[host-view] initial render', e); }
})();
