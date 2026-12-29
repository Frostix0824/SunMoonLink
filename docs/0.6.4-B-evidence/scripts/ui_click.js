/**
 * 0.6.3-A2 evidence helper: real mouse click on an element selected by CSS selector (via CDP Input.dispatchMouseEvent).
 * Usage: node ui_click.js "<css selector>" [--mousemove-only] [--eval "<js after click>"]
 * Prints the click point and (if --eval given) the JSON-serialized eval result.
 */
'use strict';
const PORT = Number(process.env.CDP_PORT || 9333);
const sel = process.argv[2];
if (!sel) { console.error('usage: node ui_click.js "<selector>" [--eval "<js>"]'); process.exit(1); }
const evalIdx = process.argv.indexOf('--eval');
const afterJs = evalIdx > -1 ? process.argv[evalIdx + 1] : null;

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
  const pos = await ev(`(()=>{const el=document.querySelector(${JSON.stringify(sel)}); if(!el) return null; el.scrollIntoView({block:'center'}); const r=el.getBoundingClientRect(); return {x:r.x+r.width/2, y:r.y+r.height/2, text:(el.textContent||'').trim(), disabled:!!el.disabled};})()`);
  if (!pos) throw new Error('selector not found: ' + sel);
  const x = pos.x, y = pos.y;
  await cli.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  if (!process.argv.includes('--mousemove-only')) {
    await cli.call('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
    await cli.call('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
  }
  await new Promise((r) => setTimeout(r, 450));
  let out = null;
  if (afterJs) out = await ev(afterJs);
  console.log(JSON.stringify({ selector: sel, x: +x.toFixed(1), y: +y.toFixed(1), target: pos, after: out === undefined ? null : out }));
  cli.close();
  process.exit(0);
})().catch((e) => { console.error('失败：', e && e.stack || e); process.exit(1); });