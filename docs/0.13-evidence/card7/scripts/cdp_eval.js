'use strict';
// 0.13 卡7 冒烟取证小工具：CDP list / eval（只用于驱动 UI 测试，不改产品代码）
// 用法：node cdp7.js list
//       node cdp7.js eval "<js 表达式>"
//       CDP_PORT 默认 9333
const PORT = Number(process.env.CDP_PORT || 9333);
async function pages() { const r = await fetch(`http://127.0.0.1:${PORT}/json/list`); return r.json(); }
function connect(url) {
  const ws = new WebSocket(url); let id = 0; const pending = new Map();
  ws.addEventListener('message', (ev) => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { const { resolve, reject } = pending.get(m.id); pending.delete(m.id); if (m.error) reject(new Error(m.error.message)); else resolve(m.result); } });
  const ready = new Promise((res, rej) => { ws.addEventListener('open', res, { once: true }); ws.addEventListener('error', (e) => rej(new Error(String(e && e.message))), { once: true }); });
  const call = (method, params) => new Promise((resolve, reject) => { const mid = ++id; pending.set(mid, { resolve, reject }); ws.send(JSON.stringify({ id: mid, method, params })); });
  return { ready, call, close: () => ws.close() };
}
(async () => {
  const [cmd, ...rest] = process.argv.slice(2);
  if (cmd === 'list') { const l = await pages(); console.log(JSON.stringify(l.map(p => ({ id: p.id, type: p.type, title: p.title, url: p.url })), null, 1)); return; }
  if (cmd === 'eval') {
    const expr = rest.join(' ');
    const list = await pages();
    const p = list.find(x => x.type === 'page' && /index\.html$/.test(x.url || ''));
    if (!p) throw new Error('main page not found: ' + JSON.stringify(list.map(x => x.url)));
    const cli = connect(p.webSocketDebuggerUrl); await cli.ready; await cli.call('Runtime.enable', {});
    const r = await cli.call('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true });
    if (r.exceptionDetails) { const d = (r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text; throw new Error('EVAL_ERROR: ' + d); }
    const v = r.result.value;
    console.log(typeof v === 'string' ? v : JSON.stringify(v, null, 1));
    cli.close(); return;
  }
  if (cmd === 'shot') {
    const out = rest[0];
    const list = await pages();
    const p = list.find(x => x.type === 'page' && /index\.html$/.test(x.url || ''));
    const cli = connect(p.webSocketDebuggerUrl); await cli.ready;
    const s = await cli.call('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    require('fs').writeFileSync(out, Buffer.from(s.data, 'base64'));
    console.log('saved ' + out + ' ' + require('fs').statSync(out).size);
    cli.close(); return;
  }
  throw new Error('unknown cmd ' + cmd);
})().catch(e => { console.error(String(e && e.stack || e)); process.exit(1); });
