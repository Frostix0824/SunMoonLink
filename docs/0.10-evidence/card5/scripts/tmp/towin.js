(async()=>{ await setDispMode("窗口"); await new Promise(r=>setTimeout(r,2000)); return JSON.stringify({disp:S.rd.dispMode, full:S.full}); })()
