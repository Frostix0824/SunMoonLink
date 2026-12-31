// 0.10 卡7 诊断：单独验证 Electron setAlwaysOnTop(false) 对 z-order 的影响（不参与产品代码，仅取证用）
const { app, BrowserWindow } = require('electron');
const path = require('path');
const log = (...a) => console.log('[ztest]', Date.now(), ...a);
app.whenReady().then(async () => {
  const main = new BrowserWindow({ x: 700, y: 300, width: 700, height: 500, frame: false, backgroundColor: '#203040', title: 'ZT_MAIN' });
  await main.loadURL('data:text/html,<body style="margin:0;background:%23203040;color:%23fff;font:20px sans-serif">ZT_MAIN</body>');
  const top = new BrowserWindow({ x: 800, y: 350, width: 320, height: 220, frame: false, transparent: true, alwaysOnTop: true, skipTaskbar: true, focusable: false, hasShadow: false, title: 'ZT_TOP' });
  await top.loadURL('data:text/html,<body style="margin:0;background:rgba(255,80,0,0.85);color:%23fff;font:20px sans-serif">ZT_TOP</body>');
  top.setAlwaysOnTop(true, 'screen-saver');
  log('created top.isAlwaysOnTop=' + top.isAlwaysOnTop());
  setTimeout(() => { log('stepA top.setAlwaysOnTop(false)'); top.setAlwaysOnTop(false); }, 3000);
  setTimeout(() => { log('stepB top.setAlwaysOnTop(true,screen-saver)'); top.setAlwaysOnTop(true, 'screen-saver'); }, 6000);
  setTimeout(() => { log('stepC top.hide()'); top.hide(); }, 8000);
  setTimeout(() => { log('stepD top.setAlwaysOnTop(false) while hidden'); top.setAlwaysOnTop(false); }, 10000);
  setTimeout(() => { log('stepE top.showInactive()'); top.showInactive(); }, 12000);
  setTimeout(() => { log('stepF top.setAlwaysOnTop(false) after show'); top.setAlwaysOnTop(false); }, 14000);
  setTimeout(() => { log('exit'); app.exit(0); }, 17000);
  setTimeout(() => { /* bring notepad to front via nothing: user script does */ }, 1000);
});
