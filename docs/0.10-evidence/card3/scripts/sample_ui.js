/**
 * 0.10 卡3 取证：每秒读一次渲染层状态栏帧率 + 1 秒统计字段 + 10 秒统计字段（只读，不改产品代码）。
 * 用法： node sample_ui.js <out.jsonl> [durationSec=32] [intervalMs=1000]
 * 同时（若 chromeWin 页面存在）读 #cFps 文本，供全屏验收。
 */
'use strict';
const fs = require('node:fs');
const PORT = Number(process.env.CDP_PORT || 9333);

async function pages() {
  const res = await fetch(`http://127.0.0.1:${PORT}/json/list`);
  return res.json();
}
function connect(url) {
  const ws = new WebSocket(url);
  let id = 0;
  const pending = new Map();
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message));
      else resolve(msg.result);
    }
  });
  const ready = new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', (e) => reject(new Error(String(e && e.message))), { once: true });
  });
  const call = (method, params) => new Promise((resolve, reject) => {
    const msgId = ++id;
    pending.set(msgId, { resolve, reject });
    ws.send(JSON.stringify({ id: msgId, method, params }));
  });
  return { ready, call, close: () => ws.close() };
}
async function evalOn(cli, expr) {
  const r = await cli.call('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception && r.exceptionDetails.exception.description || r.exceptionDetails.text);
  return r.result.value;
}

(async () => {
  const out = process.argv[2];
  const durationSec = Number(process.argv[3] || 32);
  const intervalMs = Number(process.argv[4] || 1000);
  const list = await pages();
  const main = list.find((p) => p.type === 'page' && /index\.html(\?|$)/.test(p.url || '') && !/menu=1/.test(p.url || ''));
  if (!main) throw new Error('main page not found');
  const chromeP = list.find((p) => p.type === 'page' && /chrome\.html/.test(p.url || ''));
  const cMain = connect(main.webSocketDebuggerUrl);
  await cMain.ready;
  let cChrome = null;
  if (chromeP) { cChrome = connect(chromeP.webSocketDebuggerUrl); await cChrome.ready; }

  const expr = `(()=>{
    const out = { rfps: (document.getElementById('rFps')||{}).textContent || '', ffps: (document.getElementById('fFps')||{}).textContent || '' };
    try {
      if (typeof sessOf === 'function' && typeof curTab === 'function') {
        const t = curTab(); const s = t ? sessOf(t.id) : null;
        if (s) {
          out.stat1s = s.stat1s || null;
          out.frames = s.frames ? { fr: s.frames.fr, lost: s.frames.lost, mg: s.frames.mg, mx: s.frames.mx, win: s.frames.win, at: s.frames.at } : null;
        }
      }
      out.full = !!S.full; out.remote = !!S.remote; out.disp = S.rd && S.rd.dispMode;
    } catch (e) { out.err = String(e && e.message || e); }
    return JSON.stringify(out);
  })()`;

  const fd = fs.openSync(out, 'w');
  const t0 = Date.now();
  const n = Math.round((durationSec * 1000) / intervalMs);
  for (let i = 0; i < n; i++) {
    const target = t0 + i * intervalMs;
    const wait = target - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    const now = new Date();
    let mainVal = null, chromeVal = null;
    try { mainVal = JSON.parse(await evalOn(cMain, expr)); } catch (e) { mainVal = { err: String(e.message || e) }; }
    if (cChrome) {
      try { chromeVal = await evalOn(cChrome, `(()=>{const e=document.getElementById('cFps'); const st=document.getElementById('cstat'); return JSON.stringify({cFps:e?e.textContent:'', show:st?st.classList.contains('show'):false});})()`); chromeVal = JSON.parse(chromeVal); } catch (e) { chromeVal = { err: String(e.message || e) }; }
    }
    const rec = {
      seq: i + 1,
      t: now.toISOString(),
      wall: now.toLocaleTimeString('zh-CN', { hour12: false }) + '.' + String(now.getMilliseconds()).padStart(3, '0'),
      ...mainVal,
      chrome: chromeVal
    };
    fs.writeSync(fd, JSON.stringify(rec) + '\n');
    console.log(`${rec.seq}\t${rec.wall}\trFps=${rec.rfps}\tdec1s=${rec.stat1s && rec.stat1s.dec}\t10s.fr=${rec.frames && rec.frames.fr}${rec.chrome ? '\tchrome=' + rec.chrome.cFps : ''}`);
  }
  fs.closeSync(fd);
  cMain.close(); if (cChrome) cChrome.close();
})().catch((e) => { console.error('失败：', e && e.stack || e); process.exit(1); });
