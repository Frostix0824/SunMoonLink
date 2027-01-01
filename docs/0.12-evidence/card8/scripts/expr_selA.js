(async()=>{
  const el = document.querySelector('#devpane .dev[data-id="dev_1798704562356_1"]');
  if(!el) return 'no dev row';
  el.click();
  await new Promise(r=>setTimeout(r,1500));
  const d = DEVICES['dev_1798704562356_1'] || {};
  const pe = (d.peers||d.peerDisplays||null);
  return JSON.stringify({cur:S.cur,view:S.view,devKeys:Object.keys(d), mainText: document.getElementById('main').innerText.replace(/\s+/g,' ').slice(0,900)}, null, 2);
})()
