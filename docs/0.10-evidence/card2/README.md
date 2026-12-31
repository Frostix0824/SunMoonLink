# SunMoonLink 老包 v0.10 · 卡 2/8 · 第 4 条：串流画面只留一个居中提示框

日期：2026-12-31
仓库：`D:\dev\SunMoonLink`（main 分支）

## 1. 改动文件清单

仅动客户端仓；主机仓 `D:\dev_fork\Sunshine-Foundation` 未碰；`core/src/smcore_main.cpp` 未动（10 秒统计口径 `10000` 一字节未改），未新增 1 秒统计；版本号文件 `package.json` / `installer/host-setup.ps1` 未动；未出包、未打 tag、未 push。

源码改动（`git diff --numstat`）：

| 文件 | 增 | 删 |
|---|---:|---:|
| `app/chrome.html` | 54 | 29 |
| `app/index.html` | 255 | 252 |
| `main/index.js` | 115 | 10 |
| `main/preload.js` | 13 | 0 |

另：`core/third_party/moonlight-common-c` 是进卡前的既存未提交改动（子模块指针 M，0/0），本卡未 add、未提交、未还原。

本卡同时新增证据文件：`docs/0.10-evidence/card2/`（本 README、`screens/`、`logs/`、`scripts/`）。`docs/0.10-定位清单.md` 为卡 1 遗留的未跟踪文件，本卡未改未提交。

## 2. 本卡实现落点

### 2.1 中央提示框（唯一提示出口）

- 载体：`chromeWin`（`main/index.js:2687` `ensureChromeWindow()`，加载 `app/chrome.html`）。
- 中央框节点与样式：`app/chrome.html:51-65` `.cprompt`、`app/chrome.html:84` `<div class="cprompt" id="cprompt">`；深色半透明圆角底、白字、居中、`max-width:80%`、可多行；`#cpromptRetry` 重试按钮在 `.has-btn` 时显示（`app/chrome.html:60-65`）。
- 框内文案组装：`app/index.html:4984` `currentPrompt()`；连接态优先于操作提示；出首帧判定用现有字段 **`s.status.ready`**（来自主进程 `render:status`，`tabHasFirstFrame()` 在 `app/index.html:4979`，判定 `s.status && s.status.ready === true`）。
- 生命周期：只要本会话未出过真实首帧，框一直显示；`status.ready === true` 立即清连接态（重连过程中 `onReconnectEvent` 把状态打回未就绪，框重新出现）。
- 统一出口：`syncChrome()` 经 `window.sunmoon.chrome.sync` → 主进程 `chrome:sync`；`app/index.html:3305` 加 `IS_MENU_WIN` 早退，禁止菜单窗用自身陈旧状态覆盖浮层窗。
- 贴画面矩形：主进程 `chromeSlotBounds()` `main/index.js:2754`，`chrome:sync` 的 `posMode === 'slot'` 分支 `main/index.js:2806`；几何直接复用渲染层 `render:rect` 下发的同一份 `rectOfEl` 矩形（`main/index.js:3850` 的 `render:rect` 把 `payload.rect / payload.dpr` 存入 `chromeSlots`，`app/index.html:3304` 的 `syncChrome` 用 `slotCss = rectOfEl(el)/dpr`），未另造几何；窗口模式与无边框全屏都走这条分支。
- 鼠标：`setIgnoreMouseEvents(true,{forward:true})` 保持框外穿透；可点小件白名单 `HOT_SPOT = '.fstat, .rball, .rbmenu, #cpromptRetry'`（`app/chrome.html:212`）与 `hitHot()`；窗口模式下 forward mousemove 会丢，主进程 `ensureChromeWindow` 内 50ms 轮询光标 `screen.getCursorScreenPoint()` → `chrome:cursor-pos`（`main/index.js:2727-2735`，preload `main/preload.js:266`），`app/chrome.html:228-232` 用 `elementFromPoint` 走同一白名单命中，仍只放开小件；重试 click 在 `app/chrome.html:243-249`，先 `disabled=true` 再 `chrome:prompt-action` → 主进程 `main/index.js:2846` → 渲染层 `onPromptAction` → 原 `videoReconnect()`。
- 层级：`menu:open` 后调用 `raiseMenuAboveChrome()`（`main/index.js:2780`、`2893`），菜单窗压在提示框之上。

