(()=>{
  const tabs=[...document.querySelectorAll('.tab')];
  return JSON.stringify(tabs.map(t=>({cls:t.className,html:t.innerHTML.slice(0,500)})));
})()
