(async()=>{
  const sl = ms => new Promise(r=>setTimeout(r,ms));
  const dev = Array.from(document.querySelectorAll('[data-act=device]')).find(e=>e.dataset.id==='dev_1798704562356_1');
  if(!dev) return 'no device A el';
  dev.click();
  await sl(1200);
  render();
  await sl(2500);
  await startStreamFlow(false);
  await sl(1500);
  if(!S.tabs.length){ await startStreamFlow(false); await sl(1500); }
  return JSON.stringify({tabs:S.tabs.map(t=>({id:t.id,onlyView:t.onlyView,mode:t.mode})), active:S.active, view:S.view, remote:!!S.remote});
})()
