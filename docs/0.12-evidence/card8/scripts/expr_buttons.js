(()=>{
  const out=[];
  for(const b of document.querySelectorAll('[data-act],[data-m],[id]')){
    const t=(b.innerText||'').replace(/\s+/g,' ').trim();
    if(!t) continue;
    if(t.length>40) continue;
    out.push({tag:b.tagName,id:b.id||null,act:b.dataset?b.dataset.act:null,m:b.dataset?b.dataset.m:null,t});
  }
  return JSON.stringify(out.slice(0,120));
})()
