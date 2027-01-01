(async()=>{
  const el = document.querySelector('#devpane .dev[data-id="dev_1798704437590_1"]');
  if(!el) return 'no dev row';
  el.click();
  await new Promise(r=>setTimeout(r,2000));
  const d = DEVICES['dev_1798704437590_1'] || {};
  return JSON.stringify({cur:S.cur,view:S.view,screens:S.screens,screen:S.screen,mainText: document.getElementById('main').innerText.replace(/\s+/g,' ').slice(0,700)});
})()
