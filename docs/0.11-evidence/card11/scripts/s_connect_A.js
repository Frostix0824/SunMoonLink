'use strict';
// 选 A 的显示器1（若未选屏）并起流，等 ready
const { openPage, sleep } = require('./ev.js');
(async () => {
  const pg = await openPage('main');
  const r = await pg.evaluate(`(async()=>{
    const sl=ms=>new Promise(r=>setTimeout(r,ms));
    const did='{5a4ae058-e393-5593-8f46-7d02e0010631}';
    const d=DEVICES['dev_1798704562356_1'];
    if(!d) return JSON.stringify({err:'no dev'});
    S.cur=d.id; S.view='host'; S.screen=did; S.screenInitFor=null; S.screens=[did]; render();
    await sl(400);
    let err='';
    try{ await startStreamFlow(false); }catch(e){ err=String(e&&e.message||e); }
    await sl(1500);
    for(let i=0;i<80;i++){
      const s=[...VIDEO.sessions.values()].find(x=>(S.tabs.find(t=>t.id===x.tabId)||{}).dev==='dev_1798704562356_1');
      if(s&&s.status&&s.status.ready) break;
      await sl(250);
    }
    await sl(600);
    return JSON.stringify({err, tabs:S.tabs.map(t=>({id:t.id,name:t.name,dev:t.dev})), active:S.active, view:S.view, remote:!!S.remote,
      sessions:[...VIDEO.sessions.values()].map(x=>({tabId:x.tabId,key:x.key,hidden:!!x.hidden,budget:x.budget,ready:!!(x.status&&x.status.ready),pid:x.status&&x.status.pid}))});
  })()`);
  console.log(r);
  try { pg.cli.close(); } catch (_) {}
})().catch((e) => { console.error(String((e && e.stack) || e)); process.exit(1); });
