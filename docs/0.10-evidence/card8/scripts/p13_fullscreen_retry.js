'use strict';
const L = require('./lib.js');
const fs = require('node:fs');
const path = require('node:path');
const res = {};
function fastClick(x, y) { return L.ps('c5input.ps1', ['-Op', 'click', '-X', String(x), '-Y', String(y), '-Steps', '1', '-IntervalMs', '0']); }
async function mainState() { return L.ev('main', `({full:S.full,disp:S.rd.dispMode,inner:[innerWidth,innerHeight],screen:[screenX,screenY],slot:(typeof slotElOf==='function'&&slotElOf(1))?rectOfEl(slotElOf(1)):null,prompt:currentPrompt()})`); }
async function chromeP() { return L.ev('chrome', `(()=>{const e=document.getElementById('cprompt'); const b=e.getBoundingClientRect(); const r=document.getElementById('cpromptRetry'); const rb=r?r.getBoundingClientRect():null; return {sx:screenX,sy:screenY,cls:e.className,text:(e.innerText||'').replace(/\\n+/g,' | '),show:getComputedStyle(e).display!=='none'&&b.width>0,rect:[Math.round(b.x),Math.round(b.y),Math.round(b.width),Math.round(b.height)],retry:rb?[Math.round(screenX+rb.x+rb.width/2),Math.round(screenY+rb.y+rb.height/2)]:null,retryDisabled:r?r.disabled:null};})()`); }
async function waitPrompt(pred, timeout) { const t0 = Date.now(); while (Date.now() - t0 < timeout) { const ms = await mainState(); if (pred(ms.prompt, ms)) return { ok: true, ms, p: ms.prompt }; await L.sleep(110); } const ms = await mainState(); return { ok: false, ms, p: ms.prompt }; }
(async () => {
  res.before = { main: await mainState(), chrome: await chromeP() };
  res.clickAt = res.before.chrome.retry || [1280, 737];
  fastClick(res.clickAt[0], res.clickAt[1]);
  const c1 = await waitPrompt(p => p && /正在连接/.test(p.text), 1500);
  res.connecting = { w: c1, chrome: await chromeP() };
  if (c1.ok) L.shot('97_fullscreen_retry_connecting.png', true);
  console.log('retry->connecting', c1.ok, JSON.stringify(c1.p), JSON.stringify(res.connecting.chrome));
  const c2 = await waitPrompt(p => !p, 15000); await L.sleep(400);
  res.recovered = { ok: c2.ok, ms: c2.ms, main: await mainState(), chrome: await chromeP() };
  L.shot('98_fullscreen_retry_recovered.png', true);
  console.log('recovered', c2.ok, JSON.stringify(res.recovered.main));
  // 退出全屏
  const off = L.t07size();
  L.ps('hotkey.ps1', ['-Keys', 'Ctrl+Alt+F']); await L.sleep(1600);
  res.exit = { main: await mainState(), winclient: L.ps('winclient.ps1'), log: L.t07from(off) };
  console.log('EXIT', JSON.stringify(res.exit.main), res.exit.winclient.split('\n')[1]);
  fs.writeFileSync(path.join(L.LOG, 'p13_fullscreen_retry_result.json'), JSON.stringify(res, null, 2));
})().catch(e => { console.error('ERR', e && e.stack || e); process.exit(1); });
