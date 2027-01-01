/**
 * 0.11-F 卡7 取证辅助：通过 CDP 真点渲染层按钮 / 读状态（只读状态 + 模拟用户点击，不改产品代码）。
 * 用法：
 *   node ui.js open <设备名>           真点左侧设备卡片
 *   node ui.js mode <physical|extend|physlock|exclusive>  真点显示方式卡片
 *   node ui.js screens all|none        真点「全部显示器」开/关（取消每块屏）
 *   node ui.js screens <i,j>           真点勾选物理屏（按 peer /displays 下标 0 起）
 *   node ui.js stream                  真点「开始串流」按钮
 *   node ui.js closetab <tabId>        真点标签上的关闭按钮
 *   node ui.js tabclick <tabId>        真点标签（切换）
 *   node ui.js state                   输出状态快照 JSON
 *   node ui.js waitready <n> [sec]     等到 n 路会话 status.ready=true
 */
'use strict';
const { openPage, sleep } = require('./ev.js');

const SNAP = `(async()=>{
  const st = (window.sunmoon && window.sunmoon.audio && window.sunmoon.audio.deviceStates)
    ? await window.sunmoon.audio.deviceStates().catch(()=>[]) : [];
  const d = curDev();
  const pe = d ? peerDisplaysOf(d) : null;
  return JSON.stringify({
    cur:S.cur, view:S.view, remote:!!S.remote, active:S.active, mode:S.mode, screens:S.screens, screen:S.screen,
    peer: pe ? { ok:!!pe.ok, checked:!!pe.checked, err:pe.error||'',
      displays:(pe.displays||[]).map((x,i)=>({i, id:x.deviceId, name:x.displayName, f:x.friendlyName, primary:!!x.isPrimary})),
      vdd:pe.vdd||null } : null,
    tabs: S.tabs.map(t=>({id:t.id, dev:t.dev, devName:(DEVICES[t.dev]||{}).name||'', screen:t.screen||null, mode:t.mode||null, label:t.label||''})),
    sessions: [...VIDEO.sessions.values()].map(s=>({tabId:s.tabId, key:s.key, mounted:!!s.mounted, hidden:!!s.hidden, everReady:!!s.everReady,
      status: s.status ? { ready:s.status.ready, connected:s.status.connected, fps:s.status.fps, kbps:s.status.kbps, budgetKbps:s.status.budgetKbps } : null })),
    reconnecting: [...VIDEO.reconnecting.keys()], dead: [...VIDEO.dead], mounting: [...VIDEO.mounting],
    linkFail: [...VIDEO.linkFail.entries()],
    audio: st
  });
})()`;

