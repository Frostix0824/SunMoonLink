// 0.6.4 出包验收：在安装版客户端里选中指定 host 的设备并点击「开始串流」，等会话建立。
// usage: node start_stream.js <host-ip> [waitSec]
'use strict';
const PORT = Number(process.env.CDP_PORT || 9333);
const HOST = process.argv[2] || '192.168.31.178';
const WAIT = Number(process.argv[3] || 30);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const page = list.find((p) => p.type === 'page' && /index\.html$/i.test(p.url || ''));
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.addEventListener('open', res, { once: true }); ws.addEventListener('error', rej, { once: true }); });
  let id = 0; const pend = new Map();
  ws.addEventListener('message', (ev) => { const m = JSON.parse(ev.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } });
  const call = (method, params = {}) => new Promise((res) => { const i = ++id; pend.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async (expr) => { const r = await call('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true }); if (r.result && r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 300)); return r.result && r.result.result ? r.result.result.value : JSON.stringify(r); };
  const dev = await ev(`(function(){const d=Object.values(DEVICES).find(x=>x.host===${JSON.stringify(HOST)});return d?JSON.stringify({id:d.id,name:d.name,paired:d.paired,online:d.online}):'';})()`);
  console.log('device=' + dev);
  if (!dev) throw new Error('device not found');
  await ev(`(function(){const d=Object.values(DEVICES).find(x=>x.host===${JSON.stringify(HOST)}); S.cur=d.id; S.view='host'; S.slot=0; render(); return 'ok';})()`);
  await sleep(800);
  console.log('click=' + await ev(`(function(){const b=document.querySelector('button.stream');if(!b)return 'NO_BTN';b.click();return 'clicked:'+(b.innerText||'').trim();})()`));
  for (let i = 0; i < WAIT * 2; i++) {
    await sleep(500);
    const st = await ev(`JSON.stringify({tabs:S.tabs.map(t=>({id:t.id,dev:t.dev,online:(typeof tabOnline==='function'?tabOnline(t.id):null)})),active:S.active,remote:S.remote,view:S.view,conn:(typeof S.conn==='string'?S.conn:'')})`);
    if (i % 4 === 0) console.log('t+' + ((i + 1) * 0.5) + 's ' + st);
    const o = JSON.parse(st);
    if (o.tabs.length && (o.remote || o.tabs.some((t) => t.online))) { console.log('FINAL ' + st); break; }
  }
  ws.close();
})().catch((e) => { console.error('FAIL', e && e.stack || e); process.exit(1); });