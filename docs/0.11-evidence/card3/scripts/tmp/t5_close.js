'use strict';
const L = require('../lib3.js');
(async()=>{
  const res = { steps: [] };
  const off = L.t07size();
  const snap = async(tag) => ({ tag, state: await L.state(), pids: L.smcorePids(), probe: L.probe() });
  res.steps.push(await snap('before'));
  await L.ev('main', `(()=>{const el=document.querySelector('[data-act=closetab][data-id="2"]'); if(!el) return 'no x2'; el.click(); return 'ok';})()`);
  await L.sleep(1500);
  res.steps.push(await snap('after_close_tab2'));
  await L.ev('main', `(()=>{const el=document.querySelector('[data-act=closetab][data-id="1"]'); if(!el) return 'no x1'; el.click(); return 'ok';})()`);
  await L.sleep(1500);
  res.steps.push(await snap('after_close_tab1'));
  res.log = L.t07from(off);
  for(const s of res.steps) console.log(s.tag, 'pids='+JSON.stringify(s.pids), 'tabs='+JSON.stringify(s.state.tabs.map(t=>t.id)), 'sessions='+JSON.stringify(s.state.sessions.map(x=>({tab:x.tabId,hidden:x.hidden}))), 'probe='+JSON.stringify(s.probe.rect||null));
  console.log('LOG\n'+res.log);
  L.wfile('07_close_tab_result.json', res);
})().catch(e=>{ console.error('ERR', e && e.stack || e); process.exit(1); });
