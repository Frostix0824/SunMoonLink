/** D1/B 核对：主机 /display-modes 去重宽高、最高刷新率、面积降序，与画质菜单 res 列表/悬停 title 比对。
 *  用法: node compare_modes.js <display_modes.txt> <menu_titles.json> <out.json> */
'use strict';
const fs=require('fs');
const raw=fs.readFileSync(process.argv[2],'utf8');
const j=JSON.parse(raw.slice(raw.indexOf('{')));
const menu=JSON.parse(fs.readFileSync(process.argv[3],'utf8'));
const byWH=new Map();
for(const m of j.modes){ const k=m.width+'x'+m.height; if(!byWH.has(k)) byWH.set(k,new Set()); byWH.get(k).add(m.refresh_hz); }
const whs=[...byWH.keys()].map(k=>{ const [w,h]=k.split('x').map(Number); return {k,w,h,area:w*h,set:[...byWH.get(k)].sort((a,b)=>b-a)}; });
whs.sort((a,b)=>b.area-a.area||b.w-a.w);
const allMax=Math.max(...j.modes.map(m=>m.refresh_hz));
const menuRes=menu.res.opts.slice(3).map(o=>o.v);
const expected=whs.map(x=>x.k);
const orderOk=JSON.stringify(menuRes)===JSON.stringify(expected);
const sortedByArea=whs.every((x,i)=>i===0||whs[i-1].area>=x.area);
// title 对比
let titleMismatch=[];
for(let i=0;i<menuRes.length;i++){ const o=menu.res.opts[i+3]; const x=whs.find(y=>y.k===menuRes[i]); if(!x) { titleMismatch.push({k:menuRes[i],why:'not in host'}); continue; }
  const exp='可选刷新率：'+x.set.join(' / ')+' Hz · 最高 '+x.set[0]+' Hz';
  if(o.title!==exp) titleMismatch.push({k:x.k,title:o.title,exp}); }
const withHz=menu.res.opts.slice(3).filter(o=>/hz|Hz|刷新/.test(o.t)).length;
const out={host:j.display_name,friendly:j.friendly_name,count:j.count,modesLen:j.modes.length,uniqWH:whs.length,allMax,
  whMaxRefresh:[...new Set(whs.map(x=>x.set[0]))],
  menuResCount:menu.res.count, menuWHCount:menuRes.length, orderOk, sortedByArea,
  menuTextHasHz:withHz, titleMismatch, titleOk:titleMismatch.length===0,
  top5:whs.slice(0,5).map(x=>x.k+'('+x.area+')'), tail3:whs.slice(-3).map(x=>x.k+'('+x.area+')'),
  fpsAllCarryMax:(()=>{const f=menu.fps.opts.slice(1); return f.every(o=>/（最高 \d+）$/.test(o.t));})(),
  fpsTexts:menu.fps.opts.map(o=>(o.t+(o.dis?' [禁用]':'')))};
fs.writeFileSync(process.argv[4],JSON.stringify(out,null,1));
console.log(JSON.stringify(out,null,1));
