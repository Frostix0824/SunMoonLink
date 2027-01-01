(()=>{ const out={view:S.view, cur:S.cur, remote:S.remote, tabs:(S.tabs||[]).length, sels:[]};
  document.querySelectorAll('select').forEach(s=>{ const vis = !!(s.offsetParent); const key=s.dataset.qpref?('qpref:'+s.dataset.qpref):(s.dataset.opt?('opt:'+s.dataset.opt):('other:'+(s.id||s.className)));
    out.sels.push({key, vis, dev:s.dataset.dev||'', count:s.options.length, value:s.value, opts:Array.from(s.options).map(o=>({v:o.value,t:o.textContent,title:o.title||'',dis:o.disabled,sel:o.selected}))}); });
  out.mainText=(document.getElementById('main')?document.getElementById('main').innerText.replace(/\s+/g,' ').slice(0,1200):'');
  return JSON.stringify(out); })()
