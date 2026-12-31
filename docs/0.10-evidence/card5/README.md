# v0.10 · 卡 5/8 · 第 5 条后半：菜单三路收起 + 首击上报 + 去暗边（证据与回交）

- 基线：分支 `main`，HEAD `aa76470`（卡1 e2f48b8 / 卡2 724c69d / 卡3 095c30e / 卡4 aa76470 已完成）
- 本卡只动客户端仓 `D:\dev\SunMoonLink`；未碰 `core\third_party`（只有既存子模块 M）；未碰主机仓；未改版本号；未 push / 打 tag / 出包
- 真机：N 机 FROSTIX（控制端，dev Electron `SML_DEV=1` + 新 `smcore.exe`）→ A 机 PC-20260803HECV（被控端 192.168.31.178）

## 一、实现落点（做了什么）

### 5.1 core 独立菜单闸 + 首击只报不发
- **闸位**：`core/src/sml_input.h` 新增 `SetMenuGate(bool)` / `MenuGate()`，成员 `std::atomic<bool> menuGate_{false}`、`menuFirstDownReported_{false}`、`menuSwallowLeftUp_{false}`；`flushWhy_` 新增 `4 = 进入菜单闸`。
- **stdin 命令**：`core/src/smcore_main.cpp` 新增 `static std::atomic<bool> g_menuGate{false}`，独立解析 `menugate 1` / `menugate 0`（`line.rfind("menugate",0)==0`，`line.find('1')`），与 `watch 1/0` 并存、互不覆盖；`g_watchOnly` 一行未改语义。InputPump 创建前若 `g_menuGate` 已为真会补灌 `input.SetMenuGate(true)`；手柄 `GamepadStart(..., &g_menuGate)`（**超出卡面点名的一处**：`sml_gamepad.h/.cpp` 的 `CanSend()` 同步加 menuGate 拦截，否则菜单闸期间手柄包仍会发出，见回交第 8 项 backlog 说明）。
- **打印行原文**（stdout，`OnButtons` 内）：`UIMENU down`（单行、`fflush`）。stdin 回显日志：`  ipc menugate -> 菜单闸=1（拦截输入，本闸内首击左键只上报 UIMENU down）` / `  ipc menugate -> 菜单闸=0（复位菜单闸）`。
- **拦截点**（`core/src/sml_input.cpp`）：
  - `OnButtons`（1516 行起）：函数最前 `menuSwallowLeftUp_` 吞「上报过 UIMENU down 的那次左键抬起」（1525-1529）；随后 `if (watchOnly_.load() || menuGate_.load()) { if (menuGate_.load() && (flags & RI_MOUSE_LEFT_BUTTON_DOWN) && HitOwnPicture() && !menuFirstDownReported_.exchange(true)) { menuSwallowLeftUp_.store(true); std::printf("UIMENU down\n"); std::fflush(stdout); } return; }`（1530-1538）。只打印、绝不进任何发送路径；左键抬起 / 闸内第二下 / 其它键不报。
  - `HitOwnPicture()`（1721）：`GetCursorPos → WindowFromPoint`，命中 `overlay_` / `host_`（或其子窗 / 根为二者之一）才算「点在画面上」；点在 menuWin（别的进程窗口）上不算。
  - `OnMouseMove`、键盘 `OnKey` / `HandleHookedKey`、系统键捕获、`Tick()`（1439-1440 `if (watchOnly_.load() || menuGate_.load()) return;`、1237 `want=false`、1285 激活判定）全部把 `menuGate_` 与 `watchOnly_` 并列拦截；`Tick` 光标轮询与 `OnRawInput` 的 `NoteInput()` 加 `&& !menuGate_.load()`（否则闸复位后 `idleReleased_` 会触发 `needPosSync_=true`，下一拍强制 `SendPosition` 把光标拉走——首轮实测抓到并修掉）。
  - `UpdateHostCursorState` 的 wantOn 加 `&& !menuGate_.load()`。
