(async()=>{ const b=document.querySelector('#main [data-act="stream"]'); if(!b) return 'no btn';
  const t=document.getElementById('toast');
  b.click();
  await new Promise(r=>setTimeout(r,1500));
  const tab=curTab(); const s=tab&&VIDEO.sessions?sessions=VIDEO.sessions.get(tab.id):null;
  return JSON.stringify({after:'1500ms', remote:S.remote, active:S.active, tabs:(S.tabs||[]).map(x=>x.id), view:S.view, sessions:VIDEO.sessions.size, mounting:[...(VIDEO.mounting||[])], toast:t?t.textContent:''}); })()
