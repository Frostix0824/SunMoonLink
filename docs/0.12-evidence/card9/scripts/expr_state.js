(()=>{
  const out = { cur: S.cur, curDevId: curDev() && curDev().id, remote: S.remote, active: S.active, tabs: (S.tabs||[]).map(t=>({id:t.id,dev:t.dev,screen:t.screen,mode:t.mode,label:t.label||t.name})), devs: (S.devs||S.devices||[]).map(d=>({id:d.id,name:d.name,host:d.host,self:!!d.self,paired:d.paired})) };
  out.prefA = S.streamPrefs && S.streamPrefs['dev_1798704562356_1'];
  out.optRes = opt('res','?'); out.optFps = opt('fpsSel','?'); out.optBps = opt('bps','?');
  out.mainText = document.getElementById('main') ? document.getElementById('main').innerText.replace(/\s+/g,' ').slice(0,600) : '';
  return JSON.stringify(out, null, 2);
})()
