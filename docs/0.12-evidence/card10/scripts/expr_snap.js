(()=>{
  window.__mark = window.__mark || {};
  const tabsDom = [...document.querySelectorAll('#tabs .tab[data-act="tab"]')].map(e=>({id:+e.dataset.id, txt:e.querySelector('.nm')?e.querySelector('.nm').textContent:null, on:e.classList.contains('on')}));
  const tabs = (S.tabs||[]).map(t=>({id:t.id, dev:t.dev, screen:t.screen, mode:t.mode}));
  const sess = {};
  for(const [id, ss] of VIDEO.sessions.entries()){
    if(!window.__mark['s'+id]) window.__mark['s'+id] = ss;
    sess[id] = { sameObj: ss === window.__mark['s'+id], key: ss.key, mounted: !!ss.mounted, hidden: !!ss.hidden, hiddenWhy: ss.hiddenWhy||'', ready: !!(ss.status&&ss.status.ready), w: ss.status&&ss.status.width, h: ss.status&&ss.status.height, fps: ss.status&&ss.status.fps };
  }
  return JSON.stringify({ now:new Date().toISOString(), tabs, tabsDom, active:S.active, remote:S.remote, view:S.view, cur:S.cur,
    sessionKeys:[...VIDEO.sessions.keys()], sess, mounting:[...VIDEO.mounting], dead:[...VIDEO.dead], reconnecting: VIDEO.reconnecting.size,
    winClass: document.querySelector('.win')?document.querySelector('.win').className : null,
    rstat: document.querySelector('.rstat')?document.querySelector('.rstat').innerText.replace(/\s+/g,' ').trim():null });
})()
