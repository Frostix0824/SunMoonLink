// 0.10 卡7 诊断 3：hidden downgrade / owned / showInactive 后的 z-order 精确观察（仅取证用）
const { app, BrowserWindow } = require('electron');
const log = (...a) => console.log('[ztest3]', Date.now(), ...a);
app.whenReady().then(async () => {
  const main = new BrowserWindow({ x: 700, y: 300, width: 700, height: 500, frame: false, backgroundColor: '#203040', title: 'ZT_MAIN' });
  await main.loadURL('data:text/html,<body style="margin:0;background:%23203040"></body>');
  const own = new BrowserWindow({ parent: main, x: 800, y: 350, width: 320, height: 220, frame: false, transparent: true, alwaysOnTop: true, skipTaskbar: true, focusable: false, hasShadow: false, show: false, title: 'ZT_OWN' });
  await own.loadURL('data:text/html,<body style="margin:0;background:rgba(0,200,0,0.8)"></body>');
  own.setAlwaysOnTop(true, 'screen-saver');
  const top = new BrowserWindow({ x: 950, y: 450, width: 300, height: 200, frame: false, transparent: true, alwaysOnTop: true, skipTaskbar: true, focusable: false, hasShadow: false, show: false, title: 'ZT_TOP' });
  await top.loadURL('data:text/html,<body style="margin:0;background:rgba(255,80,0,0.8)"></body>');
  top.setAlwaysOnTop(true, 'screen-saver');
  top.showInactive();
  log('created. own.hidden topmost=true, top.visible topmost=true');
  const S = [
    [5000, 's1 ownedHidden.setAlwaysOnTop(false)', () => { own.setAlwaysOnTop(false); log('  own.isAlwaysOnTop=' + own.isAlwaysOnTop()); }],
    [7000, 's2 ownedHidden.setAlwaysOnTop(true,screen-saver)', () => { own.setAlwaysOnTop(true, 'screen-saver'); }],
    [9000, 's3 own.showInactive() [topmost visible]', () => { own.showInactive(); }],
    [11000, 's4 own.hide()', () => { own.hide(); }],
    [13000, 's5 own.setAlwaysOnTop(false) [hidden]', () => { own.setAlwaysOnTop(false); log('  own.isAlwaysOnTop=' + own.isAlwaysOnTop()); }],
    [15000, 's6 top.setAlwaysOnTop(false) [visible unowned]', () => { top.setAlwaysOnTop(false); }],
    [17000, 's7 top.setAlwaysOnTop(true,ss); top.hide(); top.setAlwaysOnTop(false); top.showInactive()', () => { top.setAlwaysOnTop(true, 'screen-saver'); top.hide(); top.setAlwaysOnTop(false); top.showInactive(); }],
    [19000, 's8 top.setParentWindow(main)', () => { top.setParentWindow(main); }],
    [21000, 's9 top.hide(); top.setAlwaysOnTop(false); top.showInactive() [owned now]', () => { top.hide(); top.setAlwaysOnTop(false); top.showInactive(); }],
    [23000, 'exit', () => { app.exit(0); }]
  ];
  for (const [ms, tag, fn] of S) setTimeout(() => { log(tag); fn(); }, ms);
});
