'use strict';
const L = require('../lib3.js');
const fs = require('node:fs');
(async()=>{
  const name = process.argv[2] || 'settings'; // view nav: 设置 / 设备
  const tag = process.argv[3] || name;
  const res = { name, steps: [] };
  const off0 = L.t07size();
  const appBefore = L.appLogLines().length;
  L.ps('bring_app.ps1'); await L.sleep(900);
  res.steps.push({ step:'before', state: await L.state(), pids: L.smcorePids(), shot: L.shot(`01_${tag}_before.png`) });
  console.log('BEFORE', JSON.stringify(res.steps[0].state), 'pids', JSON.stringify(res.steps[0].pids));
  await L.ev('main', `(()=>{const el=[...document.querySelectorAll('[data-act=nav]')].find(e=>(e.textContent||'').trim()===${JSON.stringify(name)}); if(!el) return 'no nav'; el.click(); return 'clicked';})()`);
  await L.sleep(1200);
  L.ps('bring_app.ps1'); await L.sleep(500);
  res.steps.push({ step:'hidden', state: await L.state(), pids: L.smcorePids(), shot: L.shot(`02_${tag}_hidden_${name}.png`) });
  res.logHidden = L.t07from(off0);
  console.log('HIDDEN', JSON.stringify(res.steps[1].state), 'pids', JSON.stringify(res.steps[1].pids));
  console.log('LOG_HIDDEN\n' + res.logHidden);
  await L.sleep(300);
  const off1 = L.t07size();
  await L.ev('main', `(()=>{const el=document.querySelector('[data-act=tab][data-id="'+S.active+'"]') || document.querySelector('[data-act=tab]'); if(!el) return 'no tab'; el.click(); return 'clicked';})()`);
  await L.sleep(1200);
  L.ps('bring_app.ps1'); await L.sleep(400);
  res.steps.push({ step:'shown', state: await L.state(), pids: L.smcorePids(), shot: L.shot(`03_${tag}_back_stream.png`) });
  res.logShown = L.t07from(off1);
  res.appLines = L.appLogLines().slice(appBefore).filter(l=>/SESSHIDE|QUALITY/.test(l));
  console.log('SHOWN', JSON.stringify(res.steps[2].state), 'pids', JSON.stringify(res.steps[2].pids));
  console.log('LOG_SHOWN\n' + res.logShown);
  console.log('APP_SESSHIDE_QUALITY\n' + res.appLines.join('\n'));
  L.wfile(`t1_${tag}_result.json`, res);
})().catch(e=>{ console.error('ERR', e && e.stack || e); process.exit(1); });

