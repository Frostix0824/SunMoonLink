(async()=>{ await setDispMode('无边框全屏'); await new Promise(r=>setTimeout(r,1800)); return JSON.stringify({disp:S.rd.dispMode, full:S.full, label:dispLabel()}); })()