- **补松**：`SetMenuGate(true)` 时若此前为假：`menuFirstDownReported_=false; menuSwallowLeftUp_=false; flushWhy_=4; flushReq_=true;` —— 复用 `SetWatchOnly` 那套补松已按下的键/鼠标（`flush` 日志文案 why=4「进入菜单抑制」）。`SetMenuGate(false)` 只清 `menuFirstDownReported_`，**不清** `menuSwallowLeftUp_`，让配对的那次左键抬起在闸复位后被吞掉。
- **主进程**（`main/index.js`）：stdout 行循环 `/^UIMENU down$/.test(line)` → `onMenuFirstDown(sess)`（1694）：menuWin 不可见→记日志忽略；光标落在 menuWin 矩形内→记日志忽略；否则 `mainWindow.webContents.send('render:uimenu-down', { key })`（1709）。新增 `ipcMain.handle('render:menugate')`（4029）写 `menugate 1\n` / `menugate 0\n`，与 `render:watch` 完全独立。
- **preload**（`main/preload.js`）：`renderer.menuGate(payload)`、`renderer.onMenuFirstDown(cb)`、`renderer.onMenuBlur(cb)`。
- **渲染层**（`app/index.html`）：
  - `gateMenuInput(on)`（1413）改发 `renderer.menuGate({key, on})`；`restoreMenuInput()`（1418）先 `menuGate({key,on:false})`，再 `const want = !!(a.t && a.t.onlyView); renderer.watch({key, on:want})` —— 关菜单时只按当前标签 onlyView 回写 watch，既不清掉仅观看，也不会把非仅观看写成仅观看。
  - `dismissMenuByOutside()`（1428）：`kind===menu` 时清 `S.menu/S.menu2`，`closeMenuOverlay()`（内部 `menuInputGated→restoreMenuInput`，复位菜单闸），再 `renderMenu()`；菜单没开直接忽略。

### 5.2 菜单三路收起
- ① 点串流画面：core `UIMENU down` → `render:uimenu-down` → `onMenuFirstDown(()=>dismissMenuByOutside())`（app/index.html 7863-7865）。这一下已被 core 吞掉、一个包不发；配套左键抬起也被 `menuSwallowLeftUp_` 吞掉。
- ② 点别处：主窗 `document.addEventListener('mousedown', …, true)`（7872-7877）：捕获阶段、目标不在 `#rmenu/#rsub/[data-act="rmenu"]` 内则 `dismissMenuByOutside()`；主窗失焦：`ensureMenuWindow()` 里给 mainWindow 挂 `blur` 监听（2396-2402）：menuWin 可见且 `BrowserWindow.getFocusedWindow() !== menuWin` → `send('render:menu-blur')` → `onMenuBlur(()=>dismissMenuByOutside())`（7866-7868）。**只发通知，不改 setAlwaysOnTop 策略**（createMainWindow 里 blur/focus 那套一行未动）。
- ③ Esc：主窗 keydown Escape（7542）`if(menuWinKind) dismissMenuByOutside();` —— 窗口模式与无边框全屏都在主窗 keydown 同一入口生效（菜单窗自己的 keydown Escape 仍走原有 `mw.requestClose()`）。
- 三条路径最终都走 `closeMenuOverlay() → restoreMenuInput()`，先发 `menugate 0` 再按 onlyView 回写 watch；关完菜单下一瞬间点画面不会再被吞（`menuSwallowLeftUp_` 只针对已上报那一下配对的抬起包，松手即清）。
- 悬停展开子菜单（`initMenuWin` 的 `mouseover` 1616-1632）一行未改。

