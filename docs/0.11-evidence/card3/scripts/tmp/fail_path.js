'use strict';
const L = require('../lib3.js');
(async()=>{
  const off = L.t07size();
  const r1 = await L.ev('main', `(async()=>{try{return JSON.stringify(await window.sunmoon.renderer.sessionBitrate({key:'failtest',action:'hide',prevBps:10000,bps:10000,auto:true,devId:'',clientName:'A'}));}catch(e){return JSON.stringify({err:String(e&&e.message||e)});}})()`);
  const r2 = await L.ev('main', `(async()=>{try{return JSON.stringify(await window.sunmoon.renderer.sessionBitrate({key:'failtest',action:'show',prevBps:10000,bps:10000,auto:true,devId:'',clientName:'A'}));}catch(e){return JSON.stringify({err:String(e&&e.message||e)});}})()`);
  await L.sleep(500);
  const st = await L.state(); const pids = L.smcorePids();
  const res = { hideReturn: JSON.parse(r1), showReturn: JSON.parse(r2), pids, sessions: st.sessions, log: L.t07from(off) };
  L.wfile('14_bitrate_fail_path.json', res);
  console.log(r1); console.log(r2); console.log('pids', JSON.stringify(pids)); console.log(res.log);
})().catch(e=>{ console.error('ERR', e && e.stack || e); process.exit(1); });
