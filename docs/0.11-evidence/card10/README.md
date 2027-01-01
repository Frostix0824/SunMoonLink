# SunMoonLink 老包 0.11 卡 10/11：独立窗口全屏/置顶收尾 + 标签栏信息图标 + 0.10 三条复测

- 仓：`D:\dev\SunMoonLink`（客户端仓，main 分支；基线 HEAD=`46a2099`，卡 9/11 收口）
- 提交前缀：`0.11-I`；只改客户端仓；主机仓 `D:\dev_fork\Sunshine-Foundation`、子模块 `moonlight-common-c` 均未动；版本号未动、未出包、未打 tag（卡 11 才做）
- 真机：FROSTIX 作控制端（electron 开发态 + CDP 9333，`SML_DEV=1 SML_DEV_HOST2=1`）；显示环境 主屏 2560x1440@100% + 二屏 2560x1600@150%（DIP 1707x1067，虚拟桌面 -2560,0,5120x1440）
- 双路：主窗 tab1 = I（10.126.126.21，TC572）；拖出的独立窗 h1 = A（192.168.31.178，PC-20260803HECV）

## 一、改动文件

1. `main/index.js`：
   - 独立窗口自己的全屏态 `detachedFs`、`detachedInitBounds`、`dragMergeSuppressUntil`（`createHostCtx`）。
   - `focusHostCtxForHotkey()`：全局全屏热键（默认 Ctrl+Alt+F）按当前前台/聚焦的自有窗口归属宿主（独立窗前台只切独立窗、主窗前台只切主窗），拿不到再回落主窗；`fullHotkeyExprCur` 记录当前键位文案。
   - `win:display-mode`：独立窗口走同一入口进出全屏（borderless）；进入后 800ms 内的 `move` 不算用户拖窗；`DISP` 日志对独立窗口追加 `detachedFs=0/1`。
   - `maybeMergeDetachedByDrag`：全屏态/最大化/正在应用窗口形态/主窗自己全屏时不触发拖回合回。
   - `detachInitImpl` 增 `fullHotkeyText / fullscreen`；`registerDevHostIpc` hosts 增 `detached/detachedKey/detachedFs/bounds/contentBounds/resizable/displayId`；`app:info` 增 `fullHotkeyText`。
   - `chrome:ball-click` 带球 rect（浮层窗 CSS→宿主窗 CSS 换算）转发给宿主，供独立窗口全屏把菜单锚到球旁。
2. `main/preload.js`：`chrome.ballClick(rect)` 透传 rect；`chrome.onBallClick(cb)` 把 payload 交给回调。
3. `app/chrome.html`：球点下时把 `statRect(ballEl)` 传给 `ballClick`；新增只读取证钩子 `window.__chromeState()`（on/slotKey/iw/ih/sbtnShow/ballMenu/ball/ballRect/prompt/promptRect/statRect）。
4. `app/detached.html`：
   - 独立窗口全屏进出 `setFullscreen()`（走 `win.setDisplayMode`，只换窗口形态、不重挂不重连）：进入时标题栏收掉、`#slot` 从 0,0 铺满；退出恢复标题栏 + `#slot` 0,36。
   - 全屏态才显示悬浮球；点球直接开本宿主自己的置顶菜单窗（锚在球旁，450x127 窄菜单口径），不走主窗 chrome 球菜单。
   - 会话状态边沿提示（与主窗 hudSet 同口径）+ 进出全屏轻提示（"按 Ctrl + Alt + F 退出全屏"，键位文案取 `fullHotkeyText`）；`showTransient()`。
   - 只读取证钩子 `window.__detState()`。
5. `app/index.html`：
   - 标签栏信息图标 `#tabInfo` + 悬停提示 `#tabInfoTip`（`tabInfoText/showTabInfoTip/hideTabInfoTip`）：单标签不出现、`S.tabs.length + S.floats.length + DETACHED_TABS.size >= 2` 才出现；提示 `position:fixed` 贴在标签栏那一条里（不挂页面底部、不遮画面）。
   - `detach.onClosed`：独立窗关掉后 `hideTabInfoTip(); render();` 重绘标签栏（否则会话数/信息图标停在旧值）。
