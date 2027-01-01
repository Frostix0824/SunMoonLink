(async()=>{
  const s=document.querySelector('select[data-qpref="res"]');
  if(!s) return JSON.stringify({err:'no res select'});
  const before=s.value;
  s.value='1920x1080';
  const ok=s.value==='1920x1080';
  const t0=Date.now();
  s.dispatchEvent(new Event('change',{bubbles:true}));
  return JSON.stringify({type:'res',before,after:s.value,ok,count:s.options.length,t0});
})()