### 2.2 删除项

- 删 `app/index.html` 旧底部连接条 DOM `#videoReconnectNotice`/`#videoReconnectNoticeText`/`#videoReconnectNoticeSub` 与 `.vnotice` 样式；删 `setLinkNotice` / `paintLinkNotice` 及相关调用点；全仓已无 `#videoReconnectNotice`，无 `display:none` 兜底。
- 删右下角独立重试按钮 DOM `#videoReconnect` / `#videoReconnectCancel`、`updateReconnectFoot`、`reconnectBtn`/`reconnectCancelBtn`、data-act 的 `reconnectvideo`/`reconnectcancel` 分支；底层 `videoReconnect()` / `videoReconnectCancel()` 保留供框内按钮复用；旧 `.vcard-foot` 不再占位。
- 删旧常驻 `#lockHint` 与 `app/chrome.html` 的 `#clockhint`/`.cnotice`/`#cnotice`（整段删除，非隐藏）。
- 删卡片底部常驻灰字 `.vnote`（「同时串流多台设备会共享带宽，可能卡顿」）及 `devs.size>1` 显隐逻辑。

### 2.3 操作提示与多台掉帧提示

- 操作提示：锁定/释放鼠标与旧的 `lockHintPaint` / `clockhint` 均改走中央框 `cpTransientShow()`；`CPROMPT_HOLD_MS = 3000`、`CPROMPT_FADE_MS = 350`（`app/index.html:4930-4931`，淡出 350ms ≤ 400ms）；同一句连续触发重置计时，单框不叠加。键位从 `HOTKEYS.keyRelease[1]` 取（`app/index.html:4739,4741`，默认 `Ctrl + Alt + Enter`），不再写死。非会话页普通 toast 未改。
- 多台同时串流且真掉帧：`bandWarnCheck(s)`（`app/index.html:5016`），只在「≥2 路 `status.ready === true` 且分属不同 `tab.dev`」时判定；只读 core VSTAT 已有字段 `fr / lost / queuePeak`（`main/index.js` VSTAT 解析、`core/src/smcore_main.cpp` 的 `dec= / lost= / mx=` 对应）；
  - `BANDWARN_LOST_RATIO = 0.01`（`app/index.html:4936`）：最近一个 10 秒窗口丢帧率 `lost / (fr + lost) > 0.01`；
  - `BANDWARN_QUEUE_PEAK = 8`（`app/index.html:4937`）：该窗口解码队列峰值 `queuePeak > 8`；
  - `BANDWARN_MAX_PER_SESSION = 3`（`app/index.html:4938`）：同一次会话最多提示 3 次，按 VSTAT `at` 窗口去重；文案「多台同时串流，带宽吃紧」，3 秒淡出；没真掉帧一个字都不显示。

## 3. 8 项验收逐项结论

环境：Windows 11 真机 FROSTIX（控制端）→ 被控端 A（192.168.31.178，2560x1440@180），dev Electron 加载最终源码（19:03:28 重启，含 19:03 的 `IS_MENU_WIN` 守卫），截图在 `docs/0.10-evidence/card2/screens/`。

