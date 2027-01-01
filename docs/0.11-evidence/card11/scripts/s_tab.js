'use strict';
const { openPage, sleep } = require('./ev.js');
const cmd = process.argv[2];
(async () => {
  const pg = await openPage('main');
  const ev = (e) => pg.evaluate(e);
  if (cmd === 'click') {
    console.log(await ev(`(()=>{const el=document.querySelector('.tab[data-id="${process.argv[3]}"]'); if(!el) return 'no tab el'; el.click(); return 'clicked ' + el.innerText;})()`));
    await sleep(Number(process.argv[4] || 2200));
  } else if (cmd === 'detach') {
    console.log(await ev(`(async()=>{ const r = await detachTab(${Number(process.argv[3])}, null); return JSON.stringify({r, tabs:S.tabs.map(t=>t.id), detached: (typeof DETACHED_TABS!=='undefined' && DETACHED_TABS)?[...DETACHED_TABS]:null}); })()`));
    await sleep(Number(process.argv[4] || 2500));
  } else if (cmd === 'state') {
  }
  const st = await ev(`JSON.stringify({tabs:S.tabs.map(t=>({id:t.id,name:t.name,dev:t.dev})),active:S.active,view:S.view,remote:!!S.remote,detached:(typeof DETACHED_TABS!=='undefined'&&DETACHED_TABS)?[...DETACHED_TABS]:null,sessions:[...VIDEO.sessions.values()].map(s=>({tabId:s.tabId,key:s.key,hidden:!!s.hidden,ready:!!(s.status&&s.status.ready),pid:s.status&&s.status.pid,budget:s.budget}))})`);
  console.log(st);
  try { pg.cli.close(); } catch (_) {}
})().catch((e) => { console.error(String((e && e.stack) || e)); process.exit(1); });
