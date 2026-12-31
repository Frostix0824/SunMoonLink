'use strict';
const L = require('../lib3.js');
(async()=>{
  await L.ev('main', "(()=>{VDD_CACHE.delete('dev_1798704562356_1'); openDevice('dev_1798704562356_1'); return 'ok';})()");
  const t0 = Date.now(); let pe=null;
  while(Date.now()-t0 < 30000){
    const js = await L.ev('main', `(()=>{const p=peerDisplaysOf(curDev());return JSON.stringify(p?{ok:!!p.ok,checked:!!p.checked,n:(p.displays||[]).length,screens:(S.screens||[]).length}:null);})()`);
    pe = JSON.parse(js||'null');
    if(pe && pe.checked && pe.screens>0) break;
    await L.sleep(400);
  }
  console.log('PE', JSON.stringify(pe));
  await L.ev('main', `(async()=>{await startStreamFlow(false); return 'ok';})()`);
  await L.sleep(1800);
  for(let i=0;i<80;i++){
    const js = await L.ev('main', `(()=>{const s=[...VIDEO.sessions.values()].find(x=>x.tabId===1);return JSON.stringify(s?{ready:!!(s.status&&s.status.ready),pid:s.status&&s.status.pid,hidden:s.hidden}:null);})()`);
    const o = JSON.parse(js||'null'); if(o && o.ready) break;
    await L.sleep(300);
  }
  await L.sleep(500);
  console.log('STATE', JSON.stringify(await L.state()), 'pids', JSON.stringify(L.smcorePids()));
})().catch(e=>{ console.error('ERR', e && e.stack || e); process.exit(1); });