### 5.3 去菜单外围暗边（窗内菜单不投影、只留细描边）
- CSS：`.rmenu/.rsub`（及亮色主题对应处）去掉 `box-shadow:0 22px 54px`，改 `border:1px solid rgba(255,255,255,0.12)`（亮色主题同口径），圆角 12px 保持；`.frpop` 与亮色 `.frpop` 一并去阴影（同属窗内面板，避免同类暗边）。真全屏页内那排（`.rbmenu`）未动。
- `main/index.js:249`：`MENU_WIN_MARGIN = 1`（14 → 1）。`menu:open`（2914-2947）：`wDip=round((u.w+2M)*zf)`、`hDip=round((u.h+2M)*zf)`、`xDip=round(cb.x+(u.x-M)*zf)`、`yDip=round(cb.y+(u.y-M)*zf)`，面板 `x=round(p.rect.x-u.x+M)`、`y=round(p.rect.y-u.y+M)` —— M=1 与 1px 描边吻合，开窗 rect 与菜单外框差值 1px。
- 实测（`logs/06_menu_window_geometry.json`）：窗口 `screenX=693 screenY=424 outerW=378 outerH=231 dpr=1`；窗内 `.rmenu.show` `{x:1,y:1,w:376,h:229,shadow:"none",border:"1px rgba(255,255,255,0.12)",radius:"12px"}` —— 四边各差 1px ≤ 2px；整屏截图目视无灰暗带、无被切阴影。

### 5.4 隐私屏字段改成诚实的「—」
- core 侧 grep `privacy|prvt`（core/src）零命中，客户端也没有任何主机上报的隐私屏状态可读 → 按卡选「—」方案：
  - `app/index.html`：状态栏字段 HTML 改 `隐私屏 —`（常显 `inline-flex`，配色淡）；`STAT_FIELDS_DEF.priv = false`（默认不勾）；`applyStatFields()` 不再乘 `S.tg.privScreen`（勾选即显示字段，内容恒为诚实的「—」）；`app/chrome.html` 全屏状态栏 `#cPriv` 文案「隐私屏 —」、`vis.priv = sf.priv === true`。
  - 没有写死的开/关灯；`S.tg.privScreen` 仍被 UNAVAIL_TG 掐掉（无写入路径，仅设置页「隐私屏」分类里仍旧是本版不可用说明）。
  - 旧配置 `statFields.priv:true`（卡4 测试时勾过）在本次真机验收里用右键面板真实点掉并落盘（现 config `statFields.priv=false`）。

## 二、9 项验收结论（均真机，N=FROSTIX 控制端 dev Electron + 新 smcore.exe，A=192.168.31.178）

