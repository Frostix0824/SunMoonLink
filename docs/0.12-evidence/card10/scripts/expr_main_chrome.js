(()=>{ try{ return JSON.stringify({hasState: typeof window.__chromeState}); }catch(e){ return String(e); } })()
