'use strict';
const L = require('../lib3.js');
(async()=>{
  const res = { steps: [] };
  const off0 = L.t07size();
  console.log('BEFORE', JSON.stringify(await L.state()), 'pids', JSON.stringify(L.smcorePids()));
  await L.ev('main', `(()=>{const el=document.querySelector('[data-act=home]'); el.click(); return 'ok';})()`);
  await L.sleep(700);
  await L.ev('main', `(async()=>{const el=document.querySelector('[data-act=device][data-id="dev_1798704437590_1"]'); if(!el) return 'no dev I'; el.click(); await new Promise(r=>setTimeout(r,700)); render(); await new Promise(r=>setTimeout(r,500)); await startStreamFlow(false); return 'started';})()`);
  await L.sleep(1500);
  let state = await L.state();
  // wait tab2 ready
  for(let i=0;i<60;i++){
    const js = await L.ev('main', `(()=>{const s=[...VIDEO.sessions.values()].find(x=>x.tabId===2);return JSON.stringify(s?{ready:!!(s.status&&s.status.ready),hidden:s.hidden,budget:s.budget,key:s.key}:null);})()`);
    if(js && JSON.parse(js||'null') && JSON.parse(js).ready) break;
    await L.sleep(500);
  }
  await L.sleep(800);
  state = await L.state();
  console.log('AFTER_CONNECT_TAB2', JSON.stringify(state), 'pids', JSON.stringify(L.smcorePids()));
  console.log('LOG\n' + L.t07from(off0));
  L.wfile('t4_connect_tab2_state.json', { state, pids: L.smcorePids(), log: L.t07from(off0) });
})().catch(e=>{ console.error('ERR', e && e.stack || e); process.exit(1); });

