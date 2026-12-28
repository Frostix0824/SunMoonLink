/**
 * 0.6.3-A 快捷键节清理 —— 界面侧取证脚本（只操作渲染进程，不改产品代码）。
 * 用法：node verify_ui.js [screens目录] [logs目录]
 * 做四件事：
 *   1) 重新加载页面并采集控制台报错 / 未捕获异常 / 浏览器日志；
 *   2) 进设置 → 快捷键节，抓取该节的结构化 DOM 与几何数据 + 截图；
 *   3) 用真实鼠标事件点开两个键位按钮，读取录制弹窗标题与默认值，Esc 关闭，各截一张图；
 *   4) 逐节遍历设置页其它节，确认渲染无报错。
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const PORT = Number(process.env.CDP_PORT || 9333);
const SCREENS = process.argv[2] || path.join(__dirname, '..', 'screens');
const LOGS = process.argv[3] || path.join(__dirname, '..', 'logs');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function connect(url) {
  const ws = new WebSocket(url);
  let id = 0;
  const pending = new Map();
  const listeners = [];
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message));
      else resolve(msg.result);
    } else if (msg.method) {
      listeners.forEach((fn) => fn(msg));
    }
  });
  const ready = new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', (e) => reject(new Error(String(e && e.message))), { once: true });
  });
  const call = (method, params) => new Promise((resolve, reject) => {
    const id2 = ++id;
    pending.set(id2, { resolve, reject });
    ws.send(JSON.stringify({ id: id2, method, params }));
  });
  return { ready, call, on: (fn) => listeners.push(fn), close: () => ws.close() };
}

(async () => {
  const res = await fetch(`http://127.0.0.1:${PORT}/json/list`);
  const list = await res.json();
  const page = list.find((p) => p.type === 'page' && /index\.html$/i.test(p.url || ''));
  if (!page) throw new Error('找不到 index.html 页面');
  const cli = connect(page.webSocketDebuggerUrl);
  await cli.ready;
  await cli.call('Runtime.enable', {});
  await cli.call('Log.enable', {});
  await cli.call('Page.enable', {});

  const consoleErrors = [];
  const consoleWarnings = [];
  const consoleAll = [];
  let loaded = false;
  cli.on((m) => {
    if (m.method === 'Page.loadEventFired') loaded = true;
    if (m.method === 'Runtime.exceptionThrown') {
      const d = m.params.exceptionDetails;
      consoleErrors.push('EXCEPTION: ' + (d.exception && d.exception.description || d.text));
    }
    if (m.method === 'Runtime.consoleAPICalled') {
      const t = m.params.type;
      const text = m.params.args.map((a) => a.value !== undefined ? String(a.value) : (a.description || a.type)).join(' ');
      consoleAll.push(t + ': ' + text);
      if (t === 'error') consoleErrors.push('console.error: ' + text);
      if (t === 'warning') consoleWarnings.push(text);
    }
    if (m.method === 'Log.entryAdded') {
      const e = m.params.entry;
      consoleAll.push('log[' + e.level + ']: ' + e.text + (e.url ? ' @' + e.url : ''));
      if (e.level === 'error') consoleErrors.push('log.error: ' + e.text + (e.url ? ' @' + e.url : ''));
    }
  });

  const evalJs = async (expr) => {
    const r = await cli.call('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true });
    if (r.exceptionDetails) throw new Error('EVAL_ERROR: ' + (r.exceptionDetails.exception && r.exceptionDetails.exception.description || r.exceptionDetails.text));
    return r.result.value;
  };
  const shot = async (file) => {
    const r = await cli.call('Page.captureScreenshot', { format: 'png' });
    fs.mkdirSync(SCREENS, { recursive: true });
    fs.writeFileSync(path.join(SCREENS, file), Buffer.from(r.data, 'base64'));
    return file;
  };

  // 1) 重载并收集加载期报错
  loaded = false;
  await cli.call('Page.reload', { ignoreCache: true });
  for (let i = 0; i < 60 && !loaded; i++) await sleep(100);
  await sleep(2500);
  const errorsAtLoad = consoleErrors.slice();

  // 2) 进设置 → 快捷键节
  await evalJs("document.querySelector('[data-act=nav][data-view=settings]').click(); 1");
  await sleep(700);
  await evalJs("document.querySelector('[data-act=setnav][data-k=hotkey]').click(); 1");
  await sleep(900);

  const structure = await evalJs(`(()=>{
    const panel = [...document.querySelectorAll('.panel')].find(p=>p.querySelector('[data-k=kFull]'));
    if(!panel) return {found:false};
    const R = el => { const r = el.getBoundingClientRect(); return {x:+r.x.toFixed(1), y:+r.y.toFixed(1), w:+r.width.toFixed(1), h:+r.height.toFixed(1), b:+r.bottom.toFixed(1)}; };
    const rows = [...panel.querySelectorAll('.row')];
    return {
      found:true,
      set:S.set,
      panelClass:panel.className,
      panelRect:R(panel),
      panelChildren:[...panel.children].map(c=>({tag:c.tagName, cls:c.className, text:(c.textContent||'').trim().slice(0,80)})),
      panelHtml: panel.outerHTML,
      heading: (panel.querySelector('.pt,.p-title,.ph,.set-title,h2,h3')||{}).textContent || '',
      rows: rows.map(r=>({
        cls:r.className,
        title:(r.querySelector('.t')||{}).textContent,
        desc:(r.querySelector('.d')||{}).textContent,
        rect:R(r),
        childCount:r.children.length,
        controls:[...r.querySelectorAll('button,select,input')].map(c=>({tag:c.tagName, cls:c.className, act:c.dataset.act||'', k:c.dataset.k||'', text:(c.textContent||'').trim(), disabled:!!c.disabled, title:c.getAttribute('title')||'', rect:R(c)})),
        hasGk:!!r.querySelector('.gk'),
        hasKwrap:!!r.querySelector('.kwrap'),
        hasRua:!!r.querySelector('.rua'),
        unavail:r.classList.contains('row-unavail')
      })),
      counts:{
        gk: panel.querySelectorAll('.gk').length,
        gktog: panel.querySelectorAll('[data-act=gktog]').length,
        kwrap: panel.querySelectorAll('.kwrap').length,
        keyEdit: panel.querySelectorAll('[data-act=keyEdit]').length,
        rua: panel.querySelectorAll('.rua').length,
        rowUnavail: panel.querySelectorAll('.row-unavail').length
      },
      note: (panel.querySelector('.panel-note')||{}).textContent || '',
      noteRect: panel.querySelector('.panel-note') ? R(panel.querySelector('.panel-note')) : null
    };
  })()`);

  const shotPanel = await shot('0.6.3-A_hotkey_panel.png');

  // 3) 真实鼠标点击两个键位按钮 → 读弹窗 → Esc 关闭
  const clickTests = [];
  for (const k of ['kFull', 'kWatch']) {
    const rect = await evalJs(`(()=>{const b=document.querySelector('.panel [data-act=keyEdit][data-k=${k}]'); const r=b.getBoundingClientRect(); return {x:r.x+r.width/2, y:r.y+r.height/2};})()`);
    await cli.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: rect.x, y: rect.y });
    await cli.call('Input.dispatchMouseEvent', { type: 'mousePressed', x: rect.x, y: rect.y, button: 'left', clickCount: 1 });
    await cli.call('Input.dispatchMouseEvent', { type: 'mouseReleased', x: rect.x, y: rect.y, button: 'left', clickCount: 1 });
    await sleep(600);
    const dlg = await evalJs(`(()=>{const m=document.getElementById('keybox'); if(!m) return {exists:false}; return {exists:true, show:m.classList.contains('show'), title:(m.querySelector('.ct')||{}).textContent||'', desc:(m.querySelector('.cd')||{}).textContent||'', shown:(m.querySelector('#keyShown')||{}).textContent||'', buttons:[...m.querySelectorAll('button')].map(b=>({act:b.dataset.act,text:b.textContent.trim()}))};})()`);
    const shotFile = await shot('0.6.3-A_keydlg_' + k + '.png');
    await cli.call('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 });
    await cli.call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 });
    await sleep(400);
    const afterClose = await evalJs(`(()=>{const m=document.getElementById('keybox'); return {show: m? m.classList.contains('show') : null};})()`);
    clickTests.push({ key: k, buttonClick: rect, dialog: dlg, shot: shotFile, afterEscape: afterClose });
  }
  const errorsAfterClicks = consoleErrors.slice();

  // 4) 逐节遍历其它设置节（只渲染，不改任何开关值）
  const sections = await evalJs(`(async()=>{
    const ks=[...document.querySelectorAll('[data-act=setnav]')].map(e=>e.dataset.k);
    const out=[];
    for(const k of ks){
      const el=document.querySelector('[data-act=setnav][data-k="'+k+'"]');
      el.click(); await new Promise(r=>setTimeout(r,260));
      const panel=document.querySelector('.set-page .panel') || document.querySelector('.panel');
      out.push({k, set:S.set, rows:document.querySelectorAll('.panel .row').length, gk:document.querySelectorAll('.panel .gk').length, textLen:(panel?panel.textContent.length:0)});
    }
    // 回到快捷键节
    document.querySelector('[data-act=setnav][data-k=hotkey]').click();
    await new Promise(r=>setTimeout(r,260));
    return out;
  })()`);
  const errorsEnd = consoleErrors.slice();

  const report = {
    at: new Date().toISOString(),
    page: page.url,
    errorsAtLoad, errorsAfterClicks, errorsEnd, consoleWarnings, consoleAll,
    structure, shotPanel, clickTests, sections
  };
  fs.mkdirSync(LOGS, { recursive: true });
  fs.writeFileSync(path.join(LOGS, 'ui_check_0.6.3-A.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ errorsAtLoad, errorsAfterClicks, errorsEnd, consoleWarnings, counts: structure.counts, rows: structure.rows.map(r=>({title:r.title, desc:r.desc, rect:r.rect, childCount:r.childCount, controls:r.controls, hasGk:r.hasGk, hasKwrap:r.hasKwrap, hasRua:r.hasRua, unavail:r.unavail})), panelChildren: structure.panelChildren, note: structure.note, noteRect: structure.noteRect, clickTests, sections }, null, 2));
  cli.close();
  process.exit(0);
})().catch((e) => { console.error('失败：', e && e.stack || e); process.exit(1); });