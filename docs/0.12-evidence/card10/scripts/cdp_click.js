/** CDP 鼠标点击：node cdp_click.js <idPrefix> x y [clickCount]  （坐标为页面 CSS 像素） */
'use strict';
const PORT = Number(process.env.CDP_PORT || 9333);
(async () => {
  const pre = process.argv[2]; const x = Number(process.argv[3]); const y = Number(process.argv[4]); const cnt = Number(process.argv[5] || 1);
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const p = list.find(v => v.id && v.id.startsWith(pre));
  if (!p) { console.error('no target ' + pre); process.exit(2); }
  const ws = new WebSocket(p.webSocketDebuggerUrl); let id = 0; const pending = new Map();
  ws.addEventListener('message', (ev) => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { const { resolve, reject } = pending.get(m.id); pending.delete(m.id); m.error ? reject(new Error(m.error.message)) : resolve(m.result); } });
  await new Promise((res, rej) => { ws.addEventListener('open', res, { once: true }); ws.addEventListener('error', (e) => rej(new Error(String(e && e.message))), { once: true }); });
  const call = (method, params) => new Promise((resolve, reject) => { const mid = ++id; pending.set(mid, { resolve, reject }); ws.send(JSON.stringify({ id: mid, method, params })); });
  await call('Runtime.enable', {});
  const base = { x, y, button: 'left', clickCount: cnt, buttons: 1 };
  await call('Input.dispatchMouseEvent', Object.assign({ type: 'mouseMoved', buttons: 0 }, { x, y }));
  await call('Input.dispatchMouseEvent', Object.assign({ type: 'mousePressed' }, base));
  await new Promise(r => setTimeout(r, 60));
  await call('Input.dispatchMouseEvent', Object.assign({ type: 'mouseReleased', buttons: 0 }, base));
  console.log('clicked ' + x + ',' + y + ' on ' + p.id.slice(0, 8));
  ws.close();
})().catch(e => { console.error(String(e && e.stack || e)); process.exit(1); });
