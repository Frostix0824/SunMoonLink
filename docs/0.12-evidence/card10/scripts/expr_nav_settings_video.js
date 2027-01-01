(async()=>{ const rail=document.querySelector('button[data-act="nav"][data-view="settings"]'); if(!rail) return 'no rail'; rail.click(); await new Promise(r=>setTimeout(r,600));
  const k=document.querySelector('[data-k="video"]'); if(!k) return JSON.stringify({view:S.view, noK:true, keys:Array.from(document.querySelectorAll('[data-k]')).map(e=>e.dataset.k)});
  k.click(); await new Promise(r=>setTimeout(r,1200)); return JSON.stringify({view:S.view, set:S.set}); })()
