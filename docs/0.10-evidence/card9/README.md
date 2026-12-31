# SunMoonLink 老包 v0.10 · 卡 9/10 回交 —— 置顶判据改为「前台 HWND 归属本进程」

- 基线：`main`，HEAD = `e1a8627`；本卡只修 B28 一条。
- 测试机：FROSTIX（控制端，2560×1440）真全屏串流 → A 机 `PC-20260803HECV`（192.168.31.178）。
- 证据目录：`docs/0.10-evidence/card9/`（`logs/` 24 个读数与日志、`screens/` 14 张截图、`scripts/` 18 个脚本）。

## 1. 判据最终形态

- **前台 HWND 来源**：`core/src/smcore_main.cpp` 新增 `ForegroundWatchLoop()`（`g_quit` 后起 detached 线程，仅串流路径）。循环内每 `Sleep(10)` 调一次 `GetForegroundWindow()`，**只在 HWND 变化时** `printf("FG hwnd=0x%08llX\n")` + `fflush(stdout)`（含首拍哨兵保证先报一次）。节拍 10ms，满足 ≤200ms。
- **主进程比对**：`main/index.js` stdout 行循环新增 `/^FG hwnd=0x([0-9A-Fa-f]+)$/` 解析 → `onCoreForegroundHwnd()` 转 BigInt 去重 → 与 `mainWindow`、`menuWin`、`chromeWin` 三个窗的 `BigInt(hwndToHex(w.getNativeWindowHandle()))` 逐一比对（`ownHwndTagOf()`）：
  - 命中任一 → `ours`（tag=`main` / `menu` / `chrome`）；
  - 一个都不命中 → 真切到别人家 → `away`（tag=`other`），沿用卡7 的「blur 里同步做 + 先摘 menuWin owner 再降级（`menuDetach`）」两条，未回退；
  - 前台 HWND=0（短暂为空）→ `hold`，不算别人家、不翻转，只由 `trigger=fg` 打一行 `TOPMOST hold ...`；
  - 尚未收到 FG 行（未串流 / 老 core）→ 退回卡7 的 `BrowserWindow.getFocusedWindow()` 判据（null→away）。
- **节拍/触发**：FG 行随变化实时触发（查询 10ms）；保留卡7 的 blur 当场同步判 + 90ms 复核、focus 立即复核、500ms 兜底巡检（仅在需要时查）；会话结束（`stopSession`/core `exit` 致 `sessions.size===0`、主窗 `closed`）调用 `resetTopmostFgFact()` 清 FG 事实。
- **双保险**：自家窗口鼠标按下立即判一次，复用既有输入事件通道，未新造通道：core 既有 `uipage down`、`uifocus down`、`UIMENU down` 三行 + 既有 IPC `chrome:prompt-action`/`chrome:ball-click`/`chrome:ball-pick`/`chrome:stat-menu`/`menu:action`/`menu:control`，统一走 `noteOwnWindowInput(tag)` → `refreshTopmostByForeground('owninput:<tag>')`。这里只提前触发判定，判据严格用前台 HWND 事实，不做证明覆盖。
- **翻转日志格式**（`[render]` 行，每次翻转/每次 FG 变化各一行）：
  `TOPMOST verdict=ours|away trigger=<fg|blur|focus:main|patrol|owninput:*> fg=<main|menu|chrome|other|none> fgHwnd=0x........ state=<prev>-><next> menuVis=0|1 chromeVis=0|1 chromeTop=0|1 mainTop=0|1 actions=<...>`
  - `hold` 行：`TOPMOST hold trigger=fg fgHwnd=0x0 verdict=hold state=..->.. (前台为空不算别人家)`。
  - 巡检/owninput 仅在状态翻转或真的动了窗口时留日志；fg 每次事实变化都留一行。
- **是否动 `core\src`**：动了，仅 `core/src/smcore_main.cpp`（+20 行）。`main/index.js` 为另一改动文件；未碰主机仓、`core/third_party/moonlight-common-c`、版本号、统计口径，未出包/打 tag/push。

## 2. 三条状态机路径（各自触发）

