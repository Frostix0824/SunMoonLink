'use strict';
// B01 补验：采样 0.10 4.9 真掉帧提示（多台同时串流，带宽吃紧）
// 用法：node s_b01_watch.js <ms>
const { pages, sleep } = require('./ev.js');
const fs = require('fs');
const dur = Number(process.argv[2] || 25000);
function conn(url) {
  const ws = new WebSocket(url);
  let id = 0; const pend = new Map();
  ws.addEventListener('message', (ev) => { const m = JSON.parse(ev.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m.result); pend.delete(m.id); } });
  const call = (method, params) => new Promise((res) => { const i = ++id; pend.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  return { ws, ready: new Promise((r) => ws.addEventListener('open', r, { once: true })), call };
}
(async () => {
  const list = await pages();
  const mainP = list.find(p => p.type === 'page' && /index\.html$/.test(p.url || ''));
  const chP = list.find(p => p.type === 'page' && /chrome\.html/.test(p.url || ''));
  const mc = conn(mainP.webSocketDebuggerUrl); await mc.ready;
  const cc = conn(chP.webSocketDebuggerUrl); await cc.ready;
  const t0 = Date.now();
  const out = [];
  let lastPrompt = null; const promptEvents = [];
  const frameLog = [];
  const lastAtByTab = {};
  while (Date.now() - t0 < dur) {
    const r1 = await mc.call('Runtime.evaluate', { expression: `JSON.stringify({t:Date.now(), cur:(curTab()||{}).id, sessions:[...VIDEO.sessions.values()].map(s=>({tabId:s.tabId,hidden:!!s.hidden,ready:!!(s.status&&s.status.ready),frames:s.frames?{at:s.frames.at,fr:s.frames.fr,lost:s.frames.lost,queuePeak:s.frames.queuePeak}:null,bw:s.bwWarnCount||0}))})`, returnByValue: true });
    const st = JSON.parse(r1.result.value);
    for (const s of st.sessions) { if (s.frames && s.frames.at !== lastAtByTab[s.tabId]) { lastAtByTab[s.tabId] = s.frames.at; frameLog.push({ ms: Date.now() - t0, tabId: s.tabId, ...s.frames, bw: s.bw }); } }
    const r2 = await cc.call('Runtime.evaluate', { expression: `JSON.stringify(window.__chromeState?window.__chromeState():null)`, returnByValue: true });
    let cs = null; try { cs = JSON.parse(r2.result.value); } catch (_) {}
    if (cs) {
      const p = cs.prompt ? cs.prompt.text : null;
      if (p !== lastPrompt) { lastPrompt = p; promptEvents.push({ ms: Date.now() - t0, prompt: cs.prompt, rect: cs.promptRect, slotKey: cs.slotKey }); }
      if (cs.prompt && cs.prompt.kind === 'info') out.push({ ms: Date.now() - t0, prompt: cs.prompt, rect: cs.promptRect, stat: cs.statRect });
    }
    await sleep(80);
  }
  console.log(JSON.stringify({ dur, promptEvents, frameLog, infoSamples: out.length, firstInfo: out[0] || null }, null, 1));
  mc.ws.close(); cc.ws.close();
})().catch((e) => { console.error(String((e && e.stack) || e)); process.exit(1); });

