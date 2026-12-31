'use strict';
const L = require('./lib3.js');
(async () => {
  const off0 = L.t07size();
  const click = (id) => L.ev('main', `(()=>{const el=document.querySelector('.tab[data-id="${id}"]'); if(!el) return 'no tab'; el.click(); return 'ok';})()`);
  console.log('click tab1:', await click('1'));
  await L.sleep(2000);
  console.log('STATE1', await L.ev('main', require('fs').readFileSync(__dirname + '/tmp/state.js', 'utf8')));
  const off1 = L.t07size();
  console.log('click tab2:', await click('2'));
  await L.sleep(2000);
  console.log('STATE2', await L.ev('main', require('fs').readFileSync(__dirname + '/tmp/state.js', 'utf8')));
  const log = L.t07from(off0);
  require('fs').writeFileSync(__dirname + '/../logs/04_hide_show_switch.log', log);
  console.log('LOG\n' + log.split('\n').filter(l => /SESSHIDE|QUALITY|exit|reconnect|mount\(/i.test(l)).join('\n'));
})().catch(e => { console.error('ERR', e && e.stack || e); process.exit(1); });


