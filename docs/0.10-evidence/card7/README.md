# SunMoonLink 老包 v0.10 卡 7/8 证据：第 9 条 现象一「切到别人家就不许赖在最上层」

基线：分支 `main`，基线 HEAD `ddc43e7`（卡 1 e2f48b8 / 卡 2 724c69d / 卡 3 095c30e / 卡 4 aa76470 / 卡 5 a37d050 / 卡 6 ddc43e7）。
真机环境：N 机 FROSTIX（控制端，dev Electron `node_modules\electron\dist\electron.exe . --remote-debugging-port=9333`，主窗 2560×1440 屏、缩放 100%），A 机 PC-20260803HECV（被控端，192.168.31.178，本次会话 `mount(tab1)` 于 14:23:05.238，pid 4868，全程只这一次挂载）。
证据目录：`logs/` 读数与日志、`screens/` 截图、`scripts/` 复现脚本（`ztest*` 为诊断用 Electron 小程序，非产品代码）。

---

## 一、改动文件清单与行数增减

| 文件 | 增 | 删 | 说明 |
|---|---:|---:|---|
| `main/index.js` | 218 | 15 | 卡 7 统一置顶判据（`refreshTopmostByForeground` 等，见下）；删掉旧 `mainWindow.on('blur'/'focus')` 里「焦点在菜单窗就跳过」那段；`chrome:sync` 拆成 `applyChromeSync` 并记最近载荷供恢复时重下 |
| **合计** | **218** | **15** | 只动 `main/`，`app/` 未改 |

- 是否动 `core/`：**否**（`git status` 里 `core/third_party/moonlight-common-c` 是既存脏子模块，未碰）。
- 是否碰 `core/third_party/moonlight-common-c`：**否**。
- 是否把 card5 的 `docs/0.10-evidence/card5/logs/electron_stdout.txt` 带进提交：**否**（只 `git add main/index.js docs/0.10-evidence/card7`，未还原它）。
- 是否改版本号 / 主机仓 / push / tag / 出包：**否**。未新造第三个置顶窗（仍只有 menuWin + chromeWin 两个浮层窗）。

## 二、统一判据的最终形态（`main/index.js:189-375`）

- **唯一入口**：`refreshTopmostByForeground(trigger)`（`main/index.js:230`）。
- **判据（只读 Electron 事实）**：`BrowserWindow.getFocusedWindow()`；
  - 返回 `null` → 前台已不在我们这边 → `away`；
  - 返回 `mainWindow` 或 `menuWin` → `ours`（`main` / `menu`）；
  - `chromeWin` 是 `focusable:false`，永远不会成为前台窗，只跟判定结果降级/恢复（不在 `ours` 判定里）。
- **事件驱动**：`hookTopmostWatch(win, tag)`（`:343`）给所有可聚焦自有窗挂同一条处理：`blur → onOwnWindowBlur(tag)`（`:331`）、`focus → refreshTopmostByForeground('focus:'+tag)`。
  - 挂载点：`menuWin` 在 `ensureMenuWindow()`（`:2566` 附近 `hookTopmostWatch(menuWin,'menu')`）；`mainWindow` 在 `createMainWindow()`（`:2678` 附近 `hookTopmostWatch(mainWindow,'main')` + `:2679` `startTopmostPatrol()`）。
  - **blur 短延迟**：`TOPMOST_BLUR_RECHECK_MS = 90`（`:201`）。`onOwnWindowBlur` 先写 `TOPMOST blur win=… recheck=90ms`，**在 blur 回调里同步**判一次并让位，再起 90ms 定时器做一次 `blur-recheck:<tag>` 复核（兜焦点悬空/抖动）。同步而不是延迟降级的原因见「五、为什么必须同步」。
  - 主窗↔菜单窗互点时：`blur` 判出来 `fg=menu` 或 `fg=main` → `ours`，`actions=none`，不动手。
