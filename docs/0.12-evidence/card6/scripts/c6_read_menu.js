(()=>{
  const out={};
  for(const s of document.querySelectorAll('select[data-qpref]')){
    const k=s.dataset.qpref;
    out[k]={count:s.options.length, value:s.value, options:[...s.options].map(o=>({v:o.value,t:o.textContent.replace(/\s+/g,' ').trim(),sel:o.selected,dis:o.disabled}))};
  }
  out.text=document.body.innerText.replace(/\s+/g,' ').slice(0,2000);
  return JSON.stringify(out);
})()