6. `core/src/sml_input.h` / `sml_input.cpp`：
   - 新增 `InputPump::HotkeyOwner() const { return Active(); }`（本会话宿主窗口是否在前台）。
   - `Active()/KeyboardAllowed()/MouseCanAct()` 改为按「本会话宿主窗口链」判定（`IsSelfOrDescendantOf` / `IsOwnedByWindow`），去掉「同 Electron 进程 PID 即放行」的兜底——多宿主（主窗+独立窗）同属一个 Electron 进程时不再双路吃键/双路弹提示。
   - `Tick()` 里释放鼠标/恢复热键、`LowLevelKeyboardProc` 里 `pending` 置位都改按 `HotkeyOwner()` 归属；`OnButtons` 增另一宿主窗盖在本画面之上的点击过滤。
7. `core/src/smcore_main.cpp`：停流热键（Ctrl+Alt+Shift+Q）两处同样改按 `ip->HotkeyOwner()` 归属。
8. 证据脚本：`docs/0.11-evidence/card10/scripts/`（`ev.js/connect.js/shot.ps1/shotall.ps1/winlist.ps1/winops.ps1/mouse.ps1/key.ps1/reload.js/chromestate.js` 沿用，新增 `chromedom.js/sample_stat.js/wincount.ps1`）。

> 口径声明：未改可见性判定与拖出机制（卡 9 定案）、未改 `HIDE_KBPS` 与 UI 可选档（卡 8 定案）、未改音频通道与静音（卡 6 定案）、未用页内浮层代替置顶小窗、未把信息图标做成页面底部常驻说明条。

## 二、证据构建批次说明

本轮真机证据来自三套构建（同一份源码树，差异仅重建时间或个别前端修复）：

| 批次 | 时间（本地） | 内容 | 覆盖的验收 |
|---|---|---|---|
| 第一轮 core | 12:51 | 独立窗全屏/多宿主输入判定首版 | 验收 4（跨屏）、验收 3、0.10 第 4 条重连提示、0.10 第 9 条菜单首轮 |
| 第二轮 core | 13:01:25 | 独立窗全屏进/出现在按 `HotkeyOwner=Active` 前、含多宿主输入修复 | 验收 1（主窗全屏×3）、验收 2（独立窗全屏×3）、`acc8_detached_hotkey_prompt_final.txt` A 段 |
| 最终构建 | 13:04:50 core + `app/index.html` onClosed 重绘 | 最终证据 | 验收 5/6、验收 7 拖回、验收 8 提示/状态栏/菜单（截图 70~96 为最终构建或第二轮补测） |

> `logs/acc1_main_fullscreen_cycles.txt`、`logs/acc2_detached_fullscreen_cycles.txt`、`dev-run-pre-corefix.txt`、`logs/dev-run-part1/2/3.txt`、`logs/dev-err-part1/2/3.txt` 为过程留档（早期构建），结论以带 `_final` 与最终构建日志为准。

## 三、验收 1~8 读数与证据

### 1) 主窗全屏进出各 3 次：画面铺满无黑边、菜单位置正确、退出恢复原尺寸 — 通过
- `logs/acc1_main_fullscreen_cycles_final.txt`（第二轮 core 13:01:25）：
  - 进入：`S.full=true iw=2560 ih=1440`；`DISP mode=borderless host=main sessions=tab1 remount=0 win=0,0,2560,1440 display=0,0,2560,1440 resizable=0`；core tab1 `rectcheck page=(0,0 2560x1440) client=(0,0 2560x1440) ours=(0,0 2560x1440) expect=(0,0) ok`。
  - 退出：`S.full=false iw=1200 ih=806`；`DISP mode=window ... win=680,293,1200,806 resizable=1`；core tab1 `rectcheck page=(0,134 1200x672) client=(680,293 1200x806) ours=(680,427 1200x672) expect=(680,427) ok`——即退出后窗口 rect 回到 `680,293,1200,806`。
  - 3 次进出读数完全一致；期间 h1（独立窗）bounds 恒为 `800,396,960,600` 不被带动。
- 截图：`screens/70_main_full_cycle1_enter.png`（主窗全屏 I 画面铺满 + 状态栏 + 球）；菜单在全屏态的位置见第 8 条（`screens/82_main_full_ballmenu.png`、`83_main_full_menu_quality.png`）。

