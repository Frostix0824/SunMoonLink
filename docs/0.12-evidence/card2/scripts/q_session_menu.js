(async()=>{
  const btn=document.querySelector('.rf[data-m="quality"]') || [...document.querySelectorAll('[data-m]')].find(x=>x.dataset.m==='quality');
  if(btn) btn.click(); else { S.menu='quality'; renderMenu(); }
  await new Promise(r=>setTimeout(r,900));
  const res=document.querySelector('#rmenu select[data-qpref="res"]');
  const fps=document.querySelector('#rmenu select[data-qpref="fps"]');
  const opt=(s)=>s?[...s.options].map(o=>({v:o.value,t:o.textContent,sel:o.selected,dis:o.disabled,title:o.title})):null;
  const tab=curTab();
  return JSON.stringify({menu:S.menu, tab:tab?{id:tab.id,dev:tab.dev,screen:tab.screen,mode:tab.mode}:null, resCount:res?res.options.length:0, res:opt(res), fps:opt(fps), menuText:document.getElementById('rmenu')?.innerText.replace(/\s+/g,' ').slice(0,300)},null,1);
})()
