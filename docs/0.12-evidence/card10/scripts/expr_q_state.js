(()=>{
  const out = { now:new Date().toISOString(), cur:S.cur, remote:S.remote, active:S.active, view:S.view,
    tabs:(S.tabs||[]).map(t=>({id:t.id,dev:t.dev,screen:t.screen,mode:t.mode,label:t.label||t.name, keys:Object.keys(t).slice(0,40)})),
    sessions: VIDEO&&VIDEO.sessions? [...VIDEO.sessions.keys()] : null,
    mounting: VIDEO&&VIDEO.mounting? [...VIDEO.mounting] : null,
    dead: VIDEO&&VIDEO.dead? [...VIDEO.dead] : null,
    devs:(S.devs||[]).map(d=>({id:d.id,name:d.name,host:d.host,paired:d.paired})),
    hz:S.hz, hzMax:S.hzMax, scale:S.opts&&S.opts.scale,
    menu:S.menu||null
  };
  try{ out.prefA = prefOf('dev_1798704562356_1'); }catch(e){ out.prefErr=String(e); }
  const t=curTab(); if(t){ const ss=sessOf(t.id); if(ss){ out.curSessKeys=Object.keys(ss); out.curStatus=ss.status||null; } }
  out.winClass=document.querySelector('.win')?document.querySelector('.win').className:null;
  out.rstat=document.querySelector('.rstat')?document.querySelector('.rstat').innerText.replace(/\s+/g,' '):null;
  return JSON.stringify(out);
})()
