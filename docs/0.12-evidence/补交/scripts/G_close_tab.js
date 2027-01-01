(()=>{
  const b=document.querySelector('button.x[data-act="closetab"]');
  if(!b) return JSON.stringify({closed:false});
  b.click();
  return JSON.stringify({closed:true,id:b.dataset.id});
})()
