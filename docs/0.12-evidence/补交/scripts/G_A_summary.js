// 0.12-10 任务A：按补交口径从 200ms luma CSV + taskC_change record 复算黑屏段与首亮耗时
const fs=require('fs');
const base='D:/dev/SunMoonLink/docs/0.12-evidence/补交/logs/G/';
function analyze(lumaf, recf, sumf){
  const rec=JSON.parse(fs.readFileSync(base+recf,'utf8'));
  const sum=JSON.parse(fs.readFileSync(base+sumf,'utf8'));
  const lines=fs.readFileSync(base+lumaf,'utf8').trim().split(/\r?\n/);
  const rows=lines.slice(1).map(l=>{const p=l.split(','); return {t_ms:+p[0],abs_ms:+p[1],mean:+p[2]};}).map(r=>({...r,rel:r.abs_ms-rec.t0,dark:r.mean<12}));
  const dark=rows.filter(r=>r.dark);
  const segs=[]; let cur=null;
  for(const r of rows){ if(r.dark){ if(!cur){cur={first_dark:r.rel,last_dark:r.rel,frames:0,min:r.mean,max:r.mean};} cur.last_dark=r.rel; cur.frames++; cur.min=Math.min(cur.min,r.mean); cur.max=Math.max(cur.max,r.mean); }
    else if(cur){ cur.first_good=cur.last_dark<r.rel?r.rel:null; cur.first_good_mean=r.mean; segs.push(cur); cur=null; } }
  if(cur) segs.push(cur);
  for(const s of segs){ s.duration_first_dark_to_first_good=s.first_good!=null?s.first_good-s.first_dark:null; s.duration_first_dark_to_last_dark=s.last_dark-s.first_dark; }
  return {record:{qkey:rec.qkey,val:rec.val,t0:rec.t0,trigOk:sum.trigOk,firstNotReadyMs:sum.firstNotReadyMs,firstReadyAgainMs:sum.firstReadyAgainMs,promptSeen:sum.promptSeen,firstPromptMs:sum.firstPromptMs,finalW:sum.finalW,finalH:sum.finalH,finalFps:sum.finalFps,finalReady:sum.finalReady,finalDec1s:sum.finalDec1s,maxNotReadyStreakMs:sum.maxNotReadyStreakMs,promptTexts:sum.promptTexts},
    lumaRows:rows.length,segs};
}
const out={
  A1_fps_60_to_120: analyze('A1_fps_luma.csv','A1_fps_record.json','A1_fps_summary_stdout.txt'),
  A2_res_to_1920x1080: analyze('A2_res_luma.csv','A2_res_record.json','A2_res_summary_stdout.txt')
};
fs.writeFileSync(base+'A_summary.json',JSON.stringify(out,null,1));
console.log(JSON.stringify(out,null,1));
