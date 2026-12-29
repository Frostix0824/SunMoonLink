// 0.6.4 出包验收 e：安装版全新配置设置页鼠标三档按钮顺序与标签/行为一致性（真实鼠标点击 via CDP Input）。
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const PORT = Number(process.env.CDP_PORT || 9334);
const OUT = process.argv[2];
const CFG = process.argv[3];

function connect(url) {
  const ws = new WebSocket(url);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result); }
  });
  const ready = new Promise((res, rej) => { ws.addEventListener('open', res, { once: true }); ws.addEventListener('error', (e) => rej(new Error(String(e && e.message))), { once: true }); });
  const call = (method, params) => new Promise((resolve, reject) => { const i = ++id; pending.set(i, { resolve, reject }); ws.send(JSON.stringify({ id: i, method, params })); });
  return { ready, call, close: () => ws.close() };
}

(async () => {
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const page = list.find((p) => p.type === 'page' && /index\.html$/i.test(p.url || ''));
  if (!page) throw new Error('page not found');
  const cli = connect(page.webSocketDebuggerUrl);
  await cli.ready;
  const ev = async (expr) => {
    const r = await cli.call('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true });
    if (r.exceptionDetails) throw new Error('EVAL_ERROR: ' + (r.exceptionDetails.exception && r.exceptionDetails.exception.description || r.exceptionDetails.text));
    return r.result.value;
  };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const state = () => ev(`(()=>{const bs=[...document.querySelectorAll('button[data-act="seg"][data-key="mouseMode"]')];return JSON.stringify({order:bs.map(b=>(b.innerText||'').trim()),on:bs.filter(b=>b.classList.contains('on')).map(b=>(b.innerText||'').trim()),vals:bs.map(b=>b.getAttribute('data-val'))});})()`);
  const click = async (val) => {
    const pos = await ev(`(()=>{const el=document.querySelector('button[data-act="seg"][data-key="mouseMode"][data-val=' + JSON.stringify(${JSON.stringify(val)}) + ']'); if(!el) return null; el.scrollIntoView({block:'center'}); const r=el.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2};})()`);
    if (!pos) throw new Error('button not found: ' + val);
    await cli.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pos.x, y: pos.y });
    await cli.call('Input.dispatchMouseEvent', { type: 'mousePressed', x: pos.x, y: pos.y, button: 'left', clickCount: 1 });
    await cli.call('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pos.x, y: pos.y, button: 'left', clickCount: 1 });
    await sleep(450);
  };
  const cfgMouse = () => { try { const j = JSON.parse(fs.readFileSync(CFG, 'utf8')); return (j.opts && 'mouseMode' in j.opts) ? JSON.stringify(j.opts.mouseMode) : '<absent>'; } catch (e) { return '<no file>'; } };

  const lines = [];
  await ev("(()=>{S.view='settings';S.set='mouse';render();return 'ok';})()");
  await sleep(800);
  lines.push('[fresh initial] UI=' + await state() + ' config.opts.mouseMode=' + cfgMouse());
  for (const v of ['使用主控端鼠标', '使用被控端鼠标', '智能']) {
    await click(v);
    lines.push('[click ' + v + '] UI=' + await state() + ' config.opts.mouseMode=' + cfgMouse());
  }
  const text = await ev("document.body.innerText");
  lines.push('[describe-order] ' + JSON.stringify((text.match(/智能：[\s\S]*?使用被控端鼠标：.*?。/) || [''])[0]));
  fs.writeFileSync(OUT, lines.join('\n') + '\n', 'utf8');
  console.log(lines.join('\n'));
  cli.close();
  process.exit(0);
})().catch((e) => { console.error('FAIL', e && e.stack || e); process.exit(1); });