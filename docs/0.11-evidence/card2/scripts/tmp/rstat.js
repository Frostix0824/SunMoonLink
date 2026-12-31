(()=>{
  const el=document.querySelector('#remote .rstat')||document.querySelector('#remote');
  const r={has:!!el, cls:el?el.className:null};
  const rect=el.getBoundingClientRect();
  r.rect={x:rect.x,y:rect.y,w:rect.width,h:rect.height};
  el.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:rect.x+rect.width/2,clientY:rect.y+rect.height/2,button:2}));
  r.sent=true;
  return JSON.stringify(r);
})()
