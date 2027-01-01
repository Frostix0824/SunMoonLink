(()=>{
  const t=curTab(); const s=t?sessOf(t.id):null;
  const out={tabKeys:t?Object.keys(t):null, sessKeys:s?Object.keys(s):null};
  if(s){
    const st=s.status||{};
    out.st={}; for(const k of Object.keys(st)){ const v=st[k]; out.st[k]=(typeof v==='object')?v:((typeof v==='string'&&v.length>80)?v.slice(0,80):v); }
    out.simple={}; for(const k of Object.keys(s)){ const v=s[k]; if(['object','function'].includes(typeof v)) continue; out.simple[k]=v; }
  }
  try{ out.S={hz:S.hz, hzMax:S.hzMax, curDev:S.cur&&S.cur.dev, active:S.active}; }catch(e){ out.Serr=String(e); }
  return JSON.stringify(out);
})()
