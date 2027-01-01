const fs=require('fs');
const lines=fs.readFileSync('C:/sml_supp/D/sampler.jsonl','utf8').trim().split('\n');
const rows=lines.map(l=>{try{return JSON.parse(l)}catch(e){return null}}).filter(x=>x&&x.t);
const cut=Date.parse('2027-01-01T15:49:17.222Z');
const restore=Date.parse('2027-01-01T15:51:00.304Z');
function cst(ms){return new Date(ms+8*3600*1000).toISOString().slice(11,23)}
function rel(ms){return ((ms-cut)/1000).toFixed(2)}
console.log('rows',rows.length,'first',cst(rows[0].t),'last',cst(rows[rows.length-1].t));
let prevKey='';let prevPKey='';let prevStateKey='';
for(const r of rows){
  const c=r.chrome||{}; const m=r.main||{};
  const pKey=c.promptVisible?('VIS:'+c.promptText+'|op='+c.promptOpacity+'|rect='+(c.promptRect?`${c.promptRect.x},${c.promptRect.y},${c.promptRect.w},${c.promptRect.h},c${c.promptRect.cx},${c.promptRect.cy}`:'')):('HID:'+c.promptText);
  if(pKey!==prevPKey){ console.log(`[PROMPT] ${cst(r.t)} rel=${rel(r.t)} ${pKey}`); prevPKey=pKey; }
  const st=m.status; const sk=JSON.stringify({tabs:m.tabs,active:m.active,remote:m.remote,sess:m.sessions,mount:m.mounting,recon:m.reconnecting,dead:m.dead,ready:st&&st.ready,conn:st&&st.connected,dec:st?st.dec1s:null,rstat:m.rstat,toast:m.toast});
  if(sk!==prevStateKey){ console.log(`[STATE] ${cst(r.t)} rel=${rel(r.t)} ${sk}`); prevStateKey=sk; }
}