- **兜底巡检**：`startTopmostPatrol()`（`:359`），`TOPMOST_PATROL_MS = 500`（`:202`）；早退条件 `topmostWatchNeeded()`（`:351`）：只有「`topmostOwnedNow===false`（已让位待恢复）/ `menuWin` 可见 / `chromeWin` 可见」之一成立才查，其余时刻直接 `return`；`patrol` 只在判定翻转或真动了窗时才写一行 `TOPMOST verdict=… trigger=patrol … patrolTicks=N`（不刷日志）。
- **定时器清理**：`stopTopmostWatch()`（`:371`，清 blur 复核 timeout 与巡检 interval）在 ① `mainWindow.on('closed')`（`:2633` 附近）、② `before-quit`（`:5805` 附近）、③ `will-quit`（`:5832` 附近）、④ 巡检自己发现主窗已不在时（`startTopmostPatrol` 回调首行）都会清；`closed` 里还复位 `topmostOwnedNow=true`、`mainTopmostBeforeYield=null`、`menuDetachedForYield=false`。
- **状态量**：`topmostOwnedNow`（最近一次判定）、`topmostBlurTimer`、`topmostPatrolTimer`、`topmostPatrolTicks`、`mainTopmostBeforeYield`（让位前记下主窗原本是否置顶，回到我们手里时按原样恢复）、`topmostRestoring`（恢复 chrome 重 sync 时防重入）、`resyncChromeAfterRestore`（在 `registerIpc` 里赋值为「拿最近一次 `chrome:sync` 载荷再 `applyChromeSync` 一遍」，`:3036`，`applyChromeSync` 在 `:3043`，载荷 `lastChromeSyncPayload` 记在 `:3092` 附近）、`menuDetachedForYield`（让位时是否把 menuWin 从主窗 owner 上摘下过）。

## 三、来源 ①（焦点在菜单窗就没有下文）删了哪几行、改成什么

- 删：`createMainWindow()` 里旧的两段（原基线 `main/index.js:2482-2494` 一带，diff `-` 共 11 行）：
  - `mainWindow.on('blur', () => { if (!menuWin || 销毁 || 不可见) return; if (BrowserWindow.getFocusedWindow() === menuWin) return; /* 点菜单窗导致的失焦，保持置顶 */ try { menuWin.setAlwaysOnTop(false); } catch {} });`
  - `mainWindow.on('focus', () => { if (!menuWin || 销毁 || 不可见) return; try { menuWin.setAlwaysOnTop(true,'screen-saver'); } catch {} });`
  - 连同两行旧注释。
- 改：整个删掉，改由 `hookTopmostWatch(mainWindow,'main')` + `hookTopmostWatch(menuWin,'menu')` 挂到 `refreshTopmostByForeground`。
- 效果：点菜单那一下（焦点进 menuWin）→ `blur:main` 判 `fg=menu` `ours` `actions=none`（保持置顶）；焦点从 menuWin 转到别人家 → `blur:menu` 判 `fg=none` `away`，走既有 `hideMenuWindow()` 收起 + 给主窗发既有 `render:menu-blur` 清菜单态/复位菜单闸，没有新造隐藏路径。
- 另注：`ensureMenuWindow()` 里两处旧注释（「由 mainWindow blur 临时 setAlwaysOnTop(false)」「createMainWindow 里 blur/focus 那一套」）同步改成指向新判据。

## 四、来源 ②（chromeWin 全屏浮层切走没人管）降级 / 恢复

- **降级**（`refreshTopmostByForeground` away 分支，`main/index.js:302-307`）：
  `if (chromeWin.isAlwaysOnTop()) { chromeWin.setAlwaysOnTop(false); actions.push('chromeTopmost=0'); }`
  只取消置顶、**保留可见**（不 hide、不动透明度/圆角/阴影/形状/尺寸），不碰串流。
- **恢复**（同函数 ours 分支，`:259-272`）：
  1. `if (!chromeWin.isAlwaysOnTop()) { chromeWin.setAlwaysOnTop(true,'screen-saver'); actions.push('chromeTopmost=1'); }`
  2. `prev === false`（刚从 away 回来）时 `resyncChromeAfterRestore()` 用最近一次 `chrome:sync` 载荷再 `applyChromeSync` 一遍（`actions` 记 `chromeResync=1`；外面套 `topmostRestoring` 防重入）——状态栏、悬浮球、中央提示框照当前状态重下。
