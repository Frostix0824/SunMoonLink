/** 卡8 耦合点2 补证（全屏）：切走再切回后 帧明细/右键状态栏面板仍浮画面之上，且面板↔功能→状态栏 同步 */
'use strict';
const L = require('./lib.js');
const fs = require('node:fs');
const path = require('node:path');
const CW = 680, CH = 293;
const res = {};
function fastClick(x, y) { return L.ps('c5input.ps1', ['-Op', 'click', '-X', String(x), '-Y', String(y), '-Steps', '1', '-IntervalMs', '0']); }
async function moveWait(x, y, ms = 300) { L.move(x, y); await L.sleep(ms); }
async function mainState() {
  return JSON.parse(await L.ev('main', `JSON.stringify({full:S.full,disp:S.rd.dispMode,menu:S.menu,menu2:S.menu2,mwk:(typeof menuWinKind!=='undefined'?menuWinKind:null),lat:S.rd.statFields.latency,slot:rectOfEl(slotElOf(1))})`));
}
async function chromeState() {
  return JSON.parse(await L.ev('chrome', `JSON.stringify({sx:screenX,sy:screenY,statRect:(()=>{const b=document.getElementById('cstat').getBoundingClientRect();return [Math.round(b.x),Math.round(b.y),Math.round(b.width),Math.round(b.height)]})(),ball:(()=>{const b=document.getElementById('cball').getBoundingClientRect();return [Math.round(b.x),Math.round(b.y),Math.round(b.width),Math.round(b.height)]})(),cmenuItems:[...document.querySelectorAll('#cmenu button')].map(e=>{const b=e.getBoundingClientRect();return {m:e.dataset.m,t:e.textContent,x:Math.round(b.x),y:Math.round(b.y),w:Math.round(b.width),h:Math.round(b.height)}}),latText:document.getElementById('cLat').textContent,privText:document.getElementById('cPriv').textContent})`));
}
async function waitMwk(want, timeout = 2500) { const t0 = Date.now(); while (Date.now() - t0 < timeout) { const ms = await mainState(); if (ms.mwk === want) return { ok: true, ms }; await L.sleep(110); } return { ok: false, ms: await mainState() }; }
async function menuLatInfo() { return JSON.parse(await L.ev('menu', `(()=>{const els=[...document.querySelectorAll('[data-k="@statFields.latency"]')].filter(x=>x.offsetParent!==null); const e=els[0]; if(!e) return JSON.stringify({found:false}); const b=e.getBoundingClientRect(); return JSON.stringify({found:true,cls:e.className,sx:screenX,sy:screenY,x:Math.round(b.x),y:Math.round(b.y),w:Math.round(b.width),h:Math.round(b.height),txt:(document.body.innerText||'').replace(/\\n+/g,' | ').slice(0,120)});})()`)); }
async function clickBallItem(m) {
  let cs = await chromeState(); const b = cs.ball;
  const bx = cs.sx + b[0] + Math.round(b[2] / 2), by = cs.sy + b[1] + Math.round(b[3] / 2);
  await moveWait(bx, by, 320); fastClick(bx, by); await L.sleep(450);
  cs = await chromeState(); const it = cs.cmenuItems.find(x => x.m === m);
  if (!it) return { ok: false, items: cs.cmenuItems };
  const ix = cs.sx + it.x + Math.round(it.w / 2), iy = cs.sy + it.y + Math.round(it.h / 2);
  await moveWait(ix, iy, 240); fastClick(ix, iy); await L.sleep(650);
  return { ok: true, ball: [bx, by], item: [ix, iy] };
}