### 2) 独立窗全屏进出各 3 次：同上 + rebind 后矩形正确 — 通过
- `logs/acc2_detached_fullscreen_cycles_final.txt`（第二轮 core 13:01:25）：
  - 进入：det `fullscreen=true iw=2560 ih=1440 bodyClass=full slot.css{0,0,2560,1440}`；`DISP mode=borderless host=h1 sessions=tab2 remount=0 win=0,0,2560,1440 resizable=0 detachedFs=1`；core tab2 `rectcheck page=(0,0 2560x1440) ... ok`。
  - 退出：det `fullscreen=false iw=960 ih=600 slot.css{0,36,960,564}`；`DISP mode=window host=h1 ... win=800,396,960,600 resizable=1 detachedFs=0`；core tab2 `rectcheck page=(0,36 960x564) client=(800,396 960x600) ours=(800,432 960x564) expect=(800,432) ok`；主窗恒 `680,293,1200,806`。
  - 3 次进出读数一致；全程不走 rebind（同一宿主窗口只换窗口形态，rectcheck 直接跟着新矩形重算）。
- 截图：`screens/71_det_full_cycle1_enter.png`（独立窗全屏 A 画面铺满）、`screens/84_det_full_enter_transient.png`（进入全屏轻提示 `按 Ctrl + Alt + F 退出全屏` rect `1179.2,694.54 201.6x50.92` 中心 `1280,720`）、`screens/72_det_full_release_prompt.png`、`screens/73_det_full_regrab_prompt.png`（全屏下菜单/提示浮层仍可见且居中）。

### 3) 一边全屏、一边窗口：两边各自正常 — 通过
- `logs/acc3_and_acc8_notes.txt`（第一轮 core 12:51；最终构建同口径复核见下）：
  - 3a 独立窗 h1 在二屏全屏、主窗在 1 屏窗口态：`hosts` `main fs=false {680,293,1200,806} resizable=true disp=3560857889` / `h1 fs=true {-1707,0,1708,1067} resizable=false disp=1528179767`；`DISP ... host=h1 ... win=-1707,0,1708,1067 detachedFs=1`；winlist 独立窗铺满二屏 DIP 1707x1067，主窗 672,293,1888,1107 未动（截图 `50_det_fullscreen_display2.png`、`51_det_fullscreen_main_windowed_display1.png`）。真实鼠标点主窗标签栏后：只有 `topmostOwned` 归属换到 main，h1 仍 `fs=true`、bounds 不变、未退出（截图 `52_det_fullscreen_after_main_clicked.png`）；退出 h1 全屏后主窗仍 `680,293,1200,806`。
  - 3b 主窗在 1 屏全屏、独立窗在 2 屏窗口态：`hosts` `main bounds{0,0,2560,1440} resizable=false` / `h1 {−1003,293,962,603} resizable=true` 未动（截图 `53_main_fullscreen_det_windowed_display1.png`、`54_main_fullscreen_det_windowed_display2.png`）；退出主窗全屏两者恢复原 bounds。
- 最终构建复核：验收 1/2 的 hosts 读数里另一窗 bounds 恒不被动；`logs/acc4_cross_display.txt` 的 TOPMOST 日志只见 `host=main away` / `host=h1 ours` 随前台切换，不互相顶掉。

### 4) 独立窗拖到另一显示器：显示器编号变化、PID 不变、画面正常 — 通过
- `logs/acc4_cross_display.txt`（第一轮 core 12:51）：
  - 拖前：h1 `displayId=3560857889`，bounds `{800,535,960,600}`，dpr 1，slot rect `{0,36,960,564}`；拖后（真实鼠标 `drag 1200,550 → -1500,300` 60 步）：h1 `displayId=1528179767`，bounds `{-1003,293,962,602}`，contentBounds `{-1003,293,962,601}`，dpr 1.5，slot `css{0,36,962,565.33}` / `rect{0,54,1443,848}`（按新显示器 DPR 与窗口尺寸重算）。
  - smcore：`31424 10.126.126.21 | 27368 192.168.31.178` 拖前拖后一致；dev-run 无新的 `render:mount`、无 stopSession；拖后 core 持续 rectcheck。
- 截图：`screens/40_after_cross_display_display2.png`（二屏上独立窗画面正常）、`screens/41_after_cross_display_full.png`（全桌面：主窗在 1 屏、独立窗在 2 屏）。
- 注：本项在最终构建（13:04:50 + onClosed 修复）未重跑，复跑归下轮复测（见遗留项）。

