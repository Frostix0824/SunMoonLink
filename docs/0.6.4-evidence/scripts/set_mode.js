/**
 * 0.6.4-出包 evidence helper: switch mouse mode label via the real settings seg button (DOM click),
 * then go back to host view. Prints before/after state.
 * Usage: node set_mode.js "<label>"   e.g. "使用被控端鼠标"
 */
'use strict';
const PORT = Number(process.env.CDP_PORT || 9333);
const label = process.argv[2];
if (!label) { console.error('usage: node set_mode.js "<label>"'); process.exit(1); }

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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
  const info = `(function(){var t=typeof curTab==='function'?curTab():null;var s=t&&typeof sessOf==='function'?sessOf(t.id):null;var lh=document.getElementById('lockHint');return {view:S.view,mode:S.opts.mouseMode,disp:S.rd.dispMode,full:!!S.full,hud:s?s.hud:null,lockHint:lh?lh.textContent:'',lockHintClass:lh?lh.className:'',clockhint:(function(){var c=document.getElementById('clockhint');return c?c.textContent:null;})()};})()`;
  const before = await ev(info);
  await ev(`(function(){S.set='mouse';S.view='settings';render();return true;})()`);
  await sleep(350);
  const clicked = await ev(`(function(){var b=[].slice.call(document.querySelectorAll('button[data-key="mouseMode"]')).filter(function(x){return x.getAttribute('data-val')===${JSON.stringify(label)};});if(!b.length)return 'notfound';b[0].click();return b[0].className;})()`);
  await sleep(900);
  await ev(`(function(){S.view='host';render();return true;})()`);
  await sleep(400);
  const after = await ev(info);
  console.log(JSON.stringify({ label, clicked, before, after }));
  cli.close();
  process.exit(0);
})().catch((e) => { console.error('失败：', e && e.stack || e); process.exit(1); });
