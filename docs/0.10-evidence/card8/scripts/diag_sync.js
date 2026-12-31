'use strict';
const L = require('./lib.js');
const fs = require('node:fs');
const path = require('node:path');
(async () => {
  const CW = 680, CH = 293;
  const tools = await L.ev('main', `(()=>{const e=document.querySelector('[data-act="rmenu"][data-m="tools"]');const b=e.getBoundingClientRect();return {sx:${CW}+Math.round(b.x+b.width/2),sy:${CH}+Math.round(b.y+b.height/2)}})()`);
  L.click(tools.sx, tools.sy); await L.sleep(600);
  const item = await L.ev('menu', `(()=>{const els=[...document.querySelectorAll('button,div,span')].filter(e=>e.children.length===0&&(e.textContent||'').trim()==='状态栏'); if(!els.length) return null; const e=els[0]; const b=e.getBoundingClientRect(); return {x:Math.round(b.x),y:Math.round(b.y),w:Math.round(b.width),h:Math.round(b.height),sx:screenX,sy:screenY};})()`);
  L.click(item.sx + item.x + Math.round(item.w / 2), item.sy + item.y + Math.round(item.h / 2)); await L.sleep(800);
  const info = await L.ev('menu', `(()=>{const all=[...document.querySelectorAll('[data-k="@statFields.latency"]')]; return {sx:screenX,sy:screenY,iw:innerWidth,ih:innerHeight,all:all.map(e=>{const b=e.getBoundingClientRect();return {cls:e.className,r:[Math.round(b.x),Math.round(b.y),Math.round(b.width),Math.round(b.height)],vis:getComputedStyle(e).visibility,disp:getComputedStyle(e).display,oe:e.offsetParent!==null}})}})()`);
  console.log('MENU INFO', JSON.stringify(info));
  const t = info.all.find(x => x.oe && x.r[2] > 0) || info.all[0];
  const bx = info.sx + t.r[0] + Math.round(t.r[2] / 2), by = info.sy + t.r[1] + Math.round(t.r[3] / 2);
  console.log('before main', await L.ev('main', `JSON.stringify({lat:S.rd.statFields.latency,mwk:menuWinKind,menu:S.menu,menu2:S.menu2})`));
  console.log('click', bx, by);
  L.click(bx, by);
  for (let i = 0; i < 8; i++) { await L.sleep(150); console.log(i, await L.ev('main', `JSON.stringify({lat:S.rd.statFields.latency,mwk:menuWinKind,menu:S.menu,menu2:S.menu2})`)); }
  L.shot('diag_sync_after_click.png', true);
  fs.writeFileSync(path.join(L.LOG, 'diag_sync.json'), JSON.stringify({ tools, item, info, click: [bx, by] }, null, 2));
})().catch(e => { console.error('ERR', e && e.stack || e); process.exit(1); });
