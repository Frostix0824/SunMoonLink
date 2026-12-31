# 0.11 卡 2/8 多窗化基础：每宿主一套菜单窗/浮层窗（含 B14 适配）

提交前缀：`0.11-A`
基线：`23c0dae`（main）
范围：只改客户端仓 `D:\dev\SunMoonLink`；未动 `core/third_party/moonlight-common-c` 既有脏改动，未动主机仓 `D:\dev_fork\Sunshine-Foundation`；未改标签/命名/会话生命周期/离开串流页行为；未做标签拖出；沿用 0.10「置顶走独立置顶小窗」口径；未升版本/出包/打 tag。

## 改动文件
- `main/index.js`：HostCtx 多窗化重构（+937 / -591）。
- `main/preload.js`：新增 `window.sunmoon.dev.host2(action)`（+9）。
- `docs/0.11-evidence/card1/定位清单.md`：卡 1 已新增的定位清单，随本卡入库。
- `docs/0.11-evidence/card2/**`：本卡 README、logs、screens、scripts 取证文件。

## 重构要点
- 新增 `hosts` Map + `createHostCtx(win,{isMain})`：`menuWin/menuWinReady/menuWinPending`、`chromeWin/chromeReady/chromeSlots/chromePosMode/chromeSlotKeyCur/chromeOverState/chromeCursorPoll/lastChromeSyncPayload`、置顶判定状态（`topmostOwnedNow/mainTopmostBeforeYield/topmostRestoring/menuDetachedForYield`）、`winFormSaved`、`uiScale/uiScaleDisplayId`、`menuBlurHooked`、`chromeHiddenForMinimize` 全部收进每宿主一份的 HostCtx，模块级全局单例清零。
- 所有相关 IPC 用 `ctxOfEvent(event)`（`BrowserWindow.fromWebContents(event.sender).__hostCtx`）反查宿主；所有推送改 `hostSend(ctx,...)`，发送前显式检查 `hostAlive(ctx)` 与 `host.webContents.isDestroyed()`，不广播、不靠 try/catch 掩盖。
- 会话 key 按宿主隔离：`skey(ctx,raw)`（主宿主原名 `tab1`，其它宿主 `hN|tab1`），`wireKey`/`ctxOfKey` 转换；`doMount` 用 `ctxOfKey(opts.key)` 取宿主窗口，不再写死 `mainWindow/win()`。
- 置顶/前台判定按宿主拆：前台事实仍为系统级，`ownWinTag(ctx,kind)` 标出各宿主自有窗，`refreshHostTopmost(ctx,...)` 每宿主独立决定 ours/away；`refreshTopmostByForeground` 遍历所有宿主；全局只保留一个巡检定时器。
- B14：`onMenuFirstDown`、置顶让位 menu 分支、菜单窗生命周期均随宿主取 `ctx.menuWin`/`sess.ctx`；core 侧 `menuGate_` 粒度与 `sml_input.cpp` 两处补丁语义未改。
- 宿主生命周期：`createHostWindow(opts)` 统一入口（主窗 `createMainWindow()` 走同一入口）；宿主 close 时先 `closing=true`、停定时器、destroy 自己的 `menuWin/chromeWin` 并清引用；`menuWin` 的 `closed` 回调仅在宿主仍存活且 `webContents` 未销毁时发送 `menu:closed`；minimize 收起本宿主菜单并隐藏本宿主浮层窗（`chromeHiddenForMinimize`），restore 时按最近一次 chrome sync 载荷恢复。

## 全局单例归零 grep
证据：`logs/00_global_singleton_grep.txt`
- 对 legacy 状态名集合（menuWin/menuWinReady/menuWinPending/chromeWin/chromeReady/chromeSlots/chromePosMode/chromeSlotKeyCur/chromeOverState/chromeCursorPoll/lastChromeSyncPayload/topmostOwnedNow/mainTopmostBeforeYield/menuDetachedForYield/topmostRestoring/winFormSaved/uiScale/uiScaleDisplayId/menuBlurHooked/chromeHiddenForMinimize）做 `^(let|const|var)\s+(...)\b` 列 0 匹配：**COUNT=0**。
- 源文件共 189 处出现，全部在 `HostCtx` 对象字面量字段、`ctx.*` 访问、函数内局部别名（`const menuWin = ctx.menuWin`）或注释中；无模块级声明。
- `main/index.js` 顶层 `let/var` 仅剩宿主表/全局巡检定时器/系统级前台事实/渲染日志与静音等应用级状态；`node --check main\index.js` 通过。

