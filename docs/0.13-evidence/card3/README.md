# 验收 3 · 三条判定各测一次（a 不在前台 / b 仅观看 / c 画面暂停）

- 卡面原文：a 串流窗口不在前台：控制端把记事本切到前台，按 Alt+Tab / Win，必须留在本机，被控端毫无反应。b 仅观看：Ctrl+Alt+V 进观看模式，按 Alt+Tab / Win，必须留在本机。c 画面暂停：制造“画面暂停”状态（推荐用 0.12 已验证的端口口径——在控制端阻断视频 UDP 47998–48000、保留 TCP 48010，等到日志/界面出现「画面暂停」，即 2 秒没帧），按 Alt+Tab / Win 必须留在本机；恢复视频通路后再按一次，必须恢复捕获到被控端。三条各留：状态怎么造出来的、判定日志读数、被控端是否有反应（截图或无反应说明）。
- 总体结论：**通过**（3a 通过 / 3b 通过 / 3c 通过）
- 日期：2027-01-02（UTC+8）
- 机器：FROSTIX（控制端，dev，ud_func）→ TC572（被控端，10.126.126.21，Echo 回显页）
- 说明：测试期间 FROSTIX 的 BlackBossKey 被临时挂起（否则会吞掉注入式系统键）；测后已恢复。原始 core 日志 `stream-ui.tab1.log` 会被后续 smcore 重启覆盖：3a/3b 的日志行读数取自当时会话记录（原始日志已丢失），3c 日志已做完整快照留存（`C:\sml13\ev\a3c_core_full.log`，858 行，不入提交）。

## 3a 串流窗口不在前台（记事本前台）

- 做法：控制端将 Notepad（`hwnd=0x14087C`，pid 11396）切到前台；串流会话仍连接 TC572。分别注入 Alt+Tab、Win 各一次；被控端 TC572 全程 `fgwatch` + keys 计数，并截待命图。
- 判定日志读数（当时 core 日志）：
  - `[51.483] 系统键捕获 放行本地（mode=2 fg=0 full=0 pause=0 watch=0 menu=0）`
  - 重启后复测：`[37.910] 系统键捕获 生效`、`[72.435] 生效`、`[102.255] 放行本地（…fg=0…）`（fg=0 即不在前台，判定放行本地）
- 本机反应：Alt+Tab 弹出本机切换器（前景 `XamlExplorerHostIslandWindow 任务切换`，截图 `screens/A3a_local_alttab_switcher.jpg`）；松开 Alt 后本机前景切到 SunMoonLink；Win 弹出本机开始菜单（前景 `SearchHost 搜索`，截图 `screens/A3a_local_win_start.jpg`）。
- 被控端反应：无。`a3a2_alttab_fg.csv`、`a3a2_win_fg.csv` 全程为 `msedge 0x807AC SML Key Echo 0.13` 无变化；keys 计数 0；core 无 `转发 vk` 行。

## 3b 仅观看（Ctrl+Alt+V）

- 做法：串流窗口前台，按 Ctrl+Alt+V 进入观看模式（`curTab().onlyView=true`）；分别注入 Alt+Tab、Win 各一次（Win 那次先确认前台为 SunMoonLink、`onlyView=true`、`hasFocus=true`）；测完 Ctrl+Alt+V 退出观看模式。
- 判定日志读数（当时 core 日志）：
  - `ipc watch -> 仅观看（一个输入包都不发）`
  - `[162.165] 系统键捕获 生效（mode=2 fg=1 full=0 pause=0 watch=0 menu=0）`
  - `[169.394] 系统键捕获 放行本地（mode=2 fg=1 full=0 pause=0 watch=1 menu=0）`（`watch=1` 放行本地）
  - 退出观看：`ipc watch -> 恢复输入`；`[246.609] 系统键捕获 生效（mode=2 fg=1 full=0 pause=0 watch=0 menu=0）`
- 本机反应：Alt+Tab 弹本机切换器（截图 `screens/A3b_local_alttab_switcher.jpg`），松手后本机切到 Notepad；Win 弹本机开始菜单（截图 `screens/A3b_local_win_start.jpg`）。
- 被控端反应：无。`a3b_alttab_fg.csv` 全程 `msedge 0x807AC` 无变化、keys 0；有效 Win 那次 `a3b2_win_fg.csv` 全程 `msedge 0x807AC`、keys 0；无转发日志。注：早期无效尝试文件 `a3b_win_fg.csv`（Win 发在 Notepad 上）已弃用，不作为证据。

## 3c 画面暂停

