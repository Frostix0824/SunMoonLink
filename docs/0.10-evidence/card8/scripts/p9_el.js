'use strict';
const L = require('./lib.js');
(async () => {
  const s = await L.ev('main', `(()=>{const e=document.elementFromPoint(600,20); return {tag:e&&e.tagName,id:e&&e.id,cls:e&&e.className,act:e&&e.getAttribute&&e.getAttribute('data-act'),html:e&&e.outerHTML&&e.outerHTML.slice(0,260)};})()`);
  console.log(JSON.stringify(s));
  const p = await L.ev('main', `(()=>{const e=document.querySelector('[data-act="fullscreen"]'); if(!e) return null; const b=e.getBoundingClientRect(); return {x:Math.round(b.x),y:Math.round(b.y),w:Math.round(b.width),h:Math.round(b.height),txt:e.textContent,html:e.outerHTML.slice(0,200)};})()`);
  console.log('fb', JSON.stringify(p));
})().catch(e => { console.error('ERR', e && e.message || e); process.exit(1); });
