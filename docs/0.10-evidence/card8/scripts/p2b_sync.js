/** 卡8 耦合点2 补证：右键状态栏面板 ↔ 功能→状态栏 勾选双向同步（真点，快速跳点避免菜单悬停串档） */
'use strict';
const L = require('./lib.js');
const fs = require('node:fs');
const CW = 680, CH = 293;
function fastClick(x, y) { return L.ps('c5input.ps1', ['-Op', 'click', '-X', String(x), '-Y', String(y), '-Steps', '1', '-IntervalMs', '0']); }
(async () => {
  const out = {};
  out.start = await L.ev('main', `JSON.stringify({lat:S.rd.statFields.latency})`);
  // 功能→状态栏
  const tools = await L.ev('main', `(()=>{const e=document.querySelector('[data-act="rmenu"][data-m="tools"]');const b=e.getBoundingClientRect();return {sx:${CW}+Math.round(b.x+b.width/2),sy:${CH}+Math.round(b.y+b.height/2)}})()`);
  L.click(tools.sx, tools.sy); await L.sleep(500);
  const item = await L.ev('menu', `(()=>{const els=[...document.querySelectorAll('button,div,span')].filter(e=>e.children.length===0&&(e.textContent||'').trim()==='状态栏'); const e=els[0]; const b=e.getBoundingClientRect(); return {x:Math.round(b.x),y:Math.round(b.y),w:Math.round(b.width),h:Math.round(b.height),sx:screenX,sy:screenY};})()`);
  fastClick(item.sx + item.x + Math.round(item.w / 2), item.sy + item.y + Math.round(item.h / 2)); await L.sleep(600);
  const q1 = await L.ev('menu', `(()=>{const e=[...document.querySelectorAll('[data-k="@statFields.latency"]')].find(x=>x.offsetParent!==null); const b=e.getBoundingClientRect(); return {cls:e.className,sx:screenX,sy:screenY,x:Math.round(b.x),y:Math.round(b.y),w:Math.round(b.width),h:Math.round(b.height)}})()`);
  out.menuBefore = { cls: q1.cls, main: await L.ev('main', `JSON.stringify({lat:S.rd.statFields.latency,mwk:menuWinKind,menu2:S.menu2})`) };
  fastClick(q1.sx + q1.x + Math.round(q1.w / 2), q1.sy + q1.y + Math.round(q1.h / 2)); await L.sleep(450);
  const q2 = await L.ev('menu', `(()=>{const e=[...document.querySelectorAll('[data-k="@statFields.latency"]')].find(x=>x.offsetParent!==null); return e.className})()`);
  out.menuAfterClick = { cls: q2, main: await L.ev('main', `JSON.stringify({lat:S.rd.statFields.latency,mwk:menuWinKind,menu2:S.menu2})`) };
  L.shot('55_tools_latency_on_window.png', true);
  L.esc(); await L.sleep(350); L.esc(); await L.sleep(350);
  // 右键状态栏面板
  const bar = await L.ev('main', `(()=>{const b=document.querySelector('#remote .rstat').getBoundingClientRect(); return {sx:${CW}+Math.round(b.x+b.width/2), sy:${CH}+Math.round(b.y+b.height/2)}})()`);
  L.rclick(bar.sx, bar.sy); await L.sleep(600);
  const q3 = await L.ev('menu', `(()=>{const e=[...document.querySelectorAll('[data-k="@statFields.latency"]')].find(x=>x.offsetParent!==null); const b=e.getBoundingClientRect(); return {cls:e.className,sx:screenX,sy:screenY,x:Math.round(b.x),y:Math.round(b.y),w:Math.round(b.width),h:Math.round(b.height)}})()`);
  out.panelSees = { cls: q3.cls, main: await L.ev('main', `JSON.stringify({lat:S.rd.statFields.latency,mwk:menuWinKind})`) };
  L.shot('56_panel_latency_on_window.png', true);
  fastClick(q3.sx + q3.x + Math.round(q3.w / 2), q3.sy + q3.y + Math.round(q3.h / 2)); await L.sleep(450);
  const q4 = await L.ev('menu', `(()=>{const e=[...document.querySelectorAll('[data-k="@statFields.latency"]')].find(x=>x.offsetParent!==null); return e.className})()`);
  out.panelAfterClick = { cls: q4, main: await L.ev('main', `JSON.stringify({lat:S.rd.statFields.latency,mwk:menuWinKind})`) };
  L.esc(); await L.sleep(400);
  out.final = await L.ev('main', `JSON.stringify({lat:S.rd.statFields.latency,mwk:menuWinKind,menu:S.menu,menu2:S.menu2})`);
  fs.writeFileSync(__dirname + '/../logs/c2_sync.json', JSON.stringify(out, null, 2));
  console.log(JSON.stringify(out, null, 1));
})().catch(e => { console.error('ERR', e && e.stack || e); process.exit(1); });
