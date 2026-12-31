'use strict';
const L = require('../lib3.js');
const { execFileSync } = require('node:child_process');
function conns(pid){ try{ const all=execFileSync('netstat',['-ano'],{encoding:'utf8'}).split(/\r?\n/); return all.filter(l=>new RegExp('\\s'+pid+'\\s*$').test(l)).map(l=>l.trim()).join(' | '); }catch(e){ return 'ERR '+String(e.message); } }
(async()=>{
  const res = {};
  const pid = L.smcorePids()[0]; res.pid = pid;
  res.connVisible = conns(pid);
  const off = L.t07size();
  await L.ev('main', `(()=>{const el=[...document.querySelectorAll('[data-act=nav]')].find(e=>(e.textContent||'').trim()==='设置'); el.click(); return 'ok';})()`);
  await L.sleep(1500);
  res.stateHidden = await L.state();
  res.connHidden = conns(pid);
  res.aliveHidden = (()=>{ try{ return execFileSync('pwsh',['-NoProfile','-Command',`(Get-Process -Id ${pid}).Id`],{encoding:'utf8'}).trim(); }catch(e){ return 'DEAD'; } })();
  const off1 = L.t07size();
  await L.ev('main', `(()=>{const el=document.querySelector('[data-act=tab][data-id="'+S.active+'"]') || document.querySelector('[data-act=tab]'); el.click(); return 'ok';})()`);
  await L.sleep(1200);
  res.stateBack = await L.state(); res.pidsBack = L.smcorePids(); res.connBack = conns(pid);
  res.logHide = L.t07from(off).split(/\r?\n/).filter(l=>l.includes('SESSHIDE')||l.includes('session_kept=1'));
  res.logShow = L.t07from(off1).split(/\r?\n/).filter(l=>l.includes('SESSHIDE')||l.includes('session_kept=1'));
  L.wfile('09_t7_2000_hidden_alive.json', res);
  console.log(JSON.stringify({pid, aliveHidden:res.aliveHidden, connVisible:res.connVisible, connHidden:res.connHidden, probeHidden:res.stateHidden.probe.rect, probeBack:res.stateBack.probe.rect, pidsBack:res.pidsBack}, null, 2));
})().catch(e=>{ console.error('ERR', e && e.stack || e); process.exit(1); });