| # | 项 | 结论 | 证据（docs/0.10-evidence/card5/ 下） |
|---|---|---|---|
| 1 | 【总验收7·点画面收起】菜单开着点画面 → 收起；A 机点击没传过去 | **通过** | `screens/01a_N_menu_open.png`、`01b_N_after_click_picture.png`、`01a_A_before.png`、`01b_A_after.png`、`logs/01_A_state_before.json`、`logs/01_A_state_after.json`（cursor/foreground/clicks 完全相同：`279,73`/CARD5 TARGET/clickLogLines 2 无新增）；`logs/010203_core_log_excerpt.txt` 含 `ipc menugate -> 菜单闸=1` / `UIMENU down` / `ipc menugate -> 菜单闸=0` / `ipc watch -> 恢复输入`（首轮还抓到并修掉「左键抬起漏发 + 闸内移动补位置」导致 A 光标跳走的问题，复测 A 光标前后均为 `279,73`、累计绝对发送不变） |
| 2a | 点主窗页面其它区域收起 | **通过** | `screens/02a_N_menu_open_before_outside_click.png`、`02a_N_after_outside_click_menu_closed.png`；真实点屏幕 (1500,360)，菜单关闭、gated=false、core 日志 menugate 1→0（无 UIMENU）。第一轮场景下真实 `SendInput` 点主窗页面 |
| 2b | 焦点切到别的应用收起 | **通过** | `screens/02b_N_menu_open_before_blur.png`、`02b_N_after_focus_other_app_menu_closed.png`；真实点 Doubao 窗口 (2250,500) 使主窗失焦 → render:menu-blur → 收起、gated=false、menugate 0（随后恢复主窗前台） |
| 3a | 窗口模式 Esc 收起 | **通过** | `screens/03a_N_window_mode_menu_open_before_esc.png`、`03a_N_window_mode_after_esc_menu_closed.png`；SendInput Esc，20:52:23.398 发送 → 20:52:24.243 检查：菜单 closed、gated=false、core 日志 menugate 1→0 |
| 3b | 真全屏 Esc 收起 | **通过** | `screens/03b_fullscreen_menu_open_before_esc.png`（2560×1440 真全屏，顶部状态栏 + 右键面板开着，menuWin 位置 (900,51) 348×492）、`03b_fullscreen_after_esc_menu_closed.png`、`logs/03b_timing.txt`（21:14:40.694 Esc → 21:14:41.703 检查 winKind=null shown=false gated=false）、`logs/03b_core_log.txt`（menugate=1 → menugate=0 → watch 恢复输入）。注：真全屏下主菜单那排仍是页内菜单（按卡本卡不动，等卡6改走置顶窗）；全屏下开的是 menuWin 的右键状态栏/帧明细面板，Esc 走的是主窗 keydown Escape 同一入口。测量时临时把 `S.rd.statFull=true` 让全屏状态栏露出来，测完已还原 false（未落盘） |
| 4 | 关菜单后第一下能正常到远端 | **通过** | `screens/04a_N_menu_open.png` → 第一下点画面（只收菜单，`04b_N_after_close_click_menu_closed.png`，A `04b_A_after_close_click_still_CLICKS_1.png` 不增）→ 立刻第二下点画面（`04c_N_after_next_click.png`）：A `04c_A_after_next_click_CLICKS_2.png` 显示 `CLICKS: 2`，`logs/04_A_state_after_next_click.json` 有 `down screen=(1282,721) count=2`；`logs/04_A_state_before.json` / `04_A_state_after_close_click.json` / `04_core_log_excerpt.txt`（menugate=1 → UIMENU down → menugate=0 → watch 恢复输入） |
| 5 | 仅观看不受影响 + 菜单开+仅观看组合 | **通过** | 纯仅观看：真实点功能菜单「观看模式」开关切 true（`05a_N_onlyview_enabled_menu_closed.png`），Esc 关菜单后 log 顺序 `menugate=0` → `watch -> 仅观看`（**关菜单没冲掉仅观看**，`logs/05a_core_log_enable_onlyview_and_esc.txt`）；连点画面两下：A `logs/05_A_state_after_onlyview_clicks.json` cursor=`622,73` clicks=4(行数不变)、UIMENU 计数 7→7（`05b_N_onlyview_picture_clicks_no_menu.png`、`05b_A_after_onlyview_clicks_CLICKS_4.png`）、core「累计绝对发送」不变。组合：仅观看下再开功能菜单（`05c_N_menu_open_with_onlyview.png`，onlyView=true 且 menugate=1）→ 点画面一下：菜单收起（`05d_N_after_menu_closed_by_picture_still_onlyview.png`），A 不变（`05c_A_after_menu_onlyview_click_CLICKS_4.png`、`logs/05_A_state_after_menu_onlyview_picture_click.json`），日志 `logs/05b_core_log_menu_plus_onlyview.txt`：`menugate=1 → UIMENU down → menugate=0 → watch -> 仅观看`；关菜单后再点画面 A 仍无反应（仅观看保持不变）。最后真实点回「观看模式」→ `watch -> 恢复输入`、onlyView=false |
| 6 | 【总验收8·无暗边】 | **通过** | `screens/06a_window_menu_fullscreen.png`（=01a）、`logs/06_menu_window_geometry.json`：窗口 378×231@(693,424)，菜单面板 376×229@(1,1)，四边差 1px ≤ 2px；`shadow:"none"`、`border:"1px rgba(255,255,255,0.12)"`、`radius:"12px"`；目视四边无灰暗带、无被切阴影 |
| 7 | 悬停子菜单仍正常 | **通过** | `screens/07a_periph_menu_open.png`、`07b_hover_submenu_expanded.png`：真实鼠标划到外设菜单「鼠标」项（屏幕 980,469），`S.menu2='mouse'`、`rsubShow='rsub show'`，二级面板 346×183 自动展开；`geom_menu.js` 读数见正文（rmenu 248×188、rsub 346×183，均 shadow none / 1px border） |
| 8 | 隐私屏字段显示 — 且默认不勾 | **通过** | `screens/08a_statusbar_priv_dash_checked.png`（勾上时状态栏尾部显示「隐私屏 —」，全屏状态栏同屏）、`08b_fullscreen_stat_panel_priv_unchecked.png` 与 `screens/03b_fullscreen_menu_open_before_esc.png`（右键面板里「隐私屏」勾选框为空、状态栏里该字段不显示——不再有恒为「关」的灯）；`logs/08_stat_fields_state.json`（`defaultDef.priv=false`、`statFields.priv=false`、`S.tg.privScreen` 已被掐掉不存在）、`logs/08_rpriv_dom.json`（`rPrivText:"隐私屏 —"`，未勾时 display none）；grep：`core\src` 无 privacy/prvt；`app/index.html` 的 `applyStatFields` 不再乘 `S.tg.privScreen`；`app/chrome.html` `vis.priv = sf.priv === true`；HTML 文案写死为「隐私屏 —」，没有真假状态 |
| 9a | 回归：菜单开关 10 次，每次内容完整重绘 | **通过** | `screens/09a_loop_01.png` … `09a_loop_10.png`（菜单窗矩形裁剪截图，10 张均画出完整「画质·A」7 行）；`logs/09_menu_toggle_10x.json`：10/10 次 `menuWinShown=true`、`.rmenu.show` 376×229、children=7、txtLen=195、head 一致，Esc 后 10/10 `closedAfterEsc=true`（menuWin 未出现 chromeWin 那种隐藏再显示不重绘问题） |
| 9b | 回归：画质/窗口/音频/外设/功能五个面板各开一次并改一项设置，仍生效 | **通过** | 1) 画质：`09b_1_quality_menu_open.png`、`09b_1_quality_bps_20M.png`，码率 select（data-qpref=bps）inherit→20 Mbps，pref 落为 own/20 Mbps、resolved kbps=20000，app 日志 `QUALITY apply key=tab1 type=bps old=自动 new=20 Mbps source=overlay via=bitrate_api result=ok kbps=20000`（自动重连后已还原 inherit→自动）。2) 窗口：`09b_2_win_menu_open.png`，小窗不透明度 @winAlpha 75→60（`S.rd.winAlpha=60`，菜单滑块填充变化）→还原 75。3) 音频：`09b_3_audio_menu_open.png`、`09b_3_audio_vol_80.png`，音量 @vol 100→80（`S.rd.vol=80`）→还原 100。4) 外设：`09b_4_periph_mouse_submenu.png`（悬停展开）、`09b_4_periph_mouseMode_changed.png`，真实点击 chip「使用被控端鼠标」→ `S.opts.mouseMode="使用被控端鼠标"`，再点「智能」还原。5) 功能：`09b_5_tools_menu_open.png`、`09b_5_tools_ball_sbtnShow_off.png`，悬浮球二级真实点击 `sbtnShow` 开关 true→false（`S.tg.sbtnShow=false`，开关 cls 变回 `rsw `）→ 再点还原 true。改完的配置均已还原（config.json：winAlpha 75、vol 100、statFields.priv false、statFull false、dispMode 窗口、rd.watch false） |

