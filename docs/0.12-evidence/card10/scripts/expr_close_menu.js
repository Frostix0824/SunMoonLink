(async()=>{ const b=document.querySelector('[data-act="rmenu"][data-m="quality"]'); if(b) b.click(); await new Promise(r=>setTimeout(r,600)); return JSON.stringify({menu:S.menu}); })()
