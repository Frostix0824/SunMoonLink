(()=>{
  const out={};
  for(const s of document.querySelectorAll('#main select[data-opt]')){
    const k=s.dataset.opt;
    out[k]={count:s.options.length, value:s.value, options:[...s.options].map(o=>({v:o.value,t:o.textContent.replace(/\s+/g,' ').trim(),sel:o.selected,dis:o.disabled}))};
  }
  out.text=document.getElementById('main').innerText.replace(/\s+/g,' ').slice(0,1800);
  out.devText=document.querySelector('#main .fcard, #main .fields')?document.getElementById('main').innerText.replace(/\s+/g,' ').slice(-900):'';
  return JSON.stringify(out);
})()
