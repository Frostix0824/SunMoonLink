(async () => {
  const fs = require('fs');
  const outLog = 'C:\\Users\\L\\sml0642\\logs\\03_tc572_settings_vdd.txt';
  const outPng = 'C:\\Users\\L\\sml0642\\screens\\tc572_settings_vdd.png';
  const lines = [];
  const log = s => { lines.push(s); console.log(s); };
  try {
    const list = await (await fetch('http://127.0.0.1:9333/json')).json();
    const t = list.find(x => x.type === 'page' && x.webSocketDebuggerUrl) || list[0];
    const ws = new WebSocket(t.webSocketDebuggerUrl);
    await new Promise(r => ws.addEventListener('open', r));
    let id = 0; const pend = new Map();
    ws.addEventListener('message', ev => { const m = JSON.parse(ev.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } });
    const send = (method, params={}) => new Promise(res => { const i = ++id; pend.set(i, res); ws.send(JSON.stringify({id:i, method, params})); });
    const ev = async (expr) => { const r = await send('Runtime.evaluate', {expression: expr, returnByValue: true, awaitPromise: true}); return r.result && r.result.result ? r.result.result.value : JSON.stringify(r); };
    const clickText = async (txt) => ev("(()=>{const els=[...document.querySelectorAll('button,a,div,span,li')];const c=els.filter(e=>e.innerText&&e.innerText.trim()===" + JSON.stringify(txt) + ");if(c.length){c[c.length-1].click();return 'clicked:'+c.length}return 'none'})()");
    log('TITLE=' + await ev('document.title'));
    log('CLICK_SETTINGS=' + await clickText('设置'));
    await new Promise(r=>setTimeout(r,1500));
    log('CLICK_VDD=' + await clickText('本机虚拟屏'));
    await new Promise(r=>setTimeout(r,2000));
    log('BODY_HAS_NEW=' + await ev("document.body.innerText.includes('外部安装，虚拟屏模式不支持')"));
    log('BODY_HAS_OLD=' + await ev("document.body.innerText.includes('外部安装，卸载不会删除')"));
    log('DESC=' + await ev("document.body.innerText.includes('这台电脑已装有第三方虚拟显示器，本程序不接管它的启停、分辨率和摆位。扩展虚拟屏需要本程序自带的虚拟显示驱动；卸载本程序不会删除你自己的驱动和设置。')"));
    log('BUTTONS=' + await ev("JSON.stringify([...document.querySelectorAll('button')].map(b=>b.innerText.trim()).filter(Boolean))"));
    log('DISABLED=' + await ev("JSON.stringify([...document.querySelectorAll('button,input,select')].map(b=>({t:(b.innerText||b.value||'').trim().slice(0,30),dis:b.disabled})).filter(x=>x.t))"));
    log('BAD_WORDING=' + await ev("/装坏了|请跑修复|无法读取/.test(document.body.innerText)"));
    const all = await ev("document.body.innerText");
    log('BODY=\n' + all);
    const shot = await send('Page.captureScreenshot', {format:'png'});
    fs.writeFileSync(outPng, Buffer.from(shot.result.data, 'base64'));
    log('SHOT_BYTES=' + fs.statSync(outPng).size);
    ws.close();
  } catch (e) { log('ERR=' + (e && e.stack || e)); }
  fs.writeFileSync(outLog, lines.join('\n'), 'utf8');
})();

