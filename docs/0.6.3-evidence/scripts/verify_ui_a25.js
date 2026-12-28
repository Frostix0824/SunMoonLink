/**
 * 0.6.3-A2.5 快捷键录制预览加保存 —— 界面侧取证脚本（只操作渲染进程，不改产品代码）。
 * 用法：node verify_ui_a25.js（TAG 环境变量可选）
 *   1) 重载页面并采集加载期控制台报错；
 *   2) 进 设置 → 快捷键，抓该节结构 + 截图；
 *   3) 用真实鼠标点开四个键位按钮，读取弹窗标题 / 初始预览 / 按钮行，Esc 关闭；
 *   4) 逐节遍历 16 个设置节并做滚动测试，确认无报错。
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const PORT = Number(process.env.CDP_PORT || 9333);
const SCREENS = path.join(__dirname, '..', 'screens');
const LOGS = path.join(__dirname, '..', 'logs');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TAG = process.env.TAG || 'run1';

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
    } else if (msg.method) listeners.forEach((fn) => fn(msg));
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
      if (t === 'error') consoleErrors.push('console.error: ' + text);
      if (t === 'warning') consoleWarnings.push(text);
    }
    if (m.method === 'Log.entryAdded') {
      const e = m.params.entry;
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
    fs.writeFileSync(path.join(SCREENS, file), Buffer.from(r.data, 'base64'));
    return file;
  };
  const realClick = async (x, y) => {
    await cli.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    await cli.call('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
    await cli.call('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
  };
  const esc = async () => {
    await cli.call('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 });
    await cli.call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 });
  };

  loaded = false;
  await cli.call('Page.reload', { ignoreCache: true });
  for (let i = 0; i < 60 && !loaded; i++) await sleep(100);
  await sleep(2200);
  const errorsAtLoad = consoleErrors.slice();

  await evalJs("document.querySelector('[data-act=nav][data-view=settings]').click(); 1");
  await sleep(600);
  await evalJs("document.querySelector('[data-act=setnav][data-k=hotkey]').click(); 1");
  await sleep(700);

  const structure = await evalJs(`(()=>{
    const panel = [...document.querySelectorAll('.panel')].find(p=>p.querySelector('[data-k=kFull]'));
    if(!panel) return {found:false};
    const R = el => { const r = el.getBoundingClientRect(); return {x:+r.x.toFixed(1), y:+r.y.toFixed(1), w:+r.width.toFixed(1), h:+r.height.toFixed(1), b:+r.bottom.toFixed(1)}; };
    const rows = [...panel.querySelectorAll('.row')];
    return {
      found:true, set:S.set, opts:{...S.opts}, panelRect:R(panel),
      note:(panel.querySelector('.panel-note')||{}).textContent||'',
      counts:{ gk:panel.querySelectorAll('.gk').length, keyEdit:panel.querySelectorAll('[data-act=keyEdit]').length,
               keyClear:panel.querySelectorAll('[data-act=keyClear]').length, keyDefaults:panel.querySelectorAll('[data-act=keyDefaults]').length,
               rua:panel.querySelectorAll('.rua').length, rowUnavail:panel.querySelectorAll('.row-unavail').length },
      rows: rows.map(r=>({
        cls:r.className, title:(r.querySelector('.t')||{}).textContent, desc:(r.querySelector('.d')||{}).textContent, rect:R(r),
        gk:!!r.querySelector('.gk'), rua:!!r.querySelector('.rua'), unavail:r.classList.contains('row-unavail'),
        controls:[...r.querySelectorAll('button,select,input')].map(c=>({tag:c.tagName, cls:c.className, act:c.dataset.act||'', k:c.dataset.k||'', text:(c.textContent||'').trim(), disabled:!!c.disabled, title:c.getAttribute('title')||'', rect:R(c)}))
      }))
    };
  })()`);
  const shotRows = await shot(`0.6.3-A2.5_hotkey_rows_${TAG}.png`);

  // 真实鼠标点开四个键位按钮，读弹窗标题/初始预览/按钮行，Esc 关闭
  const dialogs = [];
  for (const k of ['kFull', 'kWatch', 'keyRelease', 'keyStop']) {
    const p = await evalJs(`(()=>{const b=document.querySelector('.panel [data-act=keyEdit][data-k=${k}]'); const r=b.getBoundingClientRect(); return {x:r.x+r.width/2, y:r.y+r.height/2};})()`);
    await realClick(p.x, p.y);
    await sleep(500);
    const dlg = await evalJs(`(()=>{const m=document.getElementById('keybox'); if(!m) return {exists:false}; return {exists:true, show:m.classList.contains('show'), title:(m.querySelector('.ct')||{}).textContent||'', desc:(m.querySelector('.cd')||{}).textContent||'', shown:(m.querySelector('#keyShown')||{}).textContent||'', btns:[...m.querySelectorAll('button')].map(b=>({t:(b.textContent||'').trim(), act:b.dataset.act||'', cls:b.className})), hasSecondConfirm:/再按一次/.test(m.innerText)};})()`);
    const f = await shot(`0.6.3-A2.5_keydlg_${k}_${TAG}.png`);
    await esc();
    await sleep(350);
    const closed = await evalJs(`(()=>{const m=document.getElementById('keybox'); return m? !m.classList.contains('show') : true;})()`);
    dialogs.push({ key: k, dialog: dlg, closedByEsc: closed, shot: f });
  }
  const errorsAfterDialogs = consoleErrors.slice();

  // 逐节遍历 + 滚动
  const sections = await evalJs(`(async()=>{
    const ks=[...document.querySelectorAll('[data-act=setnav]')].map(e=>e.dataset.k);
    const out=[];
    for(const k of ks){
      document.querySelector('[data-act=setnav][data-k="'+k+'"]').click();
      await new Promise(r=>setTimeout(r,220));
      out.push({k, set:S.set, rows:document.querySelectorAll('.panel .row').length, switches:document.querySelectorAll('.panel .switch').length, selects:document.querySelectorAll('.panel select').length});
    }
    document.querySelector('[data-act=setnav][data-k=video]').click(); await new Promise(r=>setTimeout(r,280));
    const sc=[...document.querySelectorAll('.set-page, .set-page *')].find(e=>e.scrollHeight>e.clientHeight+20 && /auto|scroll/.test(getComputedStyle(e).overflowY));
    let scroll=null;
    if(sc){ sc.scrollTop=0; await new Promise(r=>setTimeout(r,100)); const z=sc.scrollTop; sc.scrollTop=200; await new Promise(r=>setTimeout(r,160)); scroll={cls:sc.tagName+'.'+sc.className, scrollHeight:sc.scrollHeight, clientHeight:sc.clientHeight, at0:z, after200:sc.scrollTop}; sc.scrollTop=0; }
    document.querySelector('[data-act=setnav][data-k=hotkey]').click(); await new Promise(r=>setTimeout(r,250));
    return {sections:out, scroll, back:S.set, backRows:[...document.querySelectorAll('.panel .row')].map(r=>(r.querySelector('.t')||{}).textContent)};
  })()`);
  const errorsEnd = consoleErrors.slice();

  const report = { at: new Date().toISOString(), tag: TAG, page: page.url, errorsAtLoad, errorsAfterDialogs, errorsEnd, consoleWarnings, structure, shotRows, dialogs, sections };
  fs.mkdirSync(LOGS, { recursive: true });
  fs.writeFileSync(path.join(LOGS, `ui_check_0.6.3-A2.5_${TAG}.json`), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ errorsAtLoad, errorsAfterDialogs, errorsEnd, consoleWarnings, counts: structure.counts, note: structure.note, opts: structure.opts, dialogs, sections }, null, 1));
  cli.close();
  process.exit(0);
})().catch((e) => { console.error('失败：', e && e.stack || e); process.exit(1); });