## 测试第二宿主入口（仅开发/测试）
- 触发条件：`!app.isPackaged && process.env.SML_DEV_HOST2 === '1'` 时才在 `app.whenReady` 中注册 `dev:host2` IPC。
- 动作：`open`（创建/复用第二宿主，标题 `SunMoonLink · 测试宿主`，加载 `index.html?devHost=2`）、`close`、`state`（返回 hosts 数组：id/main/closing/alive/hwnd/minimized/menu/menuVisible/menuHwnd/chrome/chromeVisible/chromeHwnd/topmostOwned）。
- 渲染层入口：`window.sunmoon.dev.host2(action)`（preload 仅暴露 invoke，页面无任何 UI 入口、不影响界面）。
- 正式发布：打包环境不注册该 IPC handler，正式默认路径无法打开第二宿主；源码字面（preload 字段和主进程函数）会随包编译存在，但无 handler、无界面调用点。

## 验收读数（真机 FROSTIX，第二宿主由 SML_DEV_HOST2=1 启动的同一 Electron 进程内打开）
### 1) 单窗回归（主宿主）
- 菜单贴按钮展开：点 `.rf[data-m=quality]` → `MENUOPEN ok=1 host=main type=anchor win=693,420,378,231 … anchor=14,93,48,29`；state main `menuVisible=true, menuHwnd=0x911CE`，菜单页文本为画质菜单；截图 `screens/01_main_menu_open.png`；日志 `logs/01_menu_open_state.json`。
- 画面零位移：开/关菜单两份 probe `rect={x:0,y:134,w:1200,h:672}`、`css={x:0,y:82,w:1200,h:724}`、dpr=1、inner 1200x806、hwnd 0x911BA 完全一致（`logs/01_probe_menu_open.json`、`logs/01_probe_menu_closed.json`）。
- 切走撤置顶：焦点从主宿切到第二宿主 → `TOPMOST verdict=away trigger=fg host=main … actions=menuDetach=1+menuTopmost=0+chromeTopmost=0`、`MENUGATE key=tab1 host=main on=0`；state main `menuVisible=false, topmostOwned=false`，第二宿主 `topmostOwned=true`；主渲染 `S.menu=null`。`logs/01_switchaway_before.json`、`logs/01_switchaway_after.json`、`logs/01_switchaway_core_log.txt`。
- 帧明细：点 `#rFps` → `MENUOPEN ok=1 host=main type=rect win=1344,414,291,161 …`，菜单页文本为「10 秒窗口统计 · 有效刷新 65.7 fps …」；`logs/01_fps_panel_menu_text.txt`、`logs/01_fps_menuopen_log.txt`、`screens/01_main_fps_panel.png`。
- 右键状态栏：对 `#remote .rstat` 触发 contextmenu → `MENUOPEN ok=1 host=main type=rect win=1109,420,348,492 …`，菜单页文本为「状态栏 / 窗口模式显示 …」；`logs/01_rstat_panel_menu_text.txt`、`screens/01_main_rstat_panel.png`。

