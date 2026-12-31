(async()=>{
  const sl=ms=>new Promise(r=>setTimeout(r,ms));
  const btn=document.querySelector('.rf[data-m=quality]');
  const res={opens:0,closes:0};
  for(let i=0;i<20;i++){ btn.click(); await sl(300); if(S.menu) res.opens++; closeMenuOverlay(); await sl(300); if(!S.menu) res.closes++; }
  return JSON.stringify(res);
})()
