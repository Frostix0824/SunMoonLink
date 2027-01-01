'use strict';
// 打印 hosts 状态 + 渲染层会话 + 独立页标题栏信息
const { openPage } = require('./ev.js');
(async () => {
  const pg = await openPage('main');
  const hosts = await pg.evaluate(`window.sunmoon.dev.host2('state').then(r=>JSON.stringify(r))`);
  console.log('HOSTS ' + hosts);
  let det = null;
  try { const dp = await openPage('detached'); det = await dp.evaluate(`JSON.stringify({title:document.title, tb:document.getElementById('tbName')&&document.getElementById('tbName').textContent, sub:document.getElementById('tbSub')&&document.getElementById('tbSub').textContent, slot:(()=>{const s=document.getElementById('slot'); if(!s) return null; const r=s.getBoundingClientRect(); return {x:r.x,y:r.y,w:r.width,h:r.height};})(), iw:innerWidth, ih:innerHeight, dpr:devicePixelRatio, ds:window.__detState?window.__detState():null})`); dp.cli.close(); } catch(e) { det = 'ERR ' + e.message; }
  console.log('DET ' + det);
  const st = await pg.evaluate(`JSON.stringify({tabs:S.tabs.map(t=>({id:t.id,name:t.name})),active:S.active,view:S.view,remote:!!S.remote,detached:[...DETACHED_TABS.keys()],sessions:[...VIDEO.sessions.values()].map(s=>({tabId:s.tabId,key:s.key,hidden:!!s.hidden,ready:!!(s.status&&s.status.ready),pid:s.status&&s.status.pid}))})`);
  console.log('MAIN ' + st);
  try { pg.cli.close(); } catch (_) {}
})().catch((e) => { console.error(String((e && e.stack) || e)); process.exit(1); });