- **让位附带**：away 时若 `menuWin` 仍置顶，先 `menuWin.setParentWindow(null)` 摘 owner（记 `menuDetachedForYield`，actions 记 `menuDetach=1`）再 `setAlwaysOnTop(false)`；回到 ours 时 `menuWin.setParentWindow(main)` 挂回（记 `menuAttach=1`）。原因：Windows 上对 owned 的 topmost 窗直接 `setAlwaysOnTop(false)` 会把 owner（主窗）顶到普通层最顶，反压住刚激活的第三方窗口（实测见五）。

## 五、撤 / 恢复成对清单

| 窗口 | 切走（`away`，前台不在我们手里） | 切回（`ours`，前台回来） |
|---|---|---|
| 主窗 `mainWindow` | 记下 `mainTopmostBeforeYield = isAlwaysOnTop()`（窗口模式恒 false，只记不改）；若是 true 才 `setAlwaysOnTop(false)`（记 `mainTopmost=0`） | 若 `mainTopmostBeforeYield` 非空按原值恢复（为 false 时不动，靠系统激活回最前；记 `mainTopmost=1/0` 仅在真改了才记） |
| 菜单窗 `menuWin` | 可见 → 既有 `hideMenuWindow()` 收起（记 `menuHide=1`）+ 给主窗发 `render:menu-blur`；仍置顶 → 先 `setParentWindow(null)` 摘 owner（记 `menuDetach=1`、`menuDetachedForYield=true`）再 `setAlwaysOnTop(false)`（记 `menuTopmost=0`） | 曾摘 owner 则 `setParentWindow(main)` 挂回（记 `menuAttach=1`）；`setAlwaysOnTop(true,'screen-saver')` 恢复层级（记 `menuTopmost=1`）；**不 show、不自动重开菜单**（下次打开仍正常） |
| 全屏浮层 `chromeWin` | `setAlwaysOnTop(false)`（记 `chromeTopmost=0`），**保持可见**、不动内容与样式 | `setAlwaysOnTop(true,'screen-saver')`（记 `chromeTopmost=1`）；若刚从 away 回来再 `resyncChromeAfterRestore()` 重下一遍 `chrome:sync`（记 `chromeResync=1`） |

日志行样例（`core/build/t07-render.log`，本卡新增 `TOPMOST verdict=…` 系列）：
- 切走：`TOPMOST verdict=away trigger=blur:main fg=none state=ours->away menuVis=0 chromeVis=0 chromeTop=0 mainTop=0 actions=menuHide=1+menuDetach=1+menuTopmost=0+chromeTopmost=0`
- 切回：`TOPMOST verdict=ours trigger=focus:main fg=main state=away->ours … actions=menuAttach=1+menuTopmost=1+chromeTopmost=1+chromeResync=1`

### 为什么 blur 里要同步降级（实测结论）
- Windows/Electron 45 没有 `moveBottom`/`HWND_BOTTOM`；`setAlwaysOnTop(false)`（HWND_NOTOPMOST）会把窗口放到**普通层最顶**。若在第三方窗口已激活后再降级，就会反过来压住它（第一版「90ms 延迟再降级」实测失败：点记事本后主窗/画面被顶回记事本上面）。
- 诊断实验 `scripts/ztest5/main.js` 证明：在 blur 回调里**同步**降级时，Windows 对新前台窗口的抬起发生在 blur 回调返回之后 → 最终新前台压在我们上面（ztest5 序列：`32.781 ZT_TOP@z5 Notepad@z6` → `32.889 Notepad@z5 ZT_TOP@z6`）。
- 另一次实测：away 时 `menuWin.setAlwaysOnTop(false)`（当时仍 owned 于主窗）把主窗顶到普通层最顶 → 故加「先摘 owner 再降级」。

---

## 六、8 项验收逐项结论（对应总验收第 10 项）