| # | 结论 | 证据 / 读数 |
|---|---|---|
| 1 | **通过**（窗口） | 连接中 `C2_16_window_connect.png`（`正在连接…`，框居中，底部/右下空白）；重连中 `C2_02_reconnect.png`（`网络连接中断，正在重连（第 1/5 次）` 居中；19:10:54.968 `自动重连启动` → 19:10:57.460 成功）；失败 `C2_04_fail_before.png`（`主机已离线，请稍后重试` + 重试按钮，19:06:04 终态日志）；另 `C2_03_recovered.png` 为重连成功后的短时「已恢复」；均仅在中央框内出现，无底部条/右下按钮。全屏连接中 `C2_13_full_connect.png`。 |
| 2 | **通过**（窗口 + 全屏） | 窗口最终代码：`C2_16_window_connect.png` 19:15:04.131 → `C2_17_window_frame.png` 19:15:04.952（间隔 0.821s ≤ 2s），第二张远程画面已出且无框；旧一轮连续抓屏 `C2_01_window_002.png` 18:51:04.529 → `C2_01_window_008.png` 18:51:05.623（1.094s）亦可复核。全屏：`C2_13_full_connect.png` 19:11:58.008 → `C2_14_full_frame.png` 19:11:59.002（0.994s ≤ 2s），第二张无框；`status.ready` 轮询：连接中 `ready:false` / `prompt:{正在连接…}` → 出帧 `ready:true` / `prompt:null`。 |
| 3 | **通过** | 失败态 `C2_04_fail_before.png`（`VIDEO.linkFail=[1,"主机已离线，请稍后重试"]`，`prompt.btn='retry'`, `btnDisabled:false`）；真实鼠标点击重试按钮 screen (1101,846)，点击后 220ms 截 `C2_05_fail_after.png`：`prompt={text:"正在连接…", btnDisabled:true}`、`VIDEO.linkBusy=[1]`、`linkFail=[]`；主进程日志 19:10:24.061 `render:mount 拉起 key=tab1 pid=30728 --host 192.168.31.178 ...`（见 `logs/app-log-snippet.txt`），4 秒后 `status.ready:true`、prompt null。`chrome:hover` 轮询命中生效，框内按钮不穿透。 |
| 4 | **通过** | 按 Ctrl+Alt+Enter 释放：`C2_06_release_0s.png`（19:13:09.965，中央框「鼠标已释放（智能档）· 再按 Ctrl + Alt + Enter 或点击画面恢复」）→ `C2_07_release_35s.png`（19:13:13.357，`prompt:null`、`cpTransient.text:''`、无框）；再按恢复：`C2_08_lock_0s.png`（19:13:32.128，中央框「鼠标已恢复（智能档）」）→ `C2_09_lock_35s.png`（19:13:35.639，`prompt:null`、无框）。常量 `CPROMPT_HOLD_MS=3000`、`CPROMPT_FADE_MS=350`。 |
| 5 | **部分通过 / 后半未验证** | 灰字删除：静态校验 `document.querySelectorAll('.vnote,#videoBandNote').length = 0`、`document.body.innerText.indexOf('共享带宽') = -1`，`C2_15_window_live_no_note.png` 窗口实时画面（含中央与底部）无「共享带宽」字样；全仓 grep 无旧 `#videoReconnectNotice`/`#lockHint`/`#clockhint` 节点。**后半未验证（环境/产品限制）**：当前客户端 `app/index.html:4844-4865 autoMountSoon()` 同一时刻只保留一路会话，会 `videoUnmount` 其他标签页；本环境只有 A 机可被控，无法产生 ≥2 路 `status.ready === true` 且不同设备的同时会话，因此无法真机制造「多台同时串 + 高动态视频 + 低码率」的 `lost>0 / queuePeak>8` 并截到该提示；阈值代码与单会话去重已按上文落盘，待多会话能力或可同时连两台主机时补验（已记 backlog）。当前单路实测 `frames={fr:615,lost:0,queuePeak:1}`，无任何带宽提示。 |
| 6 | **通过** | `C2_10_pass_click_before.png`（提示框显示中）→ 在框外画面区域 screen (700,1080) 真实鼠标点击 → `C2_11_pass_click_after.png`（被控端 A 的开始菜单打开，提示框仍在）；同时 `hud.mouse/keyboard` 由 false→true，证明框外点击穿透到远端、框内重试不被穿透（第 3 项点击重试成功）。 |
| 7 | **通过**（全屏 + 窗口均测连接中→出帧；框在画面正中） | 全屏（`无边框全屏`）：可见区域 0,0,2560x1440，`#cprompt` box `x=1216.9,y=667.3,w=126.2,h=105.4` → 中心 (1280,720) = 画面正中；`C2_13_full_connect.png` / `C2_14_full_frame.png`。窗口模式：画面槽 rect screen `501,493,1200x672`，框中心 (1101,829)；`C2_16_window_connect.png` / `C2_17_window_frame.png`。全屏已用 `setDispMode('窗口')` 退回窗口模式。 |
| 8 | **通过** | `C2_12_menu_above_prompt.png`：menuWin（外设→手柄面板，screen x=842,y=411,w=611,h=356）打开时，中央框「菜单压框验证提示」在下方被菜单底边压住（菜单面板盖住提示框上缘，提示框文字从菜单下露出），且主进程 `menu:open` 调用了 `raiseMenuAboveChrome()`；证明 menuWin 在提示框之上（本卡未改菜单任何行为/定位）。 |

