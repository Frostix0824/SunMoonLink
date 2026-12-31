'use strict';
const L = require('../lib3.js');
const { execFileSync } = require('node:child_process');
const N1 = 'SML_card3_tmp_block_A_out', N2 = 'SML_card3_tmp_block_A_in';
function fw(ps) { return execFileSync('pwsh', ['-NoProfile', '-Command', ps], { encoding: 'utf8', stdio:['ignore','pipe','pipe'] }).trim(); }
async function prompt() {
  return await L.ev('main', `(()=>{try{const p=currentPrompt();return JSON.stringify(p||null);}catch(e){return JSON.stringify({err:String(e&&e.message||e)});}})()`);
}
(async()=>{
  const res = { steps: [], fw: [] };
  const off = L.t07size();
  const appBefore = L.appLogLines().length;
  const snap = async(tag, shot) => {
    const st = await L.state(); const pids = L.smcorePids(); const pr = await prompt();
    const o = { tag, t: new Date().toISOString(), state: st, pids, prompt: pr };
    if(shot){ L.ps('bring_app.ps1'); await L.sleep(300); o.shot = L.shot(shot); }
    res.steps.push(o); console.log(tag, 'pids='+JSON.stringify(pids), 'hidden='+JSON.stringify(st.sessions.map(s=>s.hidden)), 'ready='+JSON.stringify(st.sessions.map(s=>s.status&&s.status.ready)), 'prompt='+pr);
    return o;
  };
  try {
    await snap('visible_before');
    await L.ev('main', `(()=>{const el=[...document.querySelectorAll('[data-act=nav]')].find(e=>(e.textContent||'').trim()==='设置'); el.click(); return 'ok';})()`);
    await L.sleep(1200);
    await snap('hidden_before_block', '07_t6_hidden_before_block.png');
    const offBlock = L.t07size();
    res.fw.push(fw(`New-NetFirewallRule -DisplayName '${N1}' -Direction Outbound -RemoteAddress 192.168.31.178 -Action Block -Profile Any | Out-String`));
    res.fw.push(fw(`New-NetFirewallRule -DisplayName '${N2}' -Direction Inbound -RemoteAddress 192.168.31.178 -Action Block -Profile Any | Out-String`));
    console.log('BLOCKED');
    // 断网期间采样 20s
    for(let i=1;i<=10;i++){
      await L.sleep(2000);
      await snap('blocked_'+i+'s');
    }
    res.logBlocked = L.t07from(offBlock);
    res.fw.push(fw(`Remove-NetFirewallRule -DisplayName '${N1}' -ErrorAction SilentlyContinue; Remove-NetFirewallRule -DisplayName '${N2}' -ErrorAction SilentlyContinue; 'removed'`));
    console.log('RESTORED NETWORK');
    for(let i=1;i<=6;i++){
      await L.sleep(2000);
      await snap('restored_'+i+'s');
    }
    // 切回串流页
    const offBack = L.t07size();
    await L.ev('main', `(()=>{const el=document.querySelector('[data-act=tab][data-id="'+S.active+'"]') || document.querySelector('[data-act=tab]'); if(!el) return 'no tab'; el.click(); return 'ok';})()`);
    await L.sleep(1500);
    await snap('back_stream', '08_t6_back_stream.png');
    await L.sleep(2500);
    await snap('back_stream_after4s');
    res.logBack = L.t07from(offBack);
    res.logAll = L.t07from(off);
    res.appLines = L.appLogLines().slice(appBefore).filter(l=>/SESSHIDE|QUALITY|reconnect|user-stop|mount|stop\(/i.test(l));
  } catch(e) {
    res.err = String(e && e.stack || e);
    try { res.fw.push(fw(`Remove-NetFirewallRule -DisplayName '${N1}' -ErrorAction SilentlyContinue; Remove-NetFirewallRule -DisplayName '${N2}' -ErrorAction SilentlyContinue; 'cleanup'`)); } catch(_){}
  }
  L.wfile('08_t6_disconnect_result.json', res);
  console.log('FW', JSON.stringify(res.fw));
  console.log('LOG_BLOCKED\n'+res.logBlocked);
  console.log('LOG_BACK\n'+res.logBack);
  if(res.err) console.error('ERR', res.err);
})().catch(e=>{ console.error('ERR', e && e.stack || e); process.exit(1); });