### 5) 关窗无残留：关独立窗、关主窗各一次 — 通过
- 工具口径：`scripts/wincount.ps1` 输出 `electron pids`、`visible top-level titled windows`、`electron visible titled top-level windows`、`taskbar-button candidates`（枚举近似：该进程可见、无 owner、非 TOOLWINDOW、非 NOACTIVATE、有标题的顶层窗）。
- 关独立窗（最终构建 Electron pid 30780 / smcore 27476(I)+24412(A)）：`logs/acc5_close_no_residue.txt` A2 段 —— 关前 electron 可见顶层窗 3（主窗 + 独立窗 + 其 overlay）、任务栏候选 2、smcore 27476+24412；真实鼠标点独立窗标题栏 × 后：electron 可见顶层窗 3→1（仅主窗 `0x12D0EC2`）、任务栏候选 2→1、smcore `27476,24412 → 27476`；app log `render:stop key=tab2 reason=window closed stopReason=user pid=24412`、`[SMLCancel] sent host=192.168.31.178 result=ok`；主窗 DOM 重绘后 `tabs:[1], dkeys:[], info:false, tcount:"1 个会话"`。截图 `screens/94_before_close_detached_full.png`、`screens/95_after_close_detached_full.png`、`screens/93_info_single_tab_main.png`。
- 关主窗（最终构建，B2 段）：关前 electron 可见顶层窗 1（`0x12D0EC2`）、任务栏候选 1、smcore 27476；真实鼠标点主窗标题栏 × (1859,313 = CSS 1179,20 + 内容原点 680,293) 后 1.5s：electron 进程 0 个、electron 可见顶层窗 0、任务栏候选 0、smcore 无；app log `render:stop key=tab1 reason=window closed stopReason=user pid=27476` → `应用退出 before-quit reason=window closed` → `render:mount 退出 key=tab1 code=0` → `[SMLCancel] sent host=10.126.126.21 why=stop:window closed result=ok`；dev-run `exited(tab1) code=0`、`release(10.126.126.21) /cancel status=200 cancel=1`。
- 注：关主窗第一次真实点击未生效（疑为注入点击前光标/前台未稳，log 零新行），先分两步移动光标再点同一坐标即生效；此后无残留。

### 6) 标签栏信息图标：单标签不出现、≥2 出现、悬停提示贴标签栏 — 通过
- 单标签（关独立窗后主窗 `tabs:[1]`）：`#tabInfo` 不存在，`tcount="1 个会话"`；截图 `screens/93_info_single_tab_main.png`。
- 双会话（主窗 1 标签 + 独立窗 1 会话）：`#tabInfo` 存在，CSS rect `1119,51,20x20`（屏幕 `1799,344`）；截图 `screens/91_info_twotabs_main.png`。
- 悬停（真实鼠标分段移动到 1799,344→1806,345）：`#tabInfoTip.show` 文本 `共 2 个会话：I·显示器1 ｜ A·显示器1（当前）`；tip CSS `[864,48,247,26]`（屏幕 `1544,341`），标签栏 `#tabs` CSS `[0,40,1200,42]`，画面槽顶 CSS y=134 → 提示整条落在标签栏带内，不挂页面底部、不遮画面；截图 `screens/92_info_hover_tip_main.png`。
- 代码条件：`S.tabs.length + S.floats.length + DETACHED_TABS.size >= 2`；文案由 `tabInfoText()` 列主窗标签 + 独立窗口会话（标注独立窗口/当前）。

### 7) 拖回手势（`maybeMergeDetachedByDrag`，真实鼠标从独立窗拖回主窗）— 通过
- `logs/acc7_dragback_merge.txt`（最终构建 13:04:50）：先 `SetForegroundWindow(h1)` 使独立窗在前台，真实鼠标 `drag 1280 414 1000 325 -Steps 60 -HoldMs 400`（独立窗标题栏 → 主窗顶部 92px 合回条）。
- dev-run：`MERGE key=tab2 from=h1 to=main via=dragback hwnd=0x88118A pid=15560 rebind=1`；主窗 `tabs=[1,2] active=2 view=host`，`h1alive=False`；smcore `31468(I) / 15560(A)` 拖前拖后不变。
- core tab2：拖拽途中 `overlay placed: 735,411 → 716,405`（画面跟随窗口）→ `[491.610] rect 0x0 -> overlay hidden by request` → `[491.622] rebind host -> 0x88118A` → `ipc rect -> 0,134 1200x672` → `[491.656] host restored / rect restored -> overlay shown`（rebind→shown **34 ms**，隐藏/重挂全链 46 ms）→ `[491.658] rectcheck page=(0,134 1200x672) client=(680,293 1200x806) ours=(680,427 1200x672) expect=(680,427) ok`。
- 无新的 `render:mount`、无 stopSession；截图 `screens/90_after_dragback_merge.png`。
- 注：第一次尝试时 h1 被主窗盖住、真实鼠标点到主窗画面未成功（不采用）；本轮按「先切前台再拖」重跑成功。