> 说明（3b 与 4/5 的取证过程）：验收中 9b-1 改码率还原时触发了 `qualityApply via=auto_reconnect`（画质改动正常重连），新 core 进程会重写 `core/build/stream-ui.tab1.log`，所以第 1–3 项的日志摘录来自重连前抓的整份日志（`logs/010203_core_log_excerpt.txt`）；为确保第 4、5 项日志可复核，4、5 两项在重连后的新进程里**重跑了一遍**，本目录里的 04*/05* 截图与 json 均为重跑后的最终版本（`logs/04_core_log_excerpt.txt`、`05a_*`、`05b_*`）。重跑前第一遍的结论与重跑一致（菜单收起、A 点击 0→1 未过、仅观看不发包）。

## 三、新 smcore.exe
- 路径：`D:\dev\SunMoonLink\core\build\Release\smcore.exe`（dev 构建产物，不入库）
- 字节数：**1,374,208**
- SHA256：**F20B1AF716B6EDC35D7D46612F536EEDC07A73EA3347EAE0F2C6C3D76E46DE8F**
- 时间戳：**2026-12-31 20:46:39**（第二次构建，含 `menuSwallowLeftUp_` + NoteInput 菜单闸修复）
- 构建命令：`& "C:\dev\cmake\bin\cmake.exe" --build D:\dev\SunMoonLink\core\build --config Release --target smcore`（VS2022 生成器）