## 4. 回交项摘要

- 只动客户端仓（4 个源码文件 + 本卡证据目录）；未动 `core/` 源码；`core/third_party/moonlight-common-c` 既存子模块 M 原样保留未提交。
- 中央框落点：`chromeWin` / `app/chrome.html` `#cprompt`；贴画面矩形定位在 `main/index.js:2754`（`chromeSlotBounds`）与 `2806`（`chrome:sync` `posMode==='slot'`）、几何来自 `render:rect` `main/index.js:3850` 与 `syncChrome` `app/index.html:3305`；首帧字段 `s.status.ready`（`tabHasFirstFrame` `app/index.html:4979`）。
- 掉帧阈值：`BANDWARN_LOST_RATIO=0.01`（10 秒窗口 `lost/(fr+lost)>1%`）、`BANDWARN_QUEUE_PEAK=8`（`queuePeak>8`）、`BANDWARN_MAX_PER_SESSION=3`（`app/index.html:4936-4938`）；单会话最多提示 3 次。
- 本地提交（`0.10-A:` 前缀）：提交结果与本轮 commit 短哈希见回交消息；提交后 `git status` 只剩既存 `core/third_party/moonlight-common-c` 子模块 M 与卡 1 遗留未跟踪 `docs/0.10-定位清单.md`。

## 5. Backlog（本卡发现但不许改）

1. **多会话能力缺失导致「多台同时串流，带宽吃紧」实际不可达**：`app/index.html:4844-4865 autoMountSoon()` 切当前标签时强制 `videoUnmount` 其他标签，客户端同时只允许一路会话；需在支持多路并行的版本里才能真机验收第 5 项后半（当前条件分支要求 ≥2 路 `status.ready===true` 且不同 `device`）。
2. **取证环境里 chromeWin 隐藏→showInactive 后偶发 `document.visibilityState=hidden` / 画面不重绘**：窗口模式下主窗被临时置顶（取证脚本 `bring_app.ps1` 用 Win32 TOPMOST）时，旧提示文案可能停留在最后一帧；本次取证用「隐藏再显示一次」的脚本兜底，正常桌面（主窗不临时置顶）未复现；按卡 6/7 禁改置顶/前台逻辑，记 backlog 供后续检查 `showInactive` 后强制 invalidate/重绘。
3. **菜单窗 `index.html?menu=1` 仍是同源整页实例**：本卡只在 `syncChrome()` 增加 `IS_MENU_WIN` 早退避免它用陈旧状态驱动 `chromeWin`；菜单窗自身的完整初始化/冗余逻辑未动（卡 5 范围），记 backlog。
4. **「鼠标已锁定」提示文案的触发边沿**：从已释放按回锁定当前显示的是「鼠标已恢复（智能档）」，`鼠标已锁定 · 按 … 释放` 分支仍保留待其它模式/状态边沿触发；不改口径记 backlog 供确认。
