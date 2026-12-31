// 0.10 卡7 诊断 5：失焦瞬间（blur 回调内）立刻降级，能否赶在新前台窗口被系统抬上来之前（仅取证用）
const { app, BrowserWindow } = require('electron');
const log = (...a) => { console.log('[ztest5]', Date.now(), ...a); };
app.whenReady().then(async () => {
  const main = new BrowserWindow({ x: 1400, y: 200, width: 700, height: 500, frame: false, backgroundColor: '#203040', title: 'ZT_MAIN' });
  await main.loadURL('data:text/html,<body style="margin:0;background:%23203040"></body>');
  const top = new BrowserWindow({ x: 1500, y: 320, width: 300, height: 200, frame: false, transparent: true, alwaysOnTop: true, skipTaskbar: true, focusable: false, hasShadow: false, show: false, title: 'ZT_TOP' });
  await top.loadURL('data:text/html,<body style="margin:0;background:rgba(255,80,0,0.8)"></body>');
  top.setAlwaysOnTop(true, 'screen-saver');
  top.showInactive();
  log('ready');
  main.on('focus', () => log('main focus'));
  main.on('blur', () => {
    const fw = BrowserWindow.getFocusedWindow();
    log('main blur. focusedWindow=' + (fw ? (fw === top ? 'top' : fw === main ? 'main' : 'other') : 'null') + ' -> top.setAlwaysOnTop(false) sync');
    top.setAlwaysOnTop(false);
    log('  after: top.isAlwaysOnTop=' + top.isAlwaysOnTop());
  });
  setTimeout(() => { log('exit'); app.exit(0); }, 30000);
});
