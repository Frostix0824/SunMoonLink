/** 通用：按 CDP target id 前缀在该页求值。用法: node cdp_eval_id.js <idPrefix> <jsfile|-> [outfile] */
'use strict';
const fs = require('fs');
const PORT = Number(process.env.CDP_PORT || 9333);
(async () => {
  const pre = process.argv[2]; const arg = process.argv[3]; const outFile = process.argv[4];
  const expr = arg === '-' ? fs.readFileSync(0, 'utf8') : fs.readFileSync(arg, 'utf8');
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const p = list.find(x => x.id && x.id.startsWith(pre));
  if (!p) { console.error('no target ' + pre); process.exit(2); }
  const ws = new WebSocket(p.webSocketDebuggerUrl); let id = 0; const pending = new Map();
  ws.addEventListener('message', (ev) => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { const { resolve, reject } = pending.get(m.id); pending.delete(m.id); m.error ? reject(new Error(m.error.message)) : resolve(m.result); } });
  await new Promise((res, rej) => { ws.addEventListener('open', res, { once: true }); ws.addEventListener('error', (e) => rej(new Error(String(e && e.message))), { once: true }); });
  const call = (method, params) => new Promise((resolve, reject) => { const mid = ++id; pending.set(mid, { resolve, reject }); ws.send(JSON.stringify({ id: mid, method, params })); });
  await call('Runtime.enable', {});
  const r = await call('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true });
  if (r.exceptionDetails) { console.error('EVAL_ERROR: ' + ((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text)); process.exit(1); }
  const text = typeof r.result.value === 'string' ? r.result.value : JSON.stringify(r.result.value, null, 2);
  if (outFile) fs.writeFileSync(outFile, text);
  console.log(text);
  ws.close();
})().catch(e => { console.error(String(e && e.stack || e)); process.exit(1); });
