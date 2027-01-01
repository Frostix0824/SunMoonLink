/* 卡9：读渲染层几何/缩放/三段界面高度/原生叠加层 rect + 会话状态（只读） */
(()=>{
  const R=(s)=>{const e=document.querySelector(s);if(!e)return null;const b=e.getBoundingClientRect();return {x:+b.x.toFixed(3),y:+b.y.toFixed(3),w:+b.width.toFixed(3),h:+b.height.toFixed(3),bottom:+b.bottom.toFixed(3)};};
  const cs=(s)=>{const e=document.querySelector(s);if(!e)return null;const c=getComputedStyle(e);return {h:c.height,w:c.width,display:c.display};};
  const el=document.querySelector('#videoSlots .vslot');
  const rt=document.querySelector('#remote .rtop');
  const rtb=rt?rt.getBoundingClientRect():null;
  const t=curTab(); const s=t?sessOf(t.id):null; const st=(s&&s.status)||{};
  const f=st.frames||null;
  const de=document.documentElement;
  let rect=null; try{ rect = el ? rectOfEl(el) : null; }catch(e){ rect = 'ERR '+String(e); }
  let inset=null; try{ inset = chromeTopInset(); }catch(e){ inset = 'ERR '+String(e); }
  return JSON.stringify({
    at:Date.now(), tier:(S.opts&&S.opts.scale)||null,
    innerW:innerWidth, innerH:innerHeight, outerW:outerWidth, outerH:outerHeight, dpr:devicePixelRatio,
    physical:{ w:Math.round(innerWidth*devicePixelRatio), h:Math.round(innerHeight*devicePixelRatio) },
    screen:{ w:screen.width, h:screen.height, availW:screen.availWidth, availH:screen.availHeight, availTop:screen.availTop, availLeft:screen.availLeft },
    tbar:R('.tbar'), tabs:R('.tabs'), rtop:rtb?{y:+rtb.y.toFixed(3),h:+rtb.height.toFixed(3),bottom:+rtb.bottom.toFixed(3)}:null,
    rtopCss:rt?getComputedStyle(rt).height:null, tbarCss:cs('.tbar'), tabsCss:cs('.tabs'),
    topInset:inset, vslot:R('#videoSlots .vslot'), rect:rect,
    docW:{scrollW:de.scrollWidth, clientW:de.clientWidth, scrollH:de.scrollHeight, clientH:de.clientHeight},
    winClass:document.querySelector('.win')?document.querySelector('.win').className:null,
    view:typeof S!=='undefined'?S.view:null, remote:typeof S!=='undefined'?S.remote:null,
    tab:t?{id:t.id,dev:t.dev,screen:t.screen,mode:t.mode}:null,
    session:{ ready:!!st.ready, w:(st.width!==undefined?st.width:null), h:(st.height!==undefined?st.height:null), fps:(st.fps!==undefined?st.fps:null), actualFps:(st.actualFps!==undefined?st.actualFps:null), frames:f?{res:f.res||null, fps:(f.fps!==undefined?f.fps:null), shown:(f.shown!==undefined?f.shown:null)}:null, mounted:!!(s&&s.mounted), pid:(s&&s.pid)||null }
  });
})()
