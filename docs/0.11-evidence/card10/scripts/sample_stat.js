'use strict';
// 用法：node sample_stat.js <innerWidth> <ms>  —— 每 100ms 采样一扇 chrome 浮层的状态栏文本，统计各字段文本变化间隔
(async () => {
  const wantIw = Number(process.argv[2] || 2560);
  const durMs = Number(process.argv[3] || 6000);
  const list = await (await fetch('http://127.0.0.1:9333/json/list')).json();
  let target = null;
  for (const p of list.filter(x => /chrome\.html/.test(x.url || ''))) {
    const ws = new WebSocket(p.webSocketDebuggerUrl);
    await new Promise(r => ws.addEventListener('open', r, { once: true }));
    let id = 0; const pend = new Map();
    ws.addEventListener('message', ev => { const m = JSON.parse(ev.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m.result); pend.delete(m.id); } });
    const call = (method, params) => new Promise(res => { const i = ++id; pend.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
    const st = await call('Runtime.evaluate', { expression: 'JSON.stringify(window.__chromeState?window.__chromeState():null)', returnByValue: true });
    let s = null; try { s = JSON.parse(st.result.value); } catch (_) {}
    if (s && s.iw === wantIw && s.on) { target = { ws, call }; break; }
    ws.close();
  }
  if (!target) { console.log('no chrome page with iw=' + wantIw); process.exit(1); }
  const t0 = Date.now(); const samples = [];
  while (Date.now() - t0 < durMs) {
    const r = await target.call('Runtime.evaluate', { expression: 'JSON.stringify({t:document.getElementById("cTime").textContent,f:document.getElementById("cFps").textContent,m:document.getElementById("cMode").textContent,n:document.getElementById("cName").textContent,lat:document.getElementById("cLat").textContent,vis:[...document.querySelectorAll(".cf[data-sf]")].map(e=>e.dataset.sf+":"+getComputedStyle(e).display).join(",")})', returnByValue: true });
    samples.push({ ms: Date.now() - t0, ...JSON.parse(r.result.value) });
    await new Promise(r => setTimeout(r, 100));
  }
  target.ws.close();
  const fields = ['t', 'f', 'm', 'n', 'lat'];
  const changes = {}; for (const f of fields) changes[f] = [];
  let first = samples[0];
  for (let i = 1; i < samples.length; i++) {
    for (const f of fields) if (samples[i][f] !== samples[i - 1][f]) changes[f].push({ at: samples[i].ms, from: samples[i - 1][f], to: samples[i][f] });
  }
  console.log('samples=' + samples.length + ' dur=' + durMs + 'ms first=' + JSON.stringify(first));
  for (const f of fields) {
    const arr = changes[f].map(x => x.at); const gaps = [];
    for (let i = 1; i < arr.length; i++) gaps.push(arr[i] - arr[i - 1]);
    console.log(fieldName(f) + ' changes=' + arr.length + ' at=[' + arr.join(',') + '] gaps=[' + gaps.join(',') + ']' + (arr.length ? ' values: ' + changes[f].map(x => x.to).join(' | ') : ''));
  }
  function fieldName(f) { return { t: 'cTime(时长)', f: 'cFps(帧率)', m: 'cMode(模式)', n: 'cName(设备)', lat: 'cLat(延迟)' }[f]; }
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
