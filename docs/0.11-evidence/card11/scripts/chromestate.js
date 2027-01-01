'use strict';
// 用法：node chromestate.js [slotKey]  —— 读所有 chrome.html 浮层窗的 __chromeState；给 slotKey 时只打印匹配的那扇
(async () => {
  const key = process.argv[2] || '';
  const list = await (await fetch('http://127.0.0.1:9333/json/list')).json();
  for (const p of list.filter(x => /chrome\.html/.test(x.url || ''))) {
    const ws = new WebSocket(p.webSocketDebuggerUrl);
    await new Promise(r => ws.addEventListener('open', r, { once: true }));
    const r = await new Promise(res => {
      ws.addEventListener('message', ev => { const m = JSON.parse(ev.data); if (m.id === 1) res(m.result); });
      ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: 'JSON.stringify(window.__chromeState?window.__chromeState():null)', returnByValue: true } }));
    });
    ws.close();
    const v = JSON.parse(r.result.value || 'null');
    if (key && (!v || v.slotKey !== key)) continue;
    console.log(JSON.stringify(v));
  }
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
