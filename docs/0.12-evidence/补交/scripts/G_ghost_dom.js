// 0.12-10 任务C：从 补交/logs/D/sampler_run2.jsonl 抽出幽灵会话（放弃后）与两张截图同时刻的 DOM 读数
const fs=require('fs');
const p='D:/dev/SunMoonLink/docs/0.12-evidence/补交/logs/D/sampler_run2.jsonl';
const rows=fs.readFileSync(p,'utf8').split(/\r?\n/).filter(Boolean).map(l=>{try{return JSON.parse(l)}catch{return null}}).filter(Boolean);
function pick(t){ // t epoch ms target, 返回最接近该时刻的一条
  let best=null,bd=1e18;
  for(const r of rows){ const d=Math.abs(r.t-t); if(d<bd){bd=d;best=r;} }
  return {delta_ms:bd,row:best};
}
function slim(r){ return {t:r.t,iso:r.iso,n:r.n,tabs:r.main.tabs,active:r.main.active,remote:r.main.remote,sessions:r.main.sessions,dead:r.main.dead,reconnecting:r.main.reconnecting,status:r.main.status,rstat:r.main.rstat,toast:r.main.toast,promptText:r.chrome&&r.chrome.promptText,promptVisible:r.chrome&&r.chrome.promptVisible,promptClass:r.chrome&&r.chrome.promptClass,cstat:r.chrome&&r.chrome.cstat}; }
const t106=Date.parse('2027-01-01T23:51:02.600+08:00');
const tEnd=Date.parse('2027-01-01T23:53:14.700+08:00');
const abandon=rows.find(r=>r.main && r.main.sessions && r.main.sessions.length===0 && r.main.dead && r.main.dead.length>0);
const stateRows=rows.filter(r=>r.main && r.main.sessions && r.main.sessions.length===0 && r.main.dead && r.main.dead.includes(2));
const out={
  source:p,
  abandon_first:slim(abandon),
  ghosts_count:stateRows.length,
  ghosts_window:{first:slim(stateRows[0]),last:slim(stateRows[stateRows.length-1])},
  nearest_t106s: (()=>{const x=pick(t106); return {delta_ms:x.delta_ms,row:slim(x.row)};})(),
  nearest_99end: (()=>{const x=pick(tEnd); return {delta_ms:x.delta_ms,row:slim(x.row)};})(),
  tabs_unique:[...new Set(stateRows.map(r=>JSON.stringify(r.main.tabs)))],
  sessions_unique:[...new Set(stateRows.map(r=>JSON.stringify(r.main.sessions)))],
  dead_unique:[...new Set(stateRows.map(r=>JSON.stringify(r.main.dead)))],
  active_unique:[...new Set(stateRows.map(r=>JSON.stringify(r.main.active)))],
};
fs.writeFileSync('D:/dev/SunMoonLink/docs/0.12-evidence/补交/logs/G/C_ghost_dom.json',JSON.stringify(out,null,1));
console.log(JSON.stringify({abandon_first:out.abandon_first,ghosts_count:out.ghosts_count,ghosts_window:out.ghosts_window,nearest_t106s:out.nearest_t106s,nearest_99end:out.nearest_99end,tabs_unique:out.tabs_unique,sessions_unique:out.sessions_unique,dead_unique:out.dead_unique},null,1));