### 8) 0.10 三条复测 — 通过（逐条对照见第四节）

### 9) 三态表

| # | 验收项 | 结论 |
|---|---|---|
| 1 | 主窗全屏进出×3：铺满无黑边、菜单位置正确、退出恢复 680,293,1200,806 | 通过 |
| 2 | 独立窗全屏进出×3：铺满无黑边、浮层位置正确、退出恢复 800,396,960,600、rectcheck ok | 通过 |
| 3 | 一边全屏一边窗口互不影响（仅 topmost 归属随前台变） | 通过 |
| 4 | 独立窗拖到二屏：displayId 3560857889→1528179767、dpr 1→1.5、slot 重算、PID 不变、不重连 | 通过（第一轮 12:51 构建实测） |
| 5 | 关独立窗：顶层 3→1、任务栏 2→1、smcore 少 1 个；关主窗：全部退出、无残留 | 通过 |
| 6 | 信息图标：单标签不出现 / 双会话出现 / 悬停提示在标签栏带内不遮画面 | 通过 |
| 7 | 拖回手势：`via=dragback` 合回、PID 不变、首帧 34ms、无 stopSession | 通过 |
| 8-4 | 0.10 第 4 条：居中提示框在全屏/独立窗态仍居中常驻到出画面，操作类短时淡出 | 通过 |
| 8-5 | 0.10 第 5 条：状态栏 1 秒链路正常、设置里 1/2 秒与延迟开关生效 | 通过 |
| 8-9 | 0.10 第 9 条：置顶菜单在窗口/全屏/独立窗三态位置正确、切走就撤 | 通过 |

## 四、0.10 三条复测对照读数

### 第 4 条 画面只留一个居中提示框（连接/重试类居中常驻到出画面；操作类短时淡出）
| 场景 | 读数 | 证据 |
|---|---|---|
| 主窗全屏 + 断流重连（要杀 I 路 core 触发自动重连） | `网络连接中断，正在重连（第 1/5 次）` rect `1124.1,689.4 311.9x61.2` 中心 `(1280.05,720.0)`，常驻 t+534..3729ms；出画面后 `已恢复` rect `1238.8,694.5 82.5x50.9` 中心 `(1280.05,719.95)`，t+7338ms 清空；新 smcore 起、A 路 PID 未动 | `logs/acc8_prompt_fullscreen_reconnect.txt`、`screens/60_main_full_transient_prompt.png`、`screens/61_main_full_reconnect_prompt.png` |
| 主窗全屏 + Ctrl+Alt+Enter 释放/恢复（操作类） | 释放 `鼠标已释放（智能档）…` rect `1067.93,694.54 424.14x50.92` 中心 `(1280,720)`；恢复 `鼠标已恢复（智能档）` rect `1191.5,694.54 177x50.92` 中心 `(1280,720)`；t+4.85s 清空 | `logs/acc8_main_full_hotkey_prompt_final.txt`、`screens/74_main_full_release_prompt_final.png` |
| 独立窗全屏 + Ctrl+Alt+Enter（最终 core：修复前主窗误弹提示、独立窗不弹） | 仅 h1 chrome(tab2) 显示释放/恢复提示，rect 同上（中心 1280,720）；主窗 chrome(tab1) 无提示；仅 tab2 core 有快捷键日志（`[20.407]`/`[21.412]`），tab1 无 | `logs/acc8_detached_hotkey_prompt_final.txt`、`screens/72_det_full_release_prompt.png`、`screens/73_det_full_regrab_prompt.png` |
| 独立窗进入全屏轻提示 | `按 Ctrl + Alt + F 退出全屏` rect `1179.2,694.54 201.6x50.92` 中心 `(1280,720)`（二屏全屏时同类提示中心 854,534 ≈ 二屏 DIP 1707x1067 正中） | `screens/84_det_full_enter_transient.png`、`logs/acc3_and_acc8_notes.txt` |

