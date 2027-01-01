(async()=>{
  /* 先在页内原子地完成一次 /displays 现读并写入缓存（模拟用户看到列表刚刷新后立刻点开始串流），再点按钮 */
  const d=curDev();
  const r = await window.sunmoon.renderer.peerDisplays({host:d.host});
  const entry = Object.assign({}, r, {pending:false, checked:true, at:Date.now()});
  VDD_CACHE.set(d.id||d.host, entry);
  if(entry.ok) VDD_LAST_OK.set(d.id||d.host, entry);
  onPeerDisplaysLoaded(d, entry);
  if(entry.ok && Array.isArray(entry.displays) && entry.displays.length){
    S.screenInitFor = d.id;
    S.screens = entry.displays.map(x=>x.deviceId).filter(Boolean);
    S.screen = S.screens[0];
  }
  render();
  await new Promise(r=>setTimeout(r,300));
  const b=document.querySelector('#main [data-act="stream"]');
  if(!b) return 'no btn';
  b.click();
  const t0=Date.now(); let st=null;
  while(Date.now()-t0<30000){
    await new Promise(r=>setTimeout(r,500));
    const tab=curTab();
    st={t:Date.now()-t0,remote:S.remote,active:S.active,tab:tab?{id:tab.id,dev:tab.dev,screen:tab.screen,mode:tab.mode,labelKind:tab.labelKind}:null,sessions:VIDEO.sessions?VIDEO.sessions.size:null,mounting:[...(VIDEO.mounting||[])],dead:[...(VIDEO.dead||[])],linkFail:VIDEO.linkFail?[...VIDEO.linkFail.entries()]:null};
    if((S.remote&&tab&&VIDEO.sessions&&VIDEO.sessions.size)||st.dead.length||st.linkFail) break;
  }
  return JSON.stringify(st);
})()
