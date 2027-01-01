'use strict';
// 用法：node reload.js chrome|detached|menu|index
const pat = process.argv[2] || 'chrome';
(async () => {
  const list = await (await fetch('http://127.0.0.1:9333/json/list')).json();
  const hits = list.filter(p => p.type === 'page' && (p.url || '').includes(pat));
  for (const p of hits) {
    const ws = new WebSocket(p.webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.addEventListener('open', res, { once: true }); ws.addEventListener('error', rej, { once: true }); });
    ws.send(JSON.stringify({ id: 1, method: 'Page.reload', params: { ignoreCache: true } }));
    await new Promise(r => setTimeout(r, 300));
    ws.close();
  }
  console.log('reloaded', hits.length, 'targets for', pat);
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
