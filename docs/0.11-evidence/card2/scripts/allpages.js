'use strict';
// 用法：node allpages.js <urlRegex> <expr>
const PORT = Number(process.env.CDP_PORT || 9333);
async function main() {
  const re = new RegExp(process.argv[2] || '.');
  const expr = process.argv[3] || '1';
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const pages = list.filter((p) => p.type === 'page' && re.test(p.url || ''));
  for (const p of pages) {
    const ws = new WebSocket(p.webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.addEventListener('open', res, { once: true }); ws.addEventListener('error', rej, { once: true }); });
    let id = 0; const pending = new Map();
    ws.addEventListener('message', (ev) => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { const x = pending.get(m.id); pending.delete(m.id); m.error ? x.reject(new Error(m.error.message)) : x.resolve(m.result); } });
    const call = (method, params) => new Promise((resolve, reject) => { const i = ++id; pending.set(i, { resolve, reject }); ws.send(JSON.stringify({ id: i, method, params })); });
    await call('Runtime.enable', {});
    const r = await call('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true });
    const val = r.exceptionDetails ? ('EVAL_ERR ' + (r.exceptionDetails.exception && r.exceptionDetails.exception.description || r.exceptionDetails.text)) : r.result.value;
    console.log(JSON.stringify({ url: p.url, title: p.title, value: val }));
    ws.close();
  }
  if (!pages.length) console.log('NO_PAGES');
}
main().catch((e) => { console.error(String(e && e.stack || e)); process.exit(1); });