## 四、两个闸位真值表

| watchOnly（仅观看） | menuGate（菜单闸） | 键鼠/手柄是否发远端 | 点画面左键按下能否打印 `UIMENU down`（仅本闸内首下） | 备注 |
|---|---|---|---|---|
| 0 | 0 | 正常发 | —（不走闸） | 正常串流 |
| 1 | 0 | 一个不发 | 否 | 纯仅观看：不报 UIMENU，菜单关着也无从收菜单 |
| 0 | 1 | 一个不发 | **是**（不落任何发送路径） | 普通菜单打开：点画面 → 收菜单且点击不达远端；同一下配对的左键抬起在闸复位后被 `menuSwallowLeftUp_` 吞掉 |
| 1 | 1 | 一个不发 | **是** | 菜单开 + 仅观看：菜单照样能被点画面收起，仅观看不受影响 |

- 进闸：`SetMenuGate(true)` 只动 `menuGate_` 与 `menuFirstDownReported_/menuSwallowLeftUp_/flushWhy_=4`，不写 `watchOnly_`；`SetWatchOnly` 也不写 `menuGate_`。
- 复位：`SetMenuGate(false)` 只清 `menuFirstDownReported_`（不清 `menuSwallowLeftUp_`，留给配对抬起）；渲染层 `restoreMenuInput()` 依次 `menugate 0` + 按 `a.t.onlyView` 回写 `watch 0/1`（app/index.html:1418-1424）。
- 关键代码行：`app/index.html:1421-1423`
  ```js
  window.sunmoon.renderer.menuGate({ key:a.s.key, on:false });
  const want = !!(a.t && a.t.onlyView);
  window.sunmoon.renderer.watch({ key:a.s.key, on:want });
  ```
  `core/src/sml_input.cpp:496-509` `SetMenuGate`；`sml_input.cpp:1530-1538` 闸内上报；`smcore_main.cpp:1836-1845` stdin `menugate` 解析。

## 五、UIMENU 通道（core → 主进程 → 渲染层）
1. **core**：`sml_input.cpp:1534` `std::printf("UIMENU down\n")`（独立一行，与 VSTAT/VSTAT1/UIFOCUS/UIPAGE 行首各不相同）。
2. **主进程**：`main/index.js:3557` `if (/^UIMENU down$/.test(line)) onMenuFirstDown(sess);`（整行精确匹配，不会落进 VSTAT 解析、pageClick/uifocus 解析分支）。`onMenuFirstDown`（1694）→ `mainWindow.webContents.send('render:uimenu-down', { key })`。
3. **渲染层**：`main/preload.js:169-173` `renderer.onMenuFirstDown(cb)` 监听 `render:uimenu-down`；`app/index.html:7863-7865` 注册 → `dismissMenuByOutside()`。
   - 不污染任何既有通道：`VSTAT`/`VSTAT1` 走各自的 `/^VSTAT1? /` 匹配；`pageClick` 走 `uipage`；`uifocus` 走 `uifocus`；这条只叫 `render:uimenu-down`，反向控制只新增 `render:menugate`（写 `menugate 1/0`），不与 `render:watch` 复用。
   - `main/index.js:2398-2402` 另发 `render:menu-blur`（只在 menuWin 可见、焦点不在 menuWin 时发；只通知不收置顶策略）。