### 2) 双宿主隔离
- 主宿主开菜单只出在主宿主：main menuVisible=true，第二宿主无菜单（`logs/01_menu_open_state.json`）；两宿主各自 `menuWin.open` 后菜单页互不串内容：h 页面含 `H1ONLY-MENU`，主页面仍是画质菜单（`logs/02_menu_pages_when_h1_open.txt`、`logs/02_h1_menu_open_state.json`、`logs/02_h1_menu_core_log.txt`）。
- 第二宿主 `chrome.sync` 只落自己的浮层：state main `chromeVisible=false`、h `chromeVisible=true`；chrome 页面文本 h 含「乙宿主浮层专属提示 / ONLY-H1」，主 chrome 页面无此文案（`logs/02_chrome_host2_sync_state.json`、`logs/02_chrome_pages_isolation.txt`）；截图 `screens/02_host2_menu_and_overlay.png`。
- 关闭第二宿主（当时其菜单窗 0xB1186、浮层窗 0x2D0EC2 均存在）：state 只剩 main；CDP targets 中 h 的菜单页与 chrome 页消失，仅剩主菜单页/主页面/主浮层页（`logs/02_before_close_hosts_targets.json`、`logs/02_after_close_host2_state.json`、`logs/02_after_close_host2_targets.json`）；Win32 枚举 electron 顶层窗只剩主宿主 911BA、主菜单 911CE、主浮层 121230，h 的两个窗已销毁无残留（`logs/02_windows_after_close_host2.txt`）。
- 主宿主全功能不受影响：关 h 前后 smcore 都只有 PID 32300，主页面仍 `view=host,active=1,remote=true,tabs=1,menu=true`（`logs/02_smcore_before_close.txt`、`logs/02_smcore_after_close.txt`、`screens/02_after_host2_closed_main_ok.png`）。

### 3) 第二宿主最小化
- h2 开菜单+浮层（`menuVisible=true, chromeVisible=true`）后点最小化 → state h2 `minimized=true, menuVisible=false, chromeVisible=false`；Win32 枚举 h2 的菜单窗 C1186 与浮层窗 141188 均 `vis=0`，桌面无残留浮层（`logs/03_host2_before_min_state.json`、`logs/03_host2_minimized_state.json`、`logs/03_windows_when_host2_minimized.txt`、`screens/03_host2_minimized.png`）。
- 恢复窗口后：state h2 `minimized=false, menuVisible=false（不自动重开）, chromeVisible=true`，`TOPMOST verdict=ours trigger=fg host=h2 … chromeResync=1`（`logs/03_host2_restored_state.json`、`screens/03_host2_restored.png`）。

### 4) destroyed 时序
- 连续 12 次「打开第二宿主 → 在其上打开菜单窗 → 关闭宿主」，每次关闭后 state 只剩 main（`logs/04_toggle_host2_12cycles.txt`）。
- 整个进程 stdout/stderr 中 `Object has been destroyed` 出现次数 = **0**（`logs/04_destroyed_error_count.txt`，扫描 `logs/electron_stdout.txt` 与 `logs/electron_stderr.txt`）。

### 5) B14
- 菜单打开时真实点击客户端画面（N 侧 SendInput 1280,763）：客户端 `UIMENU down -> render:uimenu-down`、`MENUGATE key=tab1 host=main on=0`，菜单收起；该点击被闸吞掉，A 机探针无新增（`logs/05_b14_click_menu_open_log.txt`、`logs/05_b14_click_with_menu_open_client_log.txt`、`screens/05_b14_after_click_menu_open.png`）。
- 菜单收起后再点同位置：`PAGE input mouseDown host=main x=600 y=470 (screen 1280,763)`，A 机探针新增 `mouse-down count=1`（`logs/05_b14_click_menu_closed_log.txt`、`logs/05_b14_A_probe_readings.txt`）。
- 连续开关菜单 20 次：渲染层结果 `{opens:20, closes:20}`，`t07-render.log` 新增 40 行 `MENUGATE`（on=1/0 成对交替，`logs/05_b14_toggle20_result.txt`、`logs/05_b14_toggle20_gate_lines.txt`）。
- 20 次开合后 N 侧真实点击 + 键盘 A：A 机探针新增 `mouse-down count=2` 与 `key-down code=A count=1`，最终 logLines=5（`logs/05_b14_A_probe_readings.txt`、`logs/05_b14_after_toggle20_input_client_log.txt`）。

## 遗留项
无。（说明：A 机探针脚本 `C:\card11_input.ps1` 在取证中修正了 Label 拦截鼠标导致 MouseDown 不触发的问题，仅属本次取证工具、不在仓库内；B14 core 两处补丁与 `menuGate_` 粒度未改。）
