/** 卡8 耦合点5 精确复测：在 chrome 页 inject MutationObserver 记录 #cTime/#cFps 每次刷新的真实时间戳 */
'use strict';
const L = require('./lib.js');
const fs = require('node:fs');
const path = require('node:path');
const CW = 680, CH = 293;
const res = {};
function fastClick(x, y) { return L.ps('c5input.ps1', ['-Op', 'click', '-X', String(x), '-Y', String(y), '-Steps', '1', '-IntervalMs', '0']); }
async function moveWait(x, y, ms = 280) { L.move(x, y); await L.sleep(ms); }
async function mainState() {
  const s = await L.ev('main', `JSON.stringify({full:S.full,disp:S.rd.dispMode,menu:S.menu,menu2:S.menu2,mwk:(typeof menuWinKind!=='undefined'?menuWinKind:null),inner:[innerWidth,innerHeight],slot:rectOfEl(slotElOf(1)),prompt:currentPrompt()})`);
  return JSON.parse(s);
}
async function chromeState() {
  const s = await L.ev('chrome', `JSON.stringify({sx:screenX,sy:screenY,ball:(()=>{const b=document.getElementById('cball').getBoundingClientRect();return [Math.round(b.x),Math.round(b.y),Math.round(b.width),Math.round(b.height)]})(),cmenuItems:[...document.querySelectorAll('#cmenu button')].map(e=>{const b=e.getBoundingClientRect();return {m:e.dataset.m,x:Math.round(b.x),y:Math.round(b.y),w:Math.round(b.width),h:Math.round(b.height)}}),lat:document.getElementById('cLat').textContent,priv:document.getElementById('cPriv').textContent})`);
  return JSON.parse(s);
}
async function openFsMenu() {
  let cs = await chromeState(); const b = cs.ball;
  const bx = cs.sx + b[0] + Math.round(b[2] / 2), by = cs.sy + b[1] + Math.round(b[3] / 2);
  await moveWait(bx, by, 320); fastClick(bx, by); await L.sleep(420);
  cs = await chromeState();
  const item = cs.cmenuItems.find(x => x.m === 'quality');
  const ix = cs.sx + item.x + Math.round(item.w / 2), iy = cs.sy + item.y + Math.round(item.h / 2);
  await moveWait(ix, iy, 240); fastClick(ix, iy); await L.sleep(650);
  return { ok: true, ball: [bx, by], item: [ix, iy] };
}
async function waitMwk(want, timeout = 2500) { const t0 = Date.now(); while (Date.now() - t0 < timeout) { const ms = await mainState(); if (ms.mwk === want) return { ok: true, ms }; await L.sleep(100); } return { ok: false, ms: await mainState() }; }

(async () => {
  L.click(1280, 313); await L.sleep(500);
  let off = L.t07size();
  const fb = await L.ev('main', `(()=>{const e=document.querySelector('[data-act="fullscreen"]');const b=e.getBoundingClientRect();return {x:${CW}+Math.round(b.x+b.width/2),y:${CH}+Math.round(b.y+b.height/2)}})()`);
  L.click(fb.x, fb.y); await L.sleep(2200);
  res.enter = { main: await mainState(), chrome: await chromeState(), log: L.t07from(off) };
  await L.sleep(2500); // 让全屏切换平稳
  // 注入 observer
  const inj = await L.ev('chrome', `(()=>{ if(window.__obs) window.__obs.disconnect(); window.__tickLog=[]; const push=(k)=>window.__tickLog.push({t:Date.now(),k,v:document.getElementById('c'+ (k==='time'?'Time':'Fps')).textContent}); push('time'); push('fps'); let lastT=null,lastF=null; const mk=(id,key)=>{const el=document.getElementById(id); const mo=new MutationObserver(()=>{const v=el.textContent; if(v!==(key==='time'?lastT:lastF)){ if(key==='time') lastT=v; else lastF=v; window.__tickLog.push({t:Date.now(),k:key,v}); }}); mo.observe(el,{childList:true,subtree:true,characterData:true}); return mo;}; lastT=document.getElementById('cTime').textContent; lastF=document.getElementById('cFps').textContent; window.__mo1=mk('cTime','time'); window.__mo2=mk('cFps','fps'); window.__obs={disconnect(){window.__mo1.disconnect();window.__mo2.disconnect();}}; return {ok:true,t0:Date.now()}; })()`);
  const tStart = Date.now();
  await L.sleep(1600);
  const tBefore = Date.now();
  const open = await openFsMenu(); const w = await waitMwk('menu'); const tOpen = Date.now();
  await L.sleep(2300);
  const tClose0 = Date.now();
  fastClick(300, 1200);
  const wc = await waitMwk(null); const tClosed = Date.now();
  await L.sleep(2600);
  const tEnd = Date.now();
  const log = JSON.parse(await L.ev('chrome', `JSON.stringify(window.__tickLog)`));
  const ticks = log.filter(x => x.k === 'time').map(x => ({ t: x.t, v: x.v, phase: x.t < tOpen - 0 ? (x.t < tBefore + 900 ? 'before' : 'opening') : (x.t < tClosed ? 'open' : 'after') }));
  // 相界以 实际日志 MENUOPEN/UIMENU 时间为准重切
  const t07 = L.t07from(off);
  const mLines = t07.split(/\r?\n/);
  res.timeline = { tStart, tBefore, tOpen, tClose0, tClosed, tEnd };
  const dt = ticks.slice(1).map((x, i) => ({ from: new Date(ticks[i].t).toISOString().slice(11, 23), to: new Date(x.t).toISOString().slice(11, 23), gap: x.t - ticks[i].t, v: x.v }));
  res.ticks = ticks; res.deltas = dt;
  res.fpsChanges = log.filter(x => x.k === 'fps');
  res.coupling5 = { open, opened: w, closed: wc, msAfter: await mainState(), t07 };
  const dur = dt.map(d => d.gap);
  console.log('TIMELINE', JSON.stringify(res.timeline));
  console.log('TICKS', ticks.length, 'gaps', JSON.stringify(dur));
  console.log('DELTAS', JSON.stringify(dt));
  console.log('FPSCHG', JSON.stringify(res.fpsChanges.map(x => ({ t: new Date(x.t).toISOString().slice(11, 23), v: x.v }))));
  console.log('LOG\n' + t07);

  // 退全屏回窗口
  off = L.t07size(); L.ps('hotkey.ps1', ['-Keys', 'Ctrl+Alt+F']); await L.sleep(1600);
  res.exit = { main: await mainState(), winclient: L.ps('winclient.ps1'), log: L.t07from(off) };
  console.log('EXIT', JSON.stringify(res.exit.main));
  fs.writeFileSync(path.join(L.LOG, 'p6_coupling5_ticks_result.json'), JSON.stringify(res, null, 2));
})().catch(e => { console.error('ERR', e && e.stack || e); try { fs.writeFileSync(path.join(L.LOG, 'p6_PARTIAL.json'), JSON.stringify(res, null, 2)); } catch {} process.exit(1); });
