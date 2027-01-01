(async()=>{
  let b=document.querySelector('[data-act="rmenu"][data-m="quality"]') || document.querySelector('.rf[data-m="quality"]');
  if(!b) return 'no quality btn';
  if(S.menu!=='quality'){ b.click(); }
  await new Promise(r=>setTimeout(r,1800));
  return JSON.stringify({menu:S.menu});
})()
