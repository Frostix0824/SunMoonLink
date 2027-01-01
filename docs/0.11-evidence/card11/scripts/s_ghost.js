'use strict';
// 幽灵会话：关闭指定标签（默认活动标签=2），在主进程/渲染层留档等待 30 秒
const { openPage, sleep } = require('./ev.js');
(async () => {
  const pg = await openPage('main');
  const before = await pg.evaluate(`JSON.stringify({tabs:S.tabs.map(t=>({id:t.id,name:t.name})),active:S.active,view:S.view,remote:!!S.remote,sessions:[...VIDEO.sessions.values()].map(s=>({tabId:s.tabId,hidden:!!s.hidden,ready:!!(s.status&&s.status.ready),pid:s.status&&s.status.pid}))})`);
  console.log('BEFORE ' + before);
  const r = await pg.evaluate(`(async()=>{ const id=(S.active||2); const t=S.tabs.find(x=>x.id===id); closeTabById(id); await new Promise(r=>setTimeout(r,3000)); return JSON.stringify({closed:id, tabs:S.tabs.map(t=>({id:t.id,name:t.name})), active:S.active, view:S.view, remote:!!S.remote, sessions:[...VIDEO.sessions.values()].map(s=>({tabId:s.tabId,hidden:!!s.hidden,ready:!!(s.status&&s.status.ready),pid:s.status&&s.status.pid}))}); })()`);
  console.log('AFTER3S ' + r);
  await sleep(30000);
  const r2 = await pg.evaluate(`JSON.stringify({tabs:S.tabs.map(t=>({id:t.id,name:t.name})),active:S.active,view:S.view,remote:!!S.remote,sessions:[...VIDEO.sessions.values()].map(s=>({tabId:s.tabId,hidden:!!s.hidden,ready:!!(s.status&&s.status.ready),pid:s.status&&s.status.pid}))})`);
  console.log('AFTER33S ' + r2);
  try { pg.cli.close(); } catch (_) {}
})().catch((e) => { console.error(String((e && e.stack) || e)); process.exit(1); });