### 第 5 条 状态栏 1 秒链路与可设置
| 项 | 读数 | 证据 |
|---|---|---|
| 默认 1 秒档（主窗全屏） | `cTime` 变化间隔 `[1014,1010,1010,912,1011,1013]` ms；`cFps` `[1011,1011,1012,1011,1012]` ms（6500ms 65 采样） | `logs/acc8_statbar_hz1.txt` |
| 设置面板（真实右键状态栏 (520,30)） | 置顶菜单窗 `MENUOPEN ok=1 host=main type=rect win=451,51,348,492 union=452,52,346,490` | `screens/86_stat_panel_main_fullscreen.png` |
| 切「2 秒」档 | `S.rd.statHz=2`，`STAT_REFRESH_MS=2000`，`cFps` 变化间隔 `2526ms`（9000ms 内 2 次），`cTime` 仍 ~`1010ms`（秒表独立 1s） | `logs/acc8_statbar_hz2.txt`、`logs/acc8_statbar_hz2_ticks.txt` |
| 切「延迟」字段开 | `statFields.latency=true`，chrome `statRect` 宽 `286.55→320.52`、`.cf[data-sf=latency] display:flex` | `screens/87_stat_panel_latency_on.png` |
| 还原 | 点回「1 秒」、关延迟：`config.json` `rd.statHz=1`、`statFields.latency=false` | 本机 `%APPDATA%\SunMoonLink\config.json` |

### 第 9 条 置顶与全屏菜单位置（窗口态 / 全屏态 / 独立窗口态）
| 态 | 读数 | 证据 |
|---|---|---|
| 主窗·窗口态（真实点「画质」按钮 718,400） | `MENUOPEN ok=1 host=main type=anchor win=693,420,378,231 union=14,128,376,229 anchor=14,93,48,29 vflip=below`，menuWin `0xB41204` | `screens/81_menu_main_windowed_quality.png` |
| 主窗·全屏态（真实点球 1152,50 → 点画质 1175,105） | 球菜单 `#cmenu 1128,82 94x190`，item quality `1135,89 80x32`；再开 `MENUOPEN ok=1 host=main type=anchor win=1134,126,378,231 anchor=1135,89,80,32 vp=0,0,2560,1440` | `screens/82_main_full_ballmenu.png`、`screens/83_main_full_menu_quality.png` |
| 独立窗·窗口态（点 `#btnMenu`） | `MENUOPEN host=h1 type=anchor win=1447,432,250,127 anchor=648,5,59,26`，menuWin `0x571172` | `screens/80_menu_det_windowed.png` |
| 独立窗·全屏态（真实点球 928,50） | `MENUOPEN host=h1 type=anchor win=903,79,250,127 anchor=904,26,48,48`；直接开本宿主 250x127 菜单，不走主窗 chrome 球菜单（`ballMenu` 保持 false） | `screens/85_det_full_menu.png` |
| 切走就撤 | `TOPMOST verdict=away trigger=patrol host=main ... actions=menuHide=1+menuDetach=1`（主窗菜单打开时前台不在主窗即收起并复位 MENUGATE） | `logs/dev-run.txt` / `dev-run-part3.txt` |

## 五、遗留项及归属
1. 验收 4（跨屏）与验收 3 主证来自第一轮 core（12:51）构建，最终构建（13:04:50 + onClosed 修复）未重跑跨屏；源码上跨屏逻辑未被后续构建改动，最终构建的验收 1/2/7 已覆盖同源窗口 rect/宿主切换路径。如需「最终产物上再跑一次跨屏」归下一轮复测/卡 11 出包前冒烟。
2. `wincount.ps1` 的「任务栏按钮数」为枚举近似口径（见第三节第 5 条），非直接读任务栏；读数改为相对变化（3→1、2→1、1→0）判定，结论不受口径影响。
3. 本机 `%APPDATA%\SunMoonLink\config.json` 已还原到测试前口径（`rd.statHz=1`、`statFields.latency=false`、`rd.dispMode="窗口"`）；无残留测试开关。
4. 测试过程中一次误点（关独立窗前未切前台导致真实鼠标点到主窗画面）在远端 I 上弹出了「文件传输(仅UI)」窗口，属远端主机界面状态，与客户端代码无关；不影响本卡验收读数。
5. `core/build/Release/smcore.exe` 等构建产物按 .gitignore 不入库；core 原始日志 `stream-ui.tab*.log` 被 `*.log` 忽略未入库（本地 `docs/0.11-evidence/card10/logs/` 下无副本，关键行已切进 `logs/acc*.txt`）。
6. 截图 66MB 中只把每项主证截图入库（见 `screens/.gitignore` 白名单，共 21 张），其余过程截图保留在本地 `docs/0.11-evidence/card10/screens/` 未入库。
7. 卡 9 遗留的「拖回手势真机演练」本卡已补验通过（验收 7）。
