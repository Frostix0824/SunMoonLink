(async()=>{ const tab=curTab(); const id=tab?tab.id:null; const fn=(typeof videoUnmount==='function')?'videoUnmount':(window.videoUnmount?'window.videoUnmount':'none');
  if(fn==='none') return JSON.stringify({err:'no videoUnmount', hoist:Object.keys(window).filter(k=>/unmount/i.test(k))});
  try{ videoUnmount(id); }catch(e){ return JSON.stringify({err:String(e)}); }
  await new Promise(r=>setTimeout(r,1800));
  const t2=curTab(); const sess=t2&&VIDEO.sessions?VIDEO.sessions.get(t2.id):null;
  const vid=document.querySelector('#main video')||document.querySelector('#main .remote video');
  return JSON.stringify({after:'1800ms', unmounted:id, tabs:(S.tabs||[]).map(x=>x.id), remote:S.remote, active:S.active, sessions:VIDEO.sessions.size, mountState:(t2&&t2.mountState)||t2&&t2.state||null, tabKeys:t2?Object.keys(t2):[], sess:sess?Object.keys(sess):null, remoteView:!!document.querySelector('#main .remote'), videoRect: vid? (()=>{const r=vid.getBoundingClientRect();return {w:r.width,h:r.height}})() : null, mainText:(document.querySelector('#main')?document.querySelector('#main').innerText:'').replace(/\s+/g,' ').slice(0,300)}); })()