| # | 项 | 结论 | 证据 |
|---|---|---|---|
| 1 | 【总验收 10 · 路径1 菜单层】窗口模式开菜单 → 点别的软件 → 任何我们的窗口不再压它 | **通过** | 开菜单：`logs/01a_menu_open_zorder.txt`（菜单窗 hwnd 0x570BC4 topmost z00，fg=主窗）；点记事本 (500,260)：`logs/01b_after_click_away_zorder.txt`（fg=Notepad；z03 Notepad / z04 SunMoonLinkPicture / z05 主窗，菜单消失）、`logs/01_log.txt`（14:23:27.679 `blur win=main` → `.683 verdict=away trigger=blur:main fg=none … actions=menuHide=1+menuDetach=1+menuTopmost=0+chromeTopmost=0` → `.774 blur-recheck away actions=none`）、截图 `screens/01_desktop_after_click_away.png` |
| 2 | 【来源① 焦点先进菜单窗、再点别的软件】必须撤 | **通过** | 先点回主窗恢复（`logs/02_log.txt` 14:23:55.899 `verdict=ours trigger=focus:main … actions=menuAttach=1+menuTopmost=1+chromeTopmost=1+chromeResync=1`）→ 开画质菜单 → 点菜单标题 (750,438)：`logs/02a_focus_in_menu_zorder.txt` FOREGROUND=菜单窗 hwnd 0x570BC4；日志 14:23:57.919 `blur win=main` → `.920 verdict=ours trigger=blur:main fg=menu actions=none` + `focus:menu ours` + `.010 blur-recheck:main fg=menu ours`（证明焦点确实在菜单窗，且不撤）；再点记事本 (500,260)：`logs/02b_after_click_away_zorder.txt`（Notepad z03 压住 picture z04/主窗 z05）、`logs/02_log.txt` 14:23:58.890 `blur win=menu` → `.894 verdict=away trigger=blur:menu fg=none state=ours->away … actions=menuHide=1+menuDetach=1+menuTopmost=0+chromeTopmost=0`、截图 `screens/02_after_click_away_desktop.png` |
| 3 | 【总验收 10 · 路径2 全屏浮层】真全屏点别的软件，浮层不再压它 + 画面仍跑 | **通过** | `logs/03_04_07_readings.txt`；全屏前 z-order `logs/03a_fullscreen_before_away_zorder.txt`（z00 浮层 hwnd 0x5D0B8E topmost=1；z03 画面；z04 主窗；DISP 14:25:26.393 borderless remount=0）；把记事本挪到 (1100,0,760x420) 盖住悬浮球位后 `fgwin.ps1 -TitleMatch Notepad` 切前台 → `logs/03_log.txt` 14:25:36.352 `blur win=main` → `.354 verdict=away trigger=blur:main fg=none state=ours->away … chromeVis=1 chromeTop=0 … actions=menuDetach=1+menuTopmost=0+chromeTopmost=0`；切走后 `logs/03b_fullscreen_after_away_zorder.txt`：FOREGROUND=Notepad；z03 Notepad(topmost=0) / z04 全屏浮层(topmost=0，可见在 z06 主窗与 z05 画面之上仍是普通层) / z05 画面 / z06 主窗 → 记事本压住浮层；采样 `logs/03_series.txt`（120 拍@100ms 全程 `fg="无标题 - Notepad" Notepad@z5 SLPicture@z7 SLwin@z8` 无抖动）；截图 `screens/03a_fullscreen_overlay_before_away.png`（状态栏+悬浮球在）、`screens/03b_fullscreen_after_away.png`（记事本在最上、后面 A 机画面仍在走；裁剪 `logs/thumbs/03b.jpg`、`03b_topcrop.png`）；chrome 读数切走中 cTime=00:02:57 cFps=63 fps |
| 4 | 【回到自己窗口要恢复】主窗恢复、全屏浮层恢复且内容完整、菜单保持关闭但再点能开 | **通过** | 真鼠标点回全屏画面 (2000,1300) → `logs/04_log.txt` 14:26:25.488 `verdict=ours trigger=focus:main fg=main state=away->ours … chromeVis=1 chromeTop=1 … actions=menuAttach=1+menuTopmost=1+chromeTopmost=1+chromeResync=1`；`logs/04_restore_zorder.txt`：FOREGROUND=主窗；z00 浮层 topmost=1 回最高、z03 画面、z04 主窗、z05 Notepad；chrome DOM：`stat="fstat show" ball="rball show" cTime=00:03:35 cFps=60 fps`（状态栏/悬浮球都在，时长连续）；`S.menu === null`（菜单保持关闭）；截图 `screens/04_fullscreen_restored.png`（全屏画面+状态栏+悬浮球完整）；菜单「再点能开」见第 8 项 8a（窗口模式点画质 → `S.menu="quality"`、menuWin topmost z00） |
| 5 | 【兜底巡检真的在跑】无窗口 blur 的 away 状态也能被巡检接住 | **通过**（口径说明见下） | 已处于 away（14:24:52 已 `blur:main` 让位，fg=none）且无人再发 blur 的情况下，用脚本 `push_panel.js` 走既有入口 `openMenuWinPanel('frames',…)` 把菜单窗推出：`logs/05_log.txt` 14:24:54.440 `MENUGATE key=tab1 on=1` → `.443 MENUOPEN ok=1 type=rect win=699,312,222,122` → `.475 TOPMOST verdict=away trigger=patrol fg=none state=away->away … actions=menuHide=1 patrolTicks=107` → `.475 MENUGATE key=tab1 on=0`（32ms 后巡检下一拍接住并收起；整段无 `TOPMOST blur` 行）。away 态采样 `logs/05_series.txt`（fg=Notepad，Notepad 压画面/主窗）、`logs/05_after_zorder.txt`。**口径**：Windows 上脚本 `SetForegroundWindow` 切走时 Electron 也会收到 blur，构造不出「切走且无 blur」；故改为在 away 态无 blur 推浮层验证巡检确实在查、能动手（`patrolTicks` 计数、trigger=patrol 行可证） |
| 6 | 【不自撤】主窗↔菜单窗来回点 5 次置顶不抖 | **通过** | `logs/06_log.txt`：5 轮（每轮：点画质开菜单 → 点菜单标题进菜单窗（`blur win=main … fg=menu state=ours->ours … actions=none` + `focus:menu … actions=none` + 90ms 后 `blur-recheck:main fg=menu … actions=none`）→ 点主窗（`blur win=menu … fg=main … actions=none` + `focus:main … actions=none` + 90ms 后 `blur-recheck:menu fg=main … actions=none`）），全程 10 次焦点切换 30 条 verdict 全部 `ours`、`state=ours->ours`、`actions=none`，无一行 `away`、无 `chromeTop`/`menuTop` 变化 |
| 7 | 【串流不受影响】整轮切走切回不重连、不冻结 | **通过** | `logs/03_04_07_readings.txt`：14:23:05.238 至 14:31 全程 `core/build/t07-render.log` 里挂载相关行只有一条 `mount(tab1) hwnd=0x6D0D5E … pid=4868`（--host 192.168.31.178 --width 2560 --height 1440 --fps 180 --bitrate 10000）；没有 `stop(tab1)`/`reconnect`/`exited`/第二次 `mount`；只有三次 `DISP … remount=0`（14:25:26.393、14:27:27.359、14:31:03.890）；画面子进程 pid 4868（smcore，22:23:05 启动）结束取证时仍存活；cTime/cFps 切走前 00:02:35/64fps → 切走中 00:02:57/63fps → 切回后 00:03:35/60fps（时长连续不回 0）；截图 `screens/03a`→`03b`→`04` 画面内容连续（A 机桌面时钟 23:25→23:26） |
| 8 | 【回归】菜单再开正常、右键状态栏面板正常、中央提示框正常 | **通过** | `logs/08_note.txt`；8a 菜单：`logs/08a_menu_reopen_zorder.txt`（menuWin hwnd 0x570BC4 topmost=1 z00，rect 693,420,378×231）、`S.menu==="quality"`、截图 `screens/08a_menu_reopen.png`；8b 右键状态栏面板（全屏下右键 chrome 状态栏中心 594,30）：render 日志 14:31:11.639 `MENUGATE on=1` / `.647 MENUOPEN ok=1 type=rect win=448,51,348,492`、`logs/08b_stat_panel_zorder.txt`（z00 menuWin topmost=1 448,51,348×492；z01 全屏浮层；z04 画面）、截图 `screens/08b_stat_panel.png`（裁剪 `logs/thumbs/08b_crop.jpg`：状态栏面板内容原样：显示开关/透明度/显示字段/隐私屏/帧合并/统计刷新频率 1秒 2秒 5秒 10秒）；8c 中央提示框：CDP 调既有 `cpTransientShow('鼠标已锁定 · 按 Ctrl + Alt + Enter 释放')` → chromeWin `#cprompt` rect [460,311,280,51] display=flex（chromeWin 680,427,1200×672 → 框中心 1280,763=画面槽正中），截图 `screens/08c_center_prompt.png`（裁剪 `logs/thumbs/08c_crop.jpg`） |

