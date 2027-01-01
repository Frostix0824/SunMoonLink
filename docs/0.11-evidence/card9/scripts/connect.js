'use strict';
// 卡8 取证辅助：在指定宿主页里点设备卡 + 开始串流，等首帧就绪，返回状态摘要。
// 用法：node connect.js [main|host2] [设备名或设备id]
const { openPage, sleep } = require('./ev.js');
(async () => {
  const kind = process.argv[2] || 'main';
  const target = process.argv[3] || 'A';
  const pg = await openPage(kind);
  const r = await pg.evaluate(`(async()=>{
    const wait=ms=>new Promise(r=>setTimeout(r,ms));
    const devs=[...document.querySelectorAll('[data-act="device"]')];
    const dev=devs.find(e=>e.dataset.id===${JSON.stringify(target)}) || devs.find(e=>(e.innerText||'').trim().startsWith(${JSON.stringify(target)}));
    if(!dev) return JSON.stringify({err:'no-device',ids:devs.map(e=>e.dataset.id),body:document.body.innerText.slice(0,200)});
    dev.click();
    await wait(900);
    const st0={view:S.view,remote:!!S.remote,cur:S.cur};
    await startStreamFlow(false);
    await wait(2500);
    if(!S.tabs.length){ await startStreamFlow(false); await wait(2500); }
    for(let i=0;i<80;i++){
      const s=[...VIDEO.sessions.values()][0];
      if(s && s.status && s.status.ready) break;
      await wait(250);
    }
    const s=[...VIDEO.sessions.values()][0];
    return JSON.stringify({
      st0, tabs:S.tabs.map(t=>({id:t.id,name:t.name,dev:t.dev,mode:t.mode})), active:S.active, view:S.view, remote:!!S.remote,
      session:s?{tabId:s.tabId,key:s.key,budget:s.budget,reqBps:s.req&&s.req.bitrate,hidden:s.hidden,autoBitrate:s.autoBitrate,lastVisibleBps:s.lastVisibleBps,everReady:s.everReady,status:s.status&&{ready:s.status.ready,pid:s.status.pid,codec:s.status.codec}}:null
    });
  })()`);
  console.log(r);
  try { pg.cli.close(); } catch (_) {}
})().catch((e) => { console.error(String((e && e.stack) || e)); process.exit(1); });
