/** 卡8 耦合点2 全屏补证（纯菜单侧）：全屏 功能→状态栏 显示延迟勾选状态，并在菜单里关回 */
'use strict';
const L = require('./lib.js');
const fs = require('node:fs');
const path = require('node:path');
const CW = 680, CH = 293;
const res = {};
function fastClick(x, y) { return L.ps('c5input.ps1', ['-Op', 'click', '-X', String(x), '-Y', String(y), '-Steps', '1', '-IntervalMs', '0']); }
async function moveWait(x, y, ms = 300) { L.move(x, y); await L.sleep(ms); }
async function mainState() { return L.ev('main', `JSON.stringify({full:S.full,disp:S.rd.dispMode,menu:S.menu,mwk:(typeof menuWinKind!=='undefined'?menuWinKind:null),lat:S.rd.statFields.latency,time:S.rd.statFields.time})`); }
async function menuLat() { return await L.ev('menu', `(()=>{const e=[...document.querySelectorAll('[data-k="@statFields.latency"]')].filter(x=>x.offsetParent!==null)[0]; if(!e) return {found:false}; const b=e.getBoundingClientRect(); return {found:true,cls:e.className,sx:screenX,sy:screenY,x:Math.round(b.x),y:Math.round(b.y),w:Math.round(b.width),h:Math.round(b.height)};})()`); }
(async () => {
  L.click(1280, 313); await L.sleep(500);
  let off = L.t07size();
  L.click(1298, 330); await L.sleep(1500); // 窗口模式全屏按钮（旧坐标，若未进全屏再查）
  let ms = JSON.parse(await mainState());
  if (!ms.full) {
    const fb = await L.ev('main', `(()=>{const e=document.querySelector('[data-act="fullscreen"]');const b=e.getBoundingClientRect();return {x:${CW}+Math.round(b.x+b.width/2),y:${CH}+Math.round(b.y+b.height/2)}})()`);
    L.click(fb.x, fb.y); await L.sleep(1800); ms = JSON.parse(await mainState());
  }
  res.enter = { main: ms, log: L.t07from(off) };
  console.log('ENTER full', ms.full, 'lat', ms.lat);
  // 球→功能
  let cs = JSON.parse(await L.ev('chrome', `JSON.stringify({sx:screenX,sy:screenY,ball:(()=>{const b=document.getElementById('cball').getBoundingClientRect();return [Math.round(b.x),Math.round(b.y),Math.round(b.width),Math.round(b.height)]})(),items:[...document.querySelectorAll('#cmenu button')].map(e=>{const b=e.getBoundingClientRect();return {m:e.dataset.m,x:Math.round(b.x),y:Math.round(b.y),w:Math.round(b.width),h:Math.round(b.height)}})})`));
  const bx = cs.sx + cs.ball[0] + Math.round(cs.ball[2] / 2), by = cs.sy + cs.ball[1] + Math.round(cs.ball[3] / 2);
  await moveWait(bx, by, 320); fastClick(bx, by); await L.sleep(450);
  cs = JSON.parse(await L.ev('chrome', `JSON.stringify({sx:screenX,sy:screenY,items:[...document.querySelectorAll('#cmenu button')].map(e=>{const b=e.getBoundingClientRect();return {m:e.dataset.m,x:Math.round(b.x),y:Math.round(b.y),w:Math.round(b.width),h:Math.round(b.height)}})})`));
  const it = cs.items.find(x => x.m === 'tools');
  const ix = cs.sx + it.x + Math.round(it.w / 2), iy = cs.sy + it.y + Math.round(it.h / 2);
  await moveWait(ix, iy, 240); fastClick(ix, iy); await L.sleep(650);
  res.mainTools = JSON.parse(await mainState());
  const leaf = JSON.parse(await L.ev('menu', `(()=>{const e=[...document.querySelectorAll('button,div,span')].filter(x=>x.children.length===0&&(x.textContent||'').trim()==='状态栏')[0]; if(!e) return JSON.stringify({found:false}); const b=e.getBoundingClientRect(); return JSON.stringify({found:true,x:Math.round(b.x),y:Math.round(b.y),w:Math.round(b.width),h:Math.round(b.height),sx:screenX,sy:screenY});})()`));
  res.leaf = leaf;
  fastClick(leaf.sx + leaf.x + Math.round(leaf.w / 2), leaf.sy + leaf.y + Math.round(leaf.h / 2)); await L.sleep(650);
  res.latInMenuBefore = await menuLat(); res.mainBefore = JSON.parse(await mainState());
  L.shot('80c_fullscreen_tools_stat_submenu.png', true);
  console.log('in menu lat', JSON.stringify(res.latInMenuBefore), 'main lat', res.mainBefore.lat);
  const q = res.latInMenuBefore;
  fastClick(q.sx + q.x + Math.round(q.w / 2), q.sy + q.y + Math.round(q.h / 2)); await L.sleep(500);
  res.latInMenuAfter = await menuLat(); res.mainAfter = JSON.parse(await mainState());
  console.log('after click', JSON.stringify({cls:res.latInMenuAfter.cls, lat:res.mainAfter.lat}));
  // 关菜单（点画面空白）
  fastClick(300, 1200); await L.sleep(500);
  res.afterClose = JSON.parse(await mainState());
  // 退全屏
  off = L.t07size(); L.ps('hotkey.ps1', ['-Keys', 'Ctrl+Alt+F']); await L.sleep(1600);
  res.exit = { main: JSON.parse(await mainState()), winclient: L.ps('winclient.ps1'), log: L.t07from(off) };
  console.log('EXIT', JSON.stringify(res.exit.main));
  fs.writeFileSync(path.join(L.LOG, 'p8_coupling2_menu_sync_result.json'), JSON.stringify(res, null, 2));
})().catch(e => { console.error('ERR', e && e.stack || e); try { fs.writeFileSync(path.join(L.LOG, 'p8_PARTIAL.json'), JSON.stringify(res, null, 2)); } catch {} process.exit(1); });
