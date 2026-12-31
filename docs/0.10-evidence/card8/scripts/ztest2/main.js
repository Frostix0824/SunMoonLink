// 0.10 卡7 诊断 2：owned 子窗 / hidden / 各种降级调用对 z-order 的实际影响（仅取证用，不是产品代码）
const { app, BrowserWindow } = require('electron');
const log = (...a) => console.log('[ztest2]', Date.now(), ...a);
app.whenReady().then(async () => {
  // 主窗：普通层级
  const main = new BrowserWindow({ x: 700, y: 300, width: 700, height: 500, frame: false, backgroundColor: '#203040', title: 'ZT_MAIN' });
  await main.loadURL('data:text/html,<body style="margin:0;background:%23203040"></body>');
  // owned 子窗：parent=main，topmost screen-saver，先显示
  const owned = new BrowserWindow({ parent: main, x: 800, y: 350, width: 320, height: 220, frame: false, transparent: true, alwaysOnTop: true, skipTaskbar: true, focusable: false, hasShadow: false, show: false });
  await owned.loadURL('data:text/html,<body style="margin:0;background:rgba(0,200,0,0.8)"></body>');
  owned.setAlwaysOnTop(true, 'screen-saver');
  owned.showInactive();
  log('created owned=true mainTop=' + main.isAlwaysOnTop());
  // 未归属顶层窗 topmost
  const top = new BrowserWindow({ x: 900, y: 420, width: 300, height: 200, frame: false, transparent: true, alwaysOnTop: true, skipTaskbar: true, focusable: false, hasShadow: false, show: false });
  await top.loadURL('data:text/html,<body style="margin:0;background:rgba(255,80,0,0.8)"></body>');
  top.setAlwaysOnTop(true, 'screen-saver');
  top.showInactive();
  log('created top=true');

  setTimeout(() => { log('S1 owned.setAlwaysOnTop(false) [owned,visible]'); owned.setAlwaysOnTop(false); log('  owned.isAlwaysOnTop=' + owned.isAlwaysOnTop()); }, 3000);
  setTimeout(() => { log('S2 owned.setAlwaysOnTop(true,screen-saver)'); owned.setAlwaysOnTop(true, 'screen-saver'); }, 6000);
  setTimeout(() => { log('S3 owned.hide()'); owned.hide(); }, 8000);
  setTimeout(() => { log('S4 owned.setAlwaysOnTop(false) [owned,HIDDEN]'); owned.setAlwaysOnTop(false); log('  owned.isAlwaysOnTop=' + owned.isAlwaysOnTop()); }, 10000);
  setTimeout(() => { log('S5 owned.setAlwaysOnTop(true,screen-saver)+showInactive'); owned.setAlwaysOnTop(true, 'screen-saver'); owned.showInactive(); }, 12000);
  setTimeout(() => { log('S6 owned.setParentWindow(null); owned.setAlwaysOnTop(false); owned.setParentWindow(main)'); owned.setParentWindow(null); owned.setAlwaysOnTop(false); owned.setParentWindow(main); log('  owned.isAlwaysOnTop=' + owned.isAlwaysOnTop()); }, 14000);
  setTimeout(() => { log('S7 owned.setAlwaysOnTop(true,screen-saver)+showInactive'); owned.setAlwaysOnTop(true, 'screen-saver'); owned.showInactive(); }, 16000);
  setTimeout(() => { log('S8 owned.hide(); owned.setAlwaysOnTop(false)'); owned.hide(); owned.setAlwaysOnTop(false); }, 18000);
  setTimeout(() => { log('S9 main.setAlwaysOnTop(false) [already normal]'); main.setAlwaysOnTop(false); }, 20000);
  setTimeout(() => { log('S10 top.setAlwaysOnTop(false) [unowned,visible]'); top.setAlwaysOnTop(false); }, 22000);
  setTimeout(() => { log('exit'); app.exit(0); }, 25000);
});
