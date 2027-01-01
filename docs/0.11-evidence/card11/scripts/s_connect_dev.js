'use strict';
// 用法：node s_connect_dev.js <main|detached> <A|I>  —— 点设备卡→startStreamFlow，等该设备会话 ready，打印状态
const { openPage, sleep } = require('./ev.js');
(async () => {
  const kind = process.argv[2] || 'main';
  const target = process.argv[3] || 'A';
  const pg = await openPage(kind);
  const r = await pg.evaluate(`(async()=>{
    const sl=ms=>new Promise(r=>setTimeout(r,ms));
    const wait=ms=>new Promise(r=>setTimeout(r,ms));
    const devs=[...document.querySelectorAll('[data-act="device"]')];
    const dev=devs.find(e=>e.dataset.id===${JSON.stringify(target)}) || devs.find(e=>(e.innerText||'').trim().startsWith(${JSON.stringify(target)}));
    if(!dev) return JSON.stringify({err:'no-device',ids:devs.map(e=>e.dataset.id),body:document.body.innerText.slice(0,300)});
    dev.click();
    await wait(900);
    const before={tabs:S.tabs.map(t=>t.id)};
    try{ await startStreamFlow(false); }catch(e){ var err=String(e&&e.message||e); }
    await wait(1500);
    if(!S.tabs.length || S.tabs.length<=before.tabs.length){ try{ await startStreamFlow(false); }catch(e){ err=String(e&&e.message||e); } await wait(1500); }
    let s=null;
    for(let i=0;i<80;i++){
      s=[...VIDEO.sessions.values()].filter(x=>x.status&&x.status.ready).pop() || [...VIDEO.sessions.values()].pop();
      const t=S.tabs.find(t=>t.dev===${JSON.stringify(target)});
      const ss=t?VIDEO.sessions.get(t.id):null;
      if(ss&&ss.status&&ss.status.ready){ s=ss; break; }
      await wait(250);
    }
    return JSON.stringify({
      err: (typeof err==='string'?err:''),
      tabs:S.tabs.map(t=>({id:t.id,name:t.name,dev:t.dev,dispNo:t.dispNo,labelKind:t.labelKind})),
      active:S.active, view:S.view, remote:!!S.remote,
      sessions:[...VIDEO.sessions.values()].map(x=>({tabId:x.tabId,key:x.key,hidden:!!x.hidden,budget:x.budget,ready:!!(x.status&&x.status.ready),pid:x.status&&x.status.pid}))
    });
  })()`);
  console.log(r);
  try { pg.cli.close(); } catch (_) {}
})().catch((e) => { console.error(String((e && e.stack) || e)); process.exit(1); });