| 路径 | 触发 | 动作 |
|---|---|---|
| `ours→away` | `trigger=fg`：core 报到前台 HWND 变为非自有窗口（实测 Notepad `0x2601AA`、任务管理器 `0x520EE0`）；另 blur/focus/patrol/owninput 若按同一事实判为 other 也会同步降级 | `menuDetach=1+menuTopmost=0+chromeTopmost=0`（先摘 menuWin owner 再降级，chromeWin 只撤置顶不 hide） |
| `away→ours` | `trigger=fg`：前台 HWND 变回 main `0x280D36` / menu `0x230CE0` / chrome；或 focus:main、uifocus/uipage 等自家输入触发同事实判定 | `menuAttach=1+menuTopmost=1+chromeTopmost=1+chromeResync=1`（置顶恢复、chrome 重 sync） |
| `ours→ours` | FG 在主窗 ↔ 菜单窗间切换（均为自有 HWND）、blur/focus/blur-recheck、patrol、owninput 复核 | `actions=none`，不动窗；仅 fg 变化按事实留读数，quiet 触发不刷屏 |

## 3. 八项验收（三态 + 证据）

| # | 项目 | 结果 | 证据 |
|---|---|---|---|
| 1 | 【主项】真全屏 Esc 关菜单 → 200ms 内再点悬浮球开菜单 | **通过** | `logs/p9a_item1_result.json`；`screens/card9_01_fullscreen_enter.png`、`card9_01_menu_reopened.png`、`card9_01_menu_reopened_after_hold.png`；`logs/card9_01_menu_open_zorder.txt`、`card9_01_menu_reopened_zorder.txt`。时间线：Esc 15:33:23.034 → 点悬浮球 15:33:23.198（间隔 **164ms**）→ 点画质项 15:33:23.871 → 菜单出现 15:33:24.050（179ms）→ 菜单保持可见 **1535ms**（10 拍均为 menu/quality，无自动收起）；全屏状态栏 `display=flex` rect `449,14,291,32`、悬浮球 `rball show`、fps 62；日志无 TOPMOST away/翻转（前台 HWND 全程主窗 `0x280D36`，Esc 关菜单未产生 null/away）。 |
| 2 | 全屏菜单开着点画面（不到远端）→ 立刻再开菜单 | **通过** | `logs/p9b_items2to5_result.json` item2；`screens/card9_02_gate_click_reopen_menu.png`；`logs/card9_02_reopen_zorder.txt`。点画面(1282,721) 菜单关（`UIMENU down`、`MENUGATE off`）；200ms 后再点悬浮球+画质，菜单出现 182ms 且保持可见；A 机点击计数 `5→5→5` 未增；日志无 away。 |
| 3 | 【不许回退】真全屏切 Notepad / 任务管理器，≤200ms 全部窗口降到其下 | **通过** | `screens/card9_03a_away_notepad.png`、`card9_03b_away_taskmgr.png`；`logs/card9_03a_notepad_away_zorder.txt`、`card9_03b_taskmgr_away_zorder.txt`；p9b item3a/3b。Notepad `0x2601AA`：`fgmeasure` `dtFromSet=3ms`、`logLag=-4ms`，日志 15:34:49.450Z `verdict=away trigger=fg fg=other fgHwnd=0x2601AA state=ours->away actions=menuDetach=1+menuTopmost=0+chromeTopmost=0`，z-order Notepad 在 chrome/picture/main 之上（z03 vs z04/05/06，top=0）。任务管理器 `0x520EE0`：`dtFromSet=3ms`、`logLag=-8ms`，日志 15:35:02.441Z 同类 away 行，z-order 通过。 |
| 4 | 切回主窗：置顶恢复、全屏状态栏与悬浮球完整、菜单能再打开 | **通过** | p9b item4a/4b；`screens/card9_04a_restored_fullscreen.png`、`card9_04a_menu_reopen.png`、`card9_04b_restored_fullscreen.png`；`logs/card9_04a_restored_zorder.txt`、`card9_04b_restored_zorder.txt`、`card9_04a_reopen_zorder.txt`。真点画面切回：`verdict=ours trigger=fg fg=main fgHwnd=0x280D36 state=away->ours actions=menuAttach=1+menuTopmost=1+chromeTopmost=1+chromeResync=1`；状态栏/悬浮球在（fps 62、`statDisp=flex`、`rball show`），菜单再开成功（menu=quality，mwk=menu）。Notepad/任务管理器各测一轮均恢复。 |
| 5 | 主窗 ↔ 菜单窗来回点 5 次不误撤 | **通过** | p9b item5；`logs/card9_05_iter1..5_menu_open_zorder.txt`。5 轮菜单均正常开/关，`awayCount=0`；每轮 8~9 条 verdict 全为 `verdict=ours state=ours->ours actions=none`；FG hwnd 在 main `0x280D36` ↔ menu `0x230CE0` 间切换，均判 ours。 |
| 6 | 串流全程不重连、不冻结 | **通过** | `logs/t07_session_timeline.txt`、`logs/core_fg_lines.txt`；p9a/p9b/p9c。主会话自 15:33:01.033 mount(tab1) pid=29996（line 92858）起 137 行时间线仅 1 条 mount，无 stop/exited/auto-reconnect；smcore pid 29996 全程存活；5 拍 chrome fps 62/62/64/64/64，cTime 00:03:40→00:03:41 连续；项1~6 全程同一会话。注：后续项7 回归按设计调用 `videoReconnect()` 注入重挂 2 次（pid 29996→2412→30008），属回归注入、与项6 主会话无关。 |
| 7 | 回归快验（卡2/卡4/卡5/卡6 各一项） | **通过** | 卡2：`logs/p9d_connecting_result.json` 真 `videoReconnect` 后 chrome `#cprompt` class `cprompt show conn has-btn`、文案「正在连接…｜重试」、rect [1217,667,126,105]、重试按钮禁用，`screens/card9_02_connecting_prompt.png`，约后恢复 pid→30008；失败态经既有 `VIDEO.linkFail` 注入「主机已离线，请稍后重试」+ 重试可用 rect [1171,667,219,105]，`screens/card9_02_failed_prompt.png`，`logs/p9c_reg_result.json`（清除后 show=false）。卡4：p9c 右键状态栏打开 `mwk=stat`，`MENUOPEN type=rect win=448,51,348,492`，内容状态栏面板，`screens/card9_04_stat_panel.png`、`logs/card9_04_stat_panel_zorder.txt`。卡5：p9c `UIMENU down` + `MENUGATE on=0` 点画面收菜单成功（另项2 含 A 计数）。卡6：p9c `MENUOPEN ok=1 type=anchor win=1134,126,378,231 union=1135,127,376,229 anchor=1135,89,80,32 vp=0,0,2560,1440 vflip=below`；slot `{0,0,2560,1440}`、inner 2560x1440、screen -8,0、chrome sx=0 sy=0；`screens/card9_06_menu_anchor.png`、`logs/card9_06_menu_anchor_zorder.txt`。 |
| 8 | 动了 core：新 smcore.exe 字节数/SHA256/时间戳/构建命令 + 真机新产物日志 | **通过** | 新产物 `D:\dev\SunMoonLink\core\build\Release\smcore.exe`：**1,374,720 字节**；SHA256 **`4C4BCC198621F2DCFE957FDC75D5F7156E4C5551CFE036A4489DBF1F135B7453`**；时间戳 **2026-12-31 23:25:51 (+08:00)**；构建命令：`& "C:\dev\cmake\bin\cmake.exe" --build D:\dev\SunMoonLink\core\build --config Release --target smcore`。真机日志：`logs/core_stdout_excerpt.txt` 含 `FG hwnd=0x00280D36`，`logs/core_fg_lines.txt` 记录本会话全部 15 条 `FG hwnd=` 行（smcore pid 29996）。 |