> 8 项全部真机实测（N=FROSTIX 控制端 dev Electron + A 机被控端 192.168.31.178），**全部通过**，无未通过、无未验证项。第 5 项按上面口径说明措辞。

---

## 七、backlog / 已知限制

1. **Windows 焦点状态陈旧**：脚本/后台启动 Electron 后、用户还没真实点过窗口时，`BrowserWindow.getFocusedWindow()` 会陈旧地返回 `mainWindow`（`isFocused()=true`），而实际 Windows 前台是别人。此时按卡片唯一判据判 `ours`，浮层/菜单不会自动让位、巡检也不撤。用户真实点一下我们窗口后状态才一致。本卡不改判据（卡面明确「唯一判据是当前前台是不是本进程的自有窗口」，在 Electron 侧可用事实就是 `getFocusedWindow()`），记 backlog 研究是否有更可靠的 Windows 前台探测。
2. **「切走且无 blur」在 Windows 上无法用脚本构造**：脚本 `SetForegroundWindow` 切走时 Electron 同样收到 `blur`（已实测）。验收 5 改为 away 态无 blur 推浮层由巡检接住；若要端到端验证纯巡检抓「切走」，需在真机拔插/切桌面等特殊路径另找场景。
3. **窗口模式下右键 chrome 状态栏设置面板不触发**：窗口模式 chromeWin 与画面槽重合且鼠标事件穿透到画面，右键落到 cstat 上也不会触发 chrome 的 contextmenu 逻辑（实测）；8b 按既有卡 4 口径在全屏下测。若产品希望窗口模式也能右键状态栏面板需另立卡。
4. **owned topmost 窗降级会顶 owner**：Windows 上对 owned 的 topmost 窗 `setAlwaysOnTop(false)` 会把 owner（主窗）顶到普通层最顶；本卡用「让位时临时 `setParentWindow(null)` 摘 owner、回到我们手里再挂回」绕过（隐藏态摘 owner 无可见影响）。后续若再动 menuWin 的 owner/层级需注意这一点。
5. **巡检不是常驻**：`topmostWatchNeeded()` 三条件（已让位 / 菜单窗可见 / 浮层窗可见）都不成立时不查（按卡面要求「只在当前仍处于置顶/浮层可见时才查」）。即窗口模式正常状态（chrome 不可见、菜单已关、ours）下若焦点悄悄离开且没发 blur，巡检抓不到（当前实测 Windows 正常切走都会发 blur）。
6. 取证时若用 IPC 直接 `win:display-mode` 改窗口模式，页面状态不会同步（顶部条仍按全屏布局，属非产品路径）；产品 UI 的「全屏/退出全屏」本来就走页面 `setDispMode('窗口')`，无此问题。

---

## 八、提交与 git 状态

- 本地 commit（前缀 `0.10-F:`）只包含 `main/index.js` 与 `docs/0.10-evidence/card7/`；未带 `docs/0.10-evidence/card5/logs/electron_stdout.txt`（既存 M，保持原样），未动 `core/third_party/moonlight-common-c`（既存 M）。
- 提交后 `git status --porcelain` 应只剩：`M core/third_party/moonlight-common-c`、`M docs/0.10-evidence/card5/logs/electron_stdout.txt`，以及未跟踪的其他 docs（card3、card6、`docs/0.10-定位清单.md` 等既存未跟踪项）。
