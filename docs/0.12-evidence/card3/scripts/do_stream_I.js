(async()=>{
  S.view='host'; S.cur='dev_1798704437590_1';
  S.streamPrefs[S.cur]={resMode:'inherit',res:null,fpsMode:'inherit',fps:null,bpsMode:'inherit',bps:null,bpsCustom:null};
  render(); await new Promise(r=>setTimeout(r,1000));
  const b=document.querySelector('#main [data-act="stream"]');
  if(!b) return 'no stream btn';
  b.click();
  const t0=Date.now(); let st=null;
  while(Date.now()-t0<20000){
    await new Promise(r=>setTimeout(r,500));
    const tab=curTab();
    st={remote:S.remote,active:S.active,tab:tab?{id:tab.id,dev:tab.dev,screen:tab.screen,mode:tab.mode}:null,sessions:VIDEO.sessions?VIDEO.sessions.size:null,mounting:[...(VIDEO.mounting||[])],dead:[...(VIDEO.dead||[])],linkFail:VIDEO.linkFail?[...VIDEO.linkFail.entries()]:null,tabs:S.tabs.length};
    if(S.remote&&tab&&tab.dev==='dev_1798704437590_1'&&VIDEO.sessions&&VIDEO.sessions.size>=1) break;
  }
  return JSON.stringify(st);
})()