(async () => {
  const cmd = process.argv[2] || 'state';
  const pg = await openPage('main');
  const ev = (js) => pg.evaluate(js);
  try {
    if (cmd === 'state') {
      console.log(await ev(SNAP));
    } else if (cmd === 'open') {
      const name = String(process.argv[3] || 'A');
      const r = await ev(`(async()=>{
        const d=Object.values(DEVICES).find(x=>x && !x.self && String(x.name)===${JSON.stringify(name)});
        if(!d) return JSON.stringify({ok:false,err:'no-device'});
        let el=document.querySelector('.dev[data-act="device"][data-id="'+d.id+'"]');
        if(!el){ await new Promise(r=>setTimeout(r,300)); el=document.querySelector('.dev[data-act="device"][data-id="'+d.id+'"]'); }
        if(!el) return JSON.stringify({ok:false,err:'no-dev-node',id:d.id});
        el.click();
        await new Promise(r=>setTimeout(r,1800));
        const d2=curDev(); const pe=peerDisplaysOf(d2);
        return JSON.stringify({ok:true, cur:S.cur, view:S.view, mode:S.mode, screens:S.screens, screen:S.screen,
          pe: pe ? {ok:!!pe.ok,checked:!!pe.checked,err:pe.error||'',n:(pe.displays||[]).length,vdd:pe.vdd||null}:null});
      })()`);
      console.log(r);
    } else if (cmd === 'mode') {
      const k = String(process.argv[3] || 'physical');
      const r = await ev(`(async()=>{
        const el=document.querySelector('.mode[data-act="mode"][data-k="${k}"]');
        if(!el) return JSON.stringify({ok:false,err:'no-mode-card', k:'${k}', modes:[...document.querySelectorAll('.mode')].map(e=>({k:e.dataset.k,act:e.dataset.act,dis:e.classList.contains('dis')}))});
        el.click();
        await new Promise(r=>setTimeout(r,700));
        return JSON.stringify({ok:true, mode:S.mode, screens:S.screens});
      })()`);
      console.log(r);
    } else if (cmd === 'screens') {
      const arg = String(process.argv[3] || 'all');
      const r = await ev(`(async()=>{
        const wait=ms=>new Promise(r=>setTimeout(r,ms));
        const d=curDev(); const pe=peerDisplaysOf(d);
        const ids=((pe&&pe.displays)||[]).map(x=>x.deviceId);
        if('${arg}'==='all'){
          const el=document.querySelector('.scr-chip[data-act="allscr"]');
          if(!el) return JSON.stringify({ok:false,err:'no-allscr'});
          if(!el.classList.contains('on')){ el.click(); await wait(500); }
        } else if('${arg}'==='none'){
          for(const id of ids){
            const chip=[...document.querySelectorAll('.scr-chip[data-act="screen"]')].find(e=>e.dataset.i===id);
            if(chip && chip.classList.contains('on')){ chip.click(); await wait(250); }
          }
        } else {
          const want='${arg}'.split(',').map(Number).filter(n=>!isNaN(n));
          for(let i=0;i<ids.length;i++){
            const chip=[...document.querySelectorAll('.scr-chip[data-act="screen"]')].find(e=>e.dataset.i===ids[i]);
            if(!chip) continue;
            const on=chip.classList.contains('on');
            const w=want.includes(i);
            if(on!==w){ chip.click(); await wait(250); }
          }
        }
        return JSON.stringify({ok:true, screens:S.screens, ids});
      })()`);
      console.log(r);
    } else if (cmd === 'stream') {
      // 渲染层 peerDisplaysOf 有 3s TTL 缓存，缓存过期的那一瞬是 pending（checked:false），startStreamFlow 会直接 toast 不建标签。
      // 所以这里等缓存 ok 再点，点完没建出新标签就重试（和用户看到「正在读取被控端显示器列表，请稍候」后再点一样）。
      const r = await ev(`(async()=>{
        const wait=ms=>new Promise(r=>setTimeout(r,ms));
        const btn=()=>document.querySelector('button.stream[data-act="stream"]');
        const before=S.tabs.length;
        for(let i=0;i<25;i++){
          const pe=peerDisplaysOf(curDev());
          if(pe && pe.checked && pe.ok){ const el=btn(); if(el){ el.click(); await wait(900); if(S.tabs.length>before || !!(curDev()&&curDev().self)) return JSON.stringify({ok:true, clicked:true, tabs:S.tabs.length, tries:i+1, at:Date.now()}); } }
          else await wait(400);
        }
        return JSON.stringify({ok:false, err:'stream-not-clicked', tabs:S.tabs.length, pe:peerDisplaysOf(curDev())});
      })()`);
      console.log(r);
    } else if (cmd === 'closetab') {
      const id = String(process.argv[3] || '');
      const r = await ev(`(async()=>{
        const el=document.querySelector('button.x[data-act="closetab"][data-id="${id}"]');
        if(!el) return JSON.stringify({ok:false,err:'no-close-btn', id:'${id}', tabs:S.tabs.map(t=>t.id)});
        el.click();
        await new Promise(r=>setTimeout(r,1200));
        return JSON.stringify({ok:true, tabs:S.tabs.map(t=>t.id), active:S.active,
          sess:[...VIDEO.sessions.values()].map(s=>({tabId:s.tabId,key:s.key,mounted:!!s.mounted}))});
      })()`);
      console.log(r);
    } else if (cmd === 'tabclick') {
      const id = String(process.argv[3] || '');
      const r = await ev(`(async()=>{
        const el=document.querySelector('.tab[data-act="tab"][data-id="${id}"]');
        if(!el) return JSON.stringify({ok:false,err:'no-tab',id:'${id}'});
        el.click();
        await new Promise(r=>setTimeout(r,600));
        return JSON.stringify({ok:true, active:S.active, remote:!!S.remote});
      })()`);
      console.log(r);
    } else if (cmd === 'waitready') {
      const n = Number(process.argv[3] || 1);
      const sec = Number(process.argv[4] || 40);
      const t0 = Date.now();
      let last = null;
      while (Date.now() - t0 < sec * 1000) {
        const s = JSON.parse(await ev(SNAP));
        last = s;
        const ready = s.sessions.filter((x) => x.status && x.status.ready === true).length;
        if (ready >= n) { console.log(JSON.stringify({ ok: true, waitedMs: Date.now() - t0, ready, snap: s })); pg.cli.close(); return; }
        await sleep(400);
      }
      console.log(JSON.stringify({ ok: false, waitedMs: Date.now() - t0, snap: last }));
      pg.cli.close();
      process.exit(2);
    } else {
      console.error('unknown cmd');
      process.exit(1);
    }
  } finally {
    try { pg.cli.close(); } catch (_) {}
  }
})().catch((e) => { console.error(String((e && e.stack) || e)); process.exit(1); });
