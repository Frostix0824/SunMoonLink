(()=>{
  const r={};
  const fps=document.querySelector('#rFps');
  r.fps=!!fps; if(fps){ fps.click(); r.clicked=true; }
  return JSON.stringify(r);
})()
