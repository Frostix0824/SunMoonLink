const PORT = 9222;
(async () => {
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const page = list.find(p => p.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0; const pend = new Map();
  ws.addEventListener('message', e => { const m = JSON.parse(e.data); const it = pend.get(m.id); if (it) { pend.delete(m.id); m.error ? it.reject(new Error(m.error.message)) : it.resolve(m.result); } });
  await new Promise(r => ws.addEventListener('open', r, { once: true }));
  const call = (m, p) => new Promise((res, rej) => { const i = ++id; pend.set(i, { resolve: res, reject: rej }); ws.send(JSON.stringify({ id: i, method: m, params: p })); });
  const ev = async x => { const r = await call('Runtime.evaluate', { expression: x, awaitPromise: true, returnByValue: true, userGesture: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.text); return r.result.value; };
  console.log('acts=' + await ev('JSON.stringify(Array.from(document.querySelectorAll("[data-act]")).map(e=>e.getAttribute("data-act")))'));
  console.log('close=' + await ev('(function(){const b=document.querySelector(\'[data-act="closetab"]\');if(!b)return "NO_BTN";b.click();return "clicked";})()'));
  await new Promise(r => setTimeout(r, 5000));
  console.log('after=' + await ev('JSON.stringify({remote:S.remote,tabs:S.tabs.length})'));
  ws.close();
})().catch(e => { console.error(e && e.stack || e); process.exit(1); });
