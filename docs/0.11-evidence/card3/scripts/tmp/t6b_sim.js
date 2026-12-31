'use strict';
const L = require('../lib3.js');
const { execFileSync } = require('node:child_process');
async function prompt() {
  return await L.ev('main', `(()=>{try{const p=currentPrompt();return JSON.stringify(p||null);}catch(e){return JSON.stringify({err:String(e&&e.message||e)});}})()`);
}
(async()=>{
  const res = { steps: [] };
  const off = L.t07size();
  const appBefore = L.appLogLines().length;
  const snap = async(tag, shot) => {
    const st = await L.state(); const pids = L.smcorePids(); const pr = await prompt();
    const o = { tag, t: new Date().toISOString(), state: st, pids, prompt: pr };
    if(shot){ L.ps('bring_app.ps1'); await L.sleep(300); o.shot = L.shot(shot); }
    res.steps.push(o); console.log(tag, 'pids='+JSON.stringify(pids), 'hidden='+JSON.stringify(st.sessions.map(s=>s.hidden)), 'ready='+JSON.stringify(st.sessions.map(s=>s.status&&s.status.ready)), 'prompt='+pr);
  };
  await snap('visible_before');
  await L.ev('main', `(()=>{const el=[...document.querySelectorAll('[data-act=nav]')].find(e=>(e.textContent||'').trim()==='设置'); el.click(); return 'ok';})()`);
  await L.sleep(1200);
  await snap('hidden_before_kill');
  const victim = L.smcorePids()[0];
  res.killedPid = victim;
  if(victim){
    execFileSync('pwsh', ['-NoProfile','-Command',`Stop-Process -Id ${victim} -Force`], { encoding:'utf8' });
    console.log('KILLED smcore', victim);
  }
  for(let i=1;i<=12;i++){
    await L.sleep(2000);
    await snap('after_kill_'+i+'s');
  }
  const offBack = L.t07size();
  await L.ev('main', `(()=>{const el=document.querySelector('[data-act=tab][data-id="'+S.active+'"]') || document.querySelector('[data-act=tab]'); if(!el) return 'no tab'; el.click(); return 'ok';})()`);
  await L.sleep(1500);
  await snap('back_stream', '08b_t6_sim_back_stream.png');
  await L.sleep(3000);
  await snap('back_stream_after4s');
  res.logAll = L.t07from(off);
  res.logBack = L.t07from(offBack);
  res.appLines = L.appLogLines().slice(appBefore).filter(l=>/SESSHIDE|QUALITY|reconnect|user-stop|mount|stop\(/i.test(l));
  L.wfile('08b_t6_sim_connection_drop_result.json', res);
  console.log('LOG\n'+res.logAll);
  console.log('APP\n'+res.appLines.join('\n'));
})().catch(e=>{ console.error('ERR', e && e.stack || e); process.exit(1); });
