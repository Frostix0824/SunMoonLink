(async()=>{
  const sl = ms => new Promise(r=>setTimeout(r,ms));
  const dev = Array.from(document.querySelectorAll('[data-act=device]')).find(e=>e.dataset.id==='dev_1798704562356_1');
  if(!dev) return 'no device A el';
  dev.click();
  await sl(800);
  const st0 = {view:S.view, remote:!!S.remote, cur:S.cur};
  await startStreamFlow(false);
  await sl(2500);
  if(!S.tabs.length){ await startStreamFlow(false); await sl(2500); }
  for(let i=0;i<40;i++){
    const s=[...VIDEO.sessions.values()][0];
    if(s && s.status && s.status.ready) break;
    await sl(250);
  }
  const s=[...VIDEO.sessions.values()][0];
  return JSON.stringify({st0, tabs:S.tabs.map(t=>({id:t.id,name:t.name,dev:t.dev,mode:t.mode})), active:S.active, view:S.view, remote:!!S.remote,
    session: s ? {tabId:s.tabId,key:s.key,budget:s.budget,reqBps:s.req&&s.req.bitrate,hidden:s.hidden,autoBitrate:s.autoBitrate,lastVisibleBps:s.lastVisibleBps,status:s.status&&{ready:s.status.ready,pid:s.status.pid,codec:s.status.codec}} : null});
})()