(async () => {
  L.click(1280, 313); await L.sleep(500);
  let off = L.t07size();
  const fb = await L.ev('main', `(()=>{const e=document.querySelector('[data-act="fullscreen"]');const b=e.getBoundingClientRect();return {x:${CW}+Math.round(b.x+b.width/2),y:${CH}+Math.round(b.y+b.height/2)}})()`);
  L.click(fb.x, fb.y); await L.sleep(2000);
  res.enter = { main: await mainState(), log: L.t07from(off) };
  // 切走再切回
  L.ps('movewin.ps1', ['-TitleMatch', 'Notepad', '-X', '100', '-Y', '120', '-W', '520', '-H', '320']); await L.sleep(250);
  res.fgAway = L.ps('fgwin.ps1', ['-TitleMatch', 'Notepad']); await L.sleep(1100);
  res.away = { main: await mainState(), zorder: L.zorder('c2_05_fullscreen_away_after_zorder.txt').split('\n').slice(0, 8) };
  off = L.t07size();
  fastClick(2000, 1300); await L.sleep(1200);
  res.back = { main: await mainState(), log: L.t07from(off) };
  console.log('AWAY', JSON.stringify(res.away.main), 'BACK', JSON.stringify({ full: res.back.main.full, mwk: res.back.main.mwk }), res.back.log.trim().split('\n').pop());

  // 切回后——帧明细
  off = L.t07size();
  const fr = await L.ev('chrome', `(()=>{const b=document.getElementById('cFps').getBoundingClientRect();return {x:Math.round(b.x),y:Math.round(b.y),w:Math.round(b.width),h:Math.round(b.height),sx:screenX,sy:screenY}})()`);
  const fx = fr.sx + fr.x + Math.round(fr.w / 2), fy = fr.sy + fr.y + Math.round(fr.h / 2);
  await moveWait(fx, fy, 320); fastClick(fx, fy);
  const wf = await waitMwk('frames', 2000); await L.sleep(450);
  res.framesAfter = { opened: wf, menu: await L.ev('menu', `JSON.stringify({sx:screenX,sy:screenY,txt:(document.body.innerText||'').replace(/\\n+/g,' | ').slice(0,90)})`), zorderTop: L.zorder('c2_06_fullscreen_frames_after_zorder.txt').split('\n').slice(0, 6), log: L.t07from(off) };
  L.shot('80a_fullscreen_frames_after_back.png', true);
  console.log('FRAMES after back', wf.ok, JSON.stringify(res.framesAfter.menu), '\n' + res.framesAfter.log);
  fastClick(300, 1200); const wfc = await waitMwk(null); await L.sleep(300);
  res.framesAfter.closed = wfc.ok;

  // 切回后——右键状态栏面板
  off = L.t07size();
  const cs = await chromeState(); const st = cs.statRect;
  const rx = cs.sx + st[0] + 160, ry = cs.sy + st[1] + Math.round(st[3] / 2);
  await moveWait(rx, ry, 320);
  L.ps('c5input.ps1', ['-Op', 'rightclick', '-X', String(rx), '-Y', String(ry), '-Steps', '1', '-IntervalMs', '0']);
  const ws = await waitMwk('stat', 2000); await L.sleep(450);
  res.statAfter = { opened: ws, menu: await L.ev('menu', `JSON.stringify({sx:screenX,sy:screenY,txt:(document.body.innerText||'').replace(/\\n+/g,' | ').slice(0,120)})`), zorderTop: L.zorder('c2_07_fullscreen_stat_after_zorder.txt').split('\n').slice(0, 6), log: L.t07from(off) };
  L.shot('80b_fullscreen_stat_after_back.png', true);
  console.log('STAT after back', ws.ok, '\n' + res.statAfter.log);
  // 面板内点“延迟”勾选
  const lat0 = await mainState(); const q0 = await menuLatInfo();
  res.statAfter.latBefore = { main: lat0.lat, menu: q0.cls };
  fastClick(q0.sx + q0.x + Math.round(q0.w / 2), q0.sy + q0.y + Math.round(q0.h / 2)); await L.sleep(450);
  const q1 = await menuLatInfo(); const lat1 = await mainState();
  res.statAfter.panelToggled = { main: lat1.lat, menu: q1.cls };
  console.log('PANEL toggle lat', lat0.lat, q0.cls, '->', lat1.lat, q1.cls);
  fastClick(300, 1200); const sc = await waitMwk(null); await L.sleep(350);
  res.statAfter.closed = sc.ok;
  // 功能 → 状态栏，看同一项勾选状态
  const bi = await clickBallItem('tools'); await L.sleep(500);
  const toolsMwk = await mainState();
  const item = await L.ev('menu', `(()=>{const els=[...document.querySelectorAll('button,div,span')].filter(e=>e.children.length===0&&(e.textContent||'').trim()==='状态栏'); const e=els[0]; if(!e) return JSON.stringify({found:false,txt:(document.body.innerText||'').slice(0,300)}); const b=e.getBoundingClientRect(); return JSON.stringify({found:true,x:Math.round(b.x),y:Math.round(b.y),w:Math.round(b.width),h:Math.round(b.height),sx:screenX,sy:screenY});})()`);
  res.menuAfter = { ball: bi, main: toolsMwk, statusItem: item };
  if (item.found) {
    fastClick(item.sx + item.x + Math.round(item.w / 2), item.sy + item.y + Math.round(item.h / 2)); await L.sleep(600);
    const q2 = await menuLatInfo();
    res.menuAfter.latInfo = q2; res.menuAfter.latMain = (await mainState()).lat;
    L.shot('80c_fullscreen_tools_stat_submenu.png', true);
    console.log('TOOLS submenu lat cls', q2.cls, 'main', res.menuAfter.latMain);
    // 在菜单里把它点回原值
    fastClick(q2.sx + q2.x + Math.round(q2.w / 2), q2.sy + q2.y + Math.round(q2.h / 2)); await L.sleep(450);
    const q3 = await menuLatInfo(); const lat2 = await mainState();
    res.menuAfter.menuToggledBack = { main: lat2.lat, menu: q3.cls };
    console.log('MENU toggle back lat', lat2.lat, q3.cls);
  }
  L.ps('c5input.ps1', ['-Op', 'esc']); await L.sleep(300); // 关菜单
  // 退出全屏
  off = L.t07size(); L.ps('hotkey.ps1', ['-Keys', 'Ctrl+Alt+F']); await L.sleep(1600);
  res.exit = { main: await mainState(), winclient: L.ps('winclient.ps1'), log: L.t07from(off) };
  console.log('EXIT', JSON.stringify(res.exit.main));
  fs.writeFileSync(path.join(L.LOG, 'p7_coupling2_fullscreen_result.json'), JSON.stringify(res, null, 2));
})().catch(e => { console.error('ERR', e && e.stack || e); try { fs.writeFileSync(path.join(L.LOG, 'p7_PARTIAL.json'), JSON.stringify(res, null, 2)); } catch {} process.exit(1); });
