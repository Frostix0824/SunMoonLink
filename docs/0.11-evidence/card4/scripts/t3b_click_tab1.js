'use strict';
const L = require('./lib3.js');
const fs = require('fs');
(async () => {
  const off = L.t07size();
  const r = await L.ev('main', `(()=>{const el=document.querySelector('.tab[data-id="1"]'); el.click(); return 'clicked';})()`);
  console.log(r);
  await L.sleep(2200);
  console.log(await L.ev('main', fs.readFileSync(__dirname + '/tmp/state.js', 'utf8')));
  const log = L.t07from(off);
  fs.writeFileSync(L.LOG + '/03b_click_tab1_resume.log', log);
  console.log(log.split('\n').filter(l => /SESSHIDE|QUALITY|mount\(|exited/i.test(l)).join('\n'));
})().catch(e => { console.error('ERR', e && e.stack || e); process.exit(1); });
