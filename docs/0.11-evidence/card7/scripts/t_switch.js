// 0.11-E 卡6 验收2/8/11 用：真实点击标签来回切 N 次，每次记录 active / owner / sessions / muted（只读状态，不改产品代码）。
// 用法： node t_switch.js [N] [startId] [intervalMs]
'use strict';
const { openPage, sleep } = require('./ev.js');
(async () => {
  const N = Number(process.argv[2] || 10);
  const startId = String(process.argv[3] || '2');
  const interval = Number(process.argv[4] || 650);
  const pg = await openPage('main');
  const out = [];
  for (let i = 0; i < N; i++) {
    const want = String((Number(startId) + i) % 2 === 0 ? 2 : 1);
    // 上一轮 startId 是第一个要点到的标签
    const id = (i === 0) ? startId : (out[out.length - 1].clicked === '1' ? '2' : '1');
    const js = `(async()=>{
      const tabs=[...document.querySelectorAll('.tab[data-act="tab"]')];
      const el=tabs.find(e=>String(e.dataset.id)==='${id}');
      if(!el) return JSON.stringify({clicked:'${id}',error:'no-tab',tabs:tabs.map(e=>e.dataset.id)});
      el.click();
      await new Promise(r=>setTimeout(r,${interval}));
      const st=(await window.sunmoon.audio.deviceStates())[0]||null;
      const sess=[...VIDEO.sessions.values()].map(x=>({k:x.key,hidden:!!x.hidden}));
      return JSON.stringify({clicked:'${id}', active:String(S.active), owner:st&&st.ownerKey, sessions:st&&st.sessions, muted:st&&st.muted, spk:st&&st.spk, sessionKeys:st&&st.sessionKeys, sess});
    })()`;
    const r = JSON.parse(await pg.evaluate(js));
    out.push(r);
    console.log(JSON.stringify(r));
  }
  pg.cli.close();
})().catch(e => { console.error(String(e && e.stack || e)); process.exit(1); });
