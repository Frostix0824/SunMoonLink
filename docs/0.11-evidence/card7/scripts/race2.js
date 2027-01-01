/**
 * 0.11-F 卡7 取证辅助：在主机空闲时，用两次真实按钮点击几乎同时发起「虚拟屏(extend)+物理屏(physical)」两路挂载，
 * 用来在现场建立「同一台被控端两路同时在线」的状态（主机对顺序的第二路 /launch 会回 400 An app is already
 * running on this host；第一路虚拟屏挂载在主机侧准备显示器的窗口里，第二路并发到达可被同时接受）。
 * 只做真点 DOM：显示方式卡 .mode、屏芯片 .scr-chip、开始串流 button.stream；不直接调 IPC、不改产品代码。
 * 用法：node race2.js <设备名> [两次点击间隔提示 ms，默认 40]
 * 输出：JSON（两路标签、点击时刻、状态）
 */
'use strict';
const { openPage, sleep } = require('./ev.js');

(async () => {
  const name = String(process.argv[2] || 'A');
  const gap = Number(process.argv[3] || 40);
  const pg = await openPage('main');
  const ev = (js) => pg.evaluate(js);
  const r = await ev(`(async()=>{
    const wait=ms=>new Promise(r=>setTimeout(r,ms));
    const d=Object.values(DEVICES).find(x=>x && !x.self && String(x.name)===${JSON.stringify(name)});
    if(!d) return JSON.stringify({ok:false,err:'no-device'});
    if(String(S.cur)!==String(d.id)){
      const devEl=document.querySelector('.dev[data-act="device"][data-id="'+d.id+'"]');
      if(devEl){ devEl.click(); await wait(1500); }
    }
    // 等 /displays 缓存就绪
    for(let i=0;i<30;i++){ const pe=peerDisplaysOf(curDev()); if(pe && pe.checked && pe.ok) break; await wait(200); }
    const pe0=peerDisplaysOf(curDev());
    if(!pe0 || !pe0.ok) return JSON.stringify({ok:false,err:'displays-not-ready'});
    // 先切到扩展档（虚拟屏），再真点开始串流 → 第一路
    let m0=document.querySelector('.mode[data-act="mode"][data-k="extend"]');
    if(!m0) return JSON.stringify({ok:false,err:'no-extend-card'});
    m0.click(); await wait(120);
    const btn=()=>document.querySelector('button.stream[data-act="stream"]');
    if(!btn()) return JSON.stringify({ok:false,err:'no-stream-btn'});
    const t0=performance.now();
    btn().click();
    await wait(Math.max(10, ${gap}));
    // 立刻切物理档、确认选中第一块物理屏、再真点开始串流 → 第二路
    const m1=document.querySelector('.mode[data-act="mode"][data-k="physical"]');
    if(!m1) return JSON.stringify({ok:false,err:'no-physical-card', tabs:S.tabs.length});
    m1.click(); await wait(15);
    const ids=((pe0.displays)||[]).map(x=>x.deviceId);
    const chip=[...document.querySelectorAll('.scr-chip[data-act="screen"]')].find(e=>e.dataset.i===ids[0]);
    if(chip && !chip.classList.contains('on')){ chip.click(); await wait(15); }
    const t1=performance.now();
    if(!btn()) return JSON.stringify({ok:false,err:'no-stream-btn-2', tabs:S.tabs.map(t=>({id:t.id,mode:t.mode,screen:t.screen}))});
    btn().click();
    await wait(200);
    return JSON.stringify({ok:true, gapMs:Math.round(t1-t0), tabs:S.tabs.map(t=>({id:t.id,mode:t.mode,screen:t.screen})), mode:S.mode, screens:S.screens, remote:S.remote, view:S.view});
  })()`);
  console.log(r);
  try { pg.cli.close(); } catch (_) {}
})().catch((e) => { console.error(String((e && e.stack) || e)); process.exit(1); });