## 六、改动文件清单 + 行数增减（`git diff --numstat`）
| 文件 | + | - |
|---|---|---|
| core/src/sml_input.h | 19 | 2 |
| core/src/sml_input.cpp | 79 | 14 |
| core/src/sml_gamepad.h | 2 | 1 |
| core/src/sml_gamepad.cpp | 10 | 4 |
| core/src/smcore_main.cpp | 15 | 1 |
| main/index.js | 49 | 1 |
| main/preload.js | 14 | 0 |
| app/index.html | 59 | 14 |
| app/chrome.html | 3 | 2 |
| **合计** | **250** | **39** |
- 动了 `core\src`：是（上表 5 个文件，自研 smcore，属客户端仓）；碰了 `core\third_party`：否（`git status` 里那条 `m core/third_party/moonlight-common-c` 为既存子模块改动，未提交）。

## 七、backlog（本卡发现但未顺手做）
1. `sml_gamepad.h/.cpp` 给 `GamepadStart` 加 `menuGate` 指针、`CanSend()` 拦截 menuGate —— 卡面只点名了 OnButtons/OnMouseMove/键盘拦截点，这是为「菜单闸内手柄一个包不发」补的同类守卫，超出卡面原文，请确认口径。
2. `sml_input.cpp` 的 `menuSwallowLeftUp_` + `Tick`/`OnRawInput` 的 `NoteInput` 加 `!menuGate_` —— 首轮实测暴露的两处必需补丁（不修则关菜单那一下会把左键抬起包漏给主机、闸复位后光标被拉走），属卡面「补松/首击不发包」要求的必要落实，请知悉。
3. `S.tg.privScreen` 仍是死键（被 `UNAVAIL_TG` 掐掉，设置页「隐私屏」分类 `priv` 的说明仍为「本版不会让被控端屏幕变黑或遮挡」）；真要做需主机侧有状态可读，本卡只把状态栏字段改诚实。
4. 旧配置若曾有 `statFields.priv:true`，升级后会继续勾着（内容也是诚实的「—」）；没有做旧值清理迁移，默认值已是 false。本次验收机上已真实点掉并落盘 false。
5. 真全屏「那排主菜单」仍是页内 DOM（`.rbmenu` 等），按卡未动；全屏下只有右键状态栏 / 帧明细走 menuWin。等卡6改走置顶窗后自然继承本卡「去投影+1px 描边+M=1」口径。
6. `MenuGate` 的 `HitOwnPicture()` 依赖 `WindowFromPoint` 命中本进程 overlay/host 窗；若以后菜单窗改成同进程渲染（或加子窗口），这个判据要跟着复核。
7. 真机验收脚本留在 `scripts/`（ev.js、run.js、c5input.ps1、shot.ps1、bring_app.ps1、cdp.js 及 `scripts/tmp/*.js` 表达式文件）；A 机侧 `C:\card5\{target.ps1,serve.ps1,ctl.ps1}` 常驻进程与 `CARD5 TARGET` 窗为验收用，验收后可关。
8. 实测发现：无边框全屏切换偶尔出现主窗只挪到 (0,0) 却仍是 1200×806（`applyDisplayMode` 里 `setResizable(false)` 后再 `setBounds(display.bounds)` 在个别时机被 Windows/Electron 忽略）——卡 6 的窗口形态范围，本卡没动，3b 用 Win32 把主窗铺满 2560×1440 后按真实全屏取证；已切回窗口模式并把主窗放回 (672,293)。
9. `writeRenderLog` 没在 `%APPDATA%\SunMoonLink\logs\renderer-*.log` 看到本次 `MENUGATE`/`UIMENU down` 行落盘（日志文件 20:18 后没更新），像是 renderer 日志走别的去处或未 flush；不影响功能，待查。
