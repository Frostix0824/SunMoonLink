'use strict';
const L = require('./lib.js');
(async () => {
  const s = await L.ev('main', `({title:document.title,href:location.href,inner:[innerWidth,innerHeight],full:S.full,disp:S.rd.dispMode,menu:S.menu,mwk:(typeof menuWinKind!=='undefined'?menuWinKind:null),prompt:currentPrompt(),rd:!!S.rd})`);
  console.log(JSON.stringify(s));
})().catch(e => { console.error('ERR', e && e.message || e); process.exit(1); });
