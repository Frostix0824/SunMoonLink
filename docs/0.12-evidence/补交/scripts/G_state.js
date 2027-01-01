(()=>{
  const out={now:new Date().toISOString(), cur:S.cur, remote:S.remote, active:S.active, view:S.view,
    tabs:(S.tabs||[]).map(t=>({id:t.id,dev:t.dev,screen:t.screen,mode:t.mode,label:t.label||t.name})),
    sessions:VIDEO&&VIDEO.sessions?[...VIDEO.sessions.keys()]:null,
    mounting:VIDEO&&VIDEO.mounting?[...VIDEO.mounting]:null,
    dead:VIDEO&&VIDEO.dead?[...VIDEO.dead]:null,
    devs:(S.devs||[]).map(d=>({id:d.id,name:d.name,host:d.host,paired:d.paired})),
    menu:S.menu||null
  };
  try{ out.prefA=prefOf('dev_1798704562356_1'); }catch(e){ out.prefErr=String(e); }
  const t=curTab(); if(t){ const ss=sessOf(t.id); if(ss){ out.curSessKeys=Object.keys(ss); out.curStatus=ss.status||null; out.pid=ss.pid||null; } }
  out.winClass=document.querySelector('.win')?document.querySelector('.win').className:null;
  out.rstat=document.querySelector('.rstat')?document.querySelector('.rstat').innerText.replace(/\s+/g,' '):null;
  out.bodyText=(document.body.innerText||'').replace(/\s+/g,' ').slice(0,500);
  return JSON.stringify(out);
})()