- 口径说明（与卡面推荐口径的出入）：卡面推荐阻断视频 UDP 47998–48000；实测把 47998–48000 全部阻断会让视频与音频同时断，core 的 L1 判定（音频无包且视频无帧 >3s）或 `kTerminateMs`（暂停后视频 gap≥15s）会触发会话断开/重启，暂停态留不住。最终采用**只阻断视频端口 UDP 47998**（入+出，remote 10.126.126.21），保留 47999 控制与 48000 音频，使「画面暂停」状态稳定保持约 13 秒操作窗口。
- 可复现步骤（一次连续脚本内完成，`C:\sml13\round3c_all.ps1`）：
  1. FROSTIX 防火墙先开三档，并加 `SML13 Allow Bus 8790`（防 TC572 daemon 轮询断开）；确认 47998 相关临加规则已清理。
  2. 临加 `SML13 Block In UDP 47998` 与 `SML13 Block Out UDP 47998`（remote 10.126.126.21）。
  3. 轮询 core 日志，等到 `画面暂停：连续 2.2 秒没有收到画面（输入已暂停，按住的键不动）`（出现耗时 2190ms）。
  4. 暂停态下注入 Alt+Tab、Win，截本机图；确认 TC572 keys=0、fgwatch 不变。
  5. 立即删除 Block 规则；轮询到 `画面恢复：停顿 14.7 秒后重新收到画面，继续发送`。
  6. 恢复后聚焦控制端串流窗，再注入 Alt+Tab，检查 core 转发与 TC572 fgwatch/键盘回显。
- 判定日志读数（快照 `C:\sml13\ev\a3c_core_full.log`）：
  - 行 439：`画面暂停：连续 2.2 秒没有收到画面（输入已暂停，按住的键不动）`
  - 行 440：`[  41.829] I input: 系统键捕获 放行本地（mode=2 fg=1 full=0 pause=1 watch=0 menu=0）`
  - 行 557：`画面恢复：停顿 14.7 秒后重新收到画面，继续发送`
  - 行 558：`[  54.849] I input: 系统键捕获 生效（mode=2 fg=1 full=0 pause=0 watch=0 menu=0）`
  - 行 582：`[  57.807] I input: 系统键捕获转发 vk=0x09（DOWN）`
  - 行 583：`[  57.916] I input: 系统键捕获转发 vk=0x09（UP）`
- 暂停态下本机反应：
  - 界面出现「画面暂停」（截图 `screens/A3c_paused_ui.jpg`）。
  - Alt+Tab：本机弹出切换器（`XamlExplorerHostIslandWindow 任务切换`，截图 `screens/A3c_paused_alttab_local.jpg`），松手后本机切到 explorer 窗口。
  - Win：本机弹出开始菜单（`SearchHost 搜索`，截图 `screens/A3c_paused_win_local.jpg`）。
  - TC572 keys=0；`a3c_all_fg.csv` 在暂停期间（约 10ms–18292ms）全程 `msedge 0x807AC` 无变化。
- 恢复后：规则删除约 324ms 内出现 `画面恢复` 与 `系统键捕获 生效`；再按 Alt+Tab 被转发（行 582/583），TC572 `a3c_recover_alttab_fg.csv` 出现 `msedge Echo 0x807AC → 任务切换 0x607B4 → Doubao 0x905CC`，被控端 keys 记录到 1 条 `Alt`；被控端截图 `screens/A3c_recover_remote_alttab_switcher.jpg`。注：早期试错留下的无效文件（如 `a3c_alttab_fg.csv`、`a3c2_alttab_fg.csv`、`a3c_local_*.png`）均不作证据。

## 证据编号

| 编号 | 内容 | 文件 |
|---|---|---|
| E3-1 | 3a 本机 Alt+Tab 切换器 | `screens/A3a_local_alttab_switcher.jpg` |
| E3-2 | 3a 本机 Win 开始菜单 | `screens/A3a_local_win_start.jpg` |
| E3-3 | 3b 本机 Alt+Tab 切换器 | `screens/A3b_local_alttab_switcher.jpg` |
| E3-4 | 3b 本机 Win 开始菜单 | `screens/A3b_local_win_start.jpg` |
| E3-5 | 3c「画面暂停」界面 | `screens/A3c_paused_ui.jpg` |
| E3-6 | 3c 暂停态 Alt+Tab 本机切换器 | `screens/A3c_paused_alttab_local.jpg` |
| E3-7 | 3c 暂停态 Win 本机开始菜单 | `screens/A3c_paused_win_local.jpg` |
| E3-8 | 3c 恢复后转发 Alt+Tab 被控端切换器 | `screens/A3c_recover_remote_alttab_switcher.jpg` |
| E3-9 | 3a/3b/3c 日志读数与 fgwatch/keys 统计 | 本文；原始 `C:\sml13\ev\a3a2_*.csv`、`a3b*_fg.csv`、`a3c_*.csv`、`a3c_core_full.log`、`a3c_readings.txt`（logs 不入提交） |

## 一句话结论

三条判定（不在前台 fg=0 / 仅观看 watch=1 / 画面暂停 pause=1）下 Alt+Tab 与 Win 都留在本机且被控端零反应；3c 恢复视频通路后立刻回到捕获并经转发到被控端。