## 4. 新 smcore.exe

- 路径：`D:\dev\SunMoonLink\core\build\Release\smcore.exe`
- 字节数：1,374,720
- SHA256：`4C4BCC198621F2DCFE957FDC75D5F7156E4C5551CFE036A4489DBF1F135B7453`
- 时间戳：2026-12-31 23:25:51
- 构建命令：`& "C:\dev\cmake\bin\cmake.exe" --build D:\dev\SunMoonLink\core\build --config Release --target smcore`
- 真机日志证明：`logs/core_stdout_excerpt.txt` 中 `FG hwnd=0x00280D36`；`logs/core_fg_lines.txt`。

## 5. 提交与工作区

- 本地 commit：`（见最终回交消息）`，message 前缀 `0.10-H:`，包含 `main/index.js`、`core/src/smcore_main.cpp`、`docs/0.10-evidence/card9/`。
- 未还原、未提交的既存项：`core/third_party/moonlight-common-c`（既存脏子模块）、`docs/0.10-evidence/card5/logs/electron_stdout.txt`（既存 M）、未跟踪 `docs/0.10-evidence/card3`、`card6`、`docs/0.10-定位清单.md`（均原样保留）。

## 6. Backlog 变更

- **销项**：`B28`（全屏 Esc 关菜单后前台短暂为空被误判 away、再开菜单约 50ms 被自动收起）已修复并销掉。
- **其余 27 条不变**：`B01`~`B27` 原样保留，清单见 `docs/0.10-evidence/card9/backlog_after_card9.md`（由卡8 汇总机械剔除 B28 行，其余逐条未改）。
