'use strict';
/* 0.12 卡3：四档缩放 设置页/设备页 取证（只读 UI，不改产品代码） */
const fs = require('fs'), path = require('path');
const { openPage, sleep } = require('./c3.js');
const OUT = path.resolve(__dirname, '..');
const TIERS = [100, 125, 150, 175];
const DEV_A = 'dev_1798704562356_1';
(async()=>{
  const pg = await openPage('main');
  const results = [];
  for(const t of TIERS){
    await pg.evaluate(`(()=>{ S.opts.scale=${t}; appliedScale=0; applyScale(true); return 'set ${t}'; })()`);
    await sleep(1500);
    // 设备页
    await pg.evaluate(`(()=>{ S.view='host'; S.cur='${DEV_A}'; render(); return 'dev'; })()`);
    await sleep(800);
    const dev = await pg.evaluate(`JSON.stringify((()=>{
      const R=(s)=>{const e=document.querySelector(s);if(!e)return null;const b=e.getBoundingClientRect();return {x:+b.x.toFixed(2),y:+b.y.toFixed(2),w:+b.width.toFixed(2),h:+b.height.toFixed(2)};};
      const cs=(s)=>{const e=document.querySelector(s);if(!e)return null;const c=getComputedStyle(e);return {h:c.height};};
      const main=document.getElementById('main');
      const de=document.documentElement;
      const rtopEl=document.getElementById('remote');
      return { tier:${t}, view:S.view, innerW:innerWidth, innerH:innerHeight, dpr:devicePixelRatio,
        tbar:R('.tbar'), tabs:R('.tabs'), rtopCss:cs('.rtop'), main:R('#main'),
        docScrollW:de.scrollWidth, docClientW:de.clientWidth, bodyScrollW:document.body.scrollWidth,
        mainScrollW:main?main.scrollWidth:null, mainClientW:main?main.clientWidth:null,
        remoteShown: !!rtopEl && getComputedStyle(rtopEl).display!=='none' };
    })())`);
    const shotDev = path.join(OUT,'screens',`tier${t}_device.png`);
    const sd = await pg.cli.call('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});
    fs.writeFileSync(shotDev, Buffer.from(sd.data,'base64'));
    // 设置页
    await pg.evaluate(`(()=>{ S.view='settings'; if(S.ui) S.ui.set='general'; render(); return 'set'; })()`);
    await sleep(700);
    const set = await pg.evaluate(`JSON.stringify((()=>{
      const R=(s)=>{const e=document.querySelector(s);if(!e)return null;const b=e.getBoundingClientRect();return {x:+b.x.toFixed(2),y:+b.y.toFixed(2),w:+b.width.toFixed(2),h:+b.height.toFixed(2)};};
      const cs=(s)=>{const e=document.querySelector(s);if(!e)return null;const c=getComputedStyle(e);return {h:c.height};};
      const sp=document.querySelector('.set-page');
      const de=document.documentElement;
      return { tier:${t}, view:S.view, uiSet:S.ui&&S.ui.set, innerW:innerWidth, innerH:innerHeight, dpr:devicePixelRatio,
        tbar:R('.tbar'), tabs:R('.tabs'), rtopCss:cs('.rtop'), main:R('#main'),
        docScrollW:de.scrollWidth, docClientW:de.clientWidth, bodyScrollW:document.body.scrollWidth,
        setScrollW:sp?sp.scrollWidth:null, setClientW:sp?sp.clientWidth:null };
    })())`);
    const shotSet = path.join(OUT,'screens',`tier${t}_settings.png`);
    const ss = await pg.cli.call('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});
    fs.writeFileSync(shotSet, Buffer.from(ss.data,'base64'));
    results.push({tier:t, device:JSON.parse(dev), settings:JSON.parse(set), shots:[shotDev,shotSet]});
    console.log('tier '+t+' done dpr='+JSON.parse(dev).dpr);
  }
  fs.writeFileSync(path.join(OUT,'logs','tier_device_settings_readings.json'), JSON.stringify(results,null,1));
  pg.cli.close();
})().catch(e=>{ console.error(String(e&&e.stack||e)); process.exit(1); });
