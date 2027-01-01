'use strict';
/* 0.12 卡3：在 dpr=1.5 下实测工具条高度候选（44=画面676 / 46=画面674 / 45=画面675 / 44.5=画面675.5） */
const fs = require('fs'), path = require('path');
const { openPage, sleep } = require('./c3.js');
const OUT = path.resolve(__dirname, '..');
const CORE = 'D:/dev/SunMoonLink/core/build/stream-ui.tab1.log';
function tailLines(){
  const t = fs.readFileSync(CORE,'utf8').split(/\r?\n/);
  const fm = t.filter(x=>x.includes('画幅映射')).slice(-1)[0] || '';
  const rc = t.filter(x=>x.includes('rectcheck')).slice(-1)[0] || '';
  const ip = t.filter(x=>x.includes('ipc rect')).slice(-1)[0] || '';
  return { ip, fm, rc };
}
(async()=>{
  const pg = await openPage('main');
  await pg.evaluate(`(()=>{S.opts.scale=150;appliedScale=0;applyScale(true);return 'ok'})()`);
  await sleep(2000);
  // 先把工具条置回 45px（缓冲 1800x1012），确保下面每个候选都会触发一次新的「画幅映射」日志
  await pg.evaluate(`(()=>{ const rt=document.querySelector('#remote .rtop'); rt.style.height='45px'; markSlotGeomDirty(); syncChrome(); return 'reset45'; })()`);
  await sleep(1800);
  const lines = [];
  for(const h of ['44px','46px','45px','44.5px','']){
    const expr = h === ''
      ? `(()=>{ const rt=document.querySelector('#remote .rtop'); rt.style.height=''; markSlotGeomDirty(); syncChrome(); return getComputedStyle(rt).height; })()`
      : `(()=>{ const rt=document.querySelector('#remote .rtop'); rt.style.height='${h}'; document.querySelector('.tabs').style.height=''; markSlotGeomDirty(); syncChrome(); return getComputedStyle(rt).height; })()`;
    const got = await pg.evaluate(expr);
    await sleep(2700);
    const probe = JSON.parse(await pg.evaluate(`JSON.stringify((()=>{const el=document.querySelector('#videoSlots .vslot');const rt=document.querySelector('#remote .rtop');const rb=rt.getBoundingClientRect();return {dpr:devicePixelRatio,rtopCss:getComputedStyle(rt).height,rtopBottom:rb.bottom,topInset:chromeTopInset(),rect:rectOfEl(el)};})())`));
    const tl = (()=>{ try{ return tailLines(); }catch(e){ return {err:String(e)}; } })();
    lines.push(`===== 工具条高度 ${h||'(清除内联样式=媒体查询 44.5px)'} | 实际 ${got} =====`);
    lines.push(JSON.stringify(probe));
    lines.push('ipc: '+tl.ip);
    lines.push('画幅: '+tl.fm);
    lines.push('rectcheck: '+tl.rc);
    console.log(lines.slice(-5).join('\n'));
  }
  fs.writeFileSync(path.join(OUT,'logs','candidate_heights_at_dpr150.txt'), lines.join('\n')+'\n');
  pg.cli.close();
})().catch(e=>{ console.error(String(e&&e.stack||e)); process.exit(1); });
