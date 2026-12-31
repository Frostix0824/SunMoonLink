// 0.10 卡7 诊断 4：owned 窗「先脱主再降级再挂回」能否避免把主窗顶上去（仅取证用）
const { app, BrowserWindow } = require('electron');
const log = (...a) => console.log('[ztest4]', Date.now(), ...a);
app.whenReady().then(async () => {
  const main = new BrowserWindow({ x: 700, y: 300, width: 700, height: 500, frame: false, backgroundColor: '#203040', title: 'ZT_MAIN' });
  await main.loadURL('data:text/html,<body style="margin:0;background:%23203040"></body>');
  const own = new BrowserWindow({ parent: main, x: 800, y: 350, width: 320, height: 220, frame: false, transparent: true, alwaysOnTop: true, skipTaskbar: true, focusable: false, hasShadow: false, show: false, title: 'ZT_OWN' });
  await own.loadURL('data:text/html,<body style="margin:0;background:rgba(0,200,0,0.8)"></body>');
  own.setAlwaysOnTop(true, 'screen-saver');
  log('created');
  const S = [
    [5000, 'a own.showInactive() [owned topmost visible]', () => { own.showInactive(); }],
    [7000, 'b own.setParentWindow(null)', () => { own.setParentWindow(null); }],
    [9000, 'c own.setAlwaysOnTop(false) [unowned]', () => { own.setAlwaysOnTop(false); log('  own.isAlwaysOnTop=' + own.isAlwaysOnTop()); }],
    [11000, 'd own.setParentWindow(main)', () => { own.setParentWindow(main); }],
    [13000, 'e own.setAlwaysOnTop(true,ss)', () => { own.setAlwaysOnTop(true, 'screen-saver'); }],
    [15000, 'f own.hide(); detach; demote; reattach', () => { own.hide(); own.setParentWindow(null); own.setAlwaysOnTop(false); own.setParentWindow(main); }],
    [17000, 'g own.setAlwaysOnTop(true,ss); own.showInactive(); own.hide(); own.setAlwaysOnTop(false) [no detach]', () => { own.setAlwaysOnTop(true, 'screen-saver'); own.showInactive(); own.hide(); own.setAlwaysOnTop(false); }],
    [19000, 'h own.showInactive(); own.hide()', () => { own.showInactive(); own.hide(); }],
    [21000, 'exit', () => { app.exit(0); }]
  ];
  for (const [ms, tag, fn] of S) setTimeout(() => { log(tag); fn(); }, ms);
});
