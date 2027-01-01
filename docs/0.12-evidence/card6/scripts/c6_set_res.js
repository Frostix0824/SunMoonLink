(()=>{
  const s=document.querySelector('select[data-qpref="res"]');
  if(!s) return 'no res select';
  s.value='1920x1080';
  s.dispatchEvent(new Event('change',{bubbles:true}));
  return 'set '+s.value+' -> now '+s.value;
})()
