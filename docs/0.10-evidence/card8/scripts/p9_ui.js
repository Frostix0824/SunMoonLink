'use strict';
const L = require('./lib.js');
(async () => {
  const s = await L.ev('main', `({inner:[innerWidth,innerHeight],full:S.full,disp:S.rd.dispMode,prompt:currentPrompt(),text:(document.body.innerText||'').replace(/\\n+/g,' | ').slice(0,500),els:[...document.querySelectorAll('[data-dev],[data-act],[data-tab],button')].slice(0,30).map(e=>({tag:e.tagName,id:e.id,cls:e.className,act:e.getAttribute('data-act'),dev:e.getAttribute('data-dev'),t:(e.textContent||'').trim().slice(0,20)}))})`);
  console.log(JSON.stringify(s, null, 1));
})().catch(e => { console.error('ERR', e && e.message || e); process.exit(1); });
