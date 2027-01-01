# 验收 4 · 前台判定放开（三种自家窗口在前台 + 第三方应用不发）

- 卡面原文：在下面三种“我们自己的窗口在前台”时各敲一次键（建议 Win 键或 Alt+Tab），必须发得出去（被控端有反应）：a 浮层窗在前台（0.10 那套置顶浮层/帧明细那一类）；b 菜单窗在前台（右键设置菜单那个独立置顶窗）；c 0.11 拖出的独立串流窗在前台。再切到记事本等第三方应用，必须一个字节都不发：被控端无任何反应，日志里捕获判定为否。
- 总体结论：**通过**（4a 通过 / 4b 通过 / 4c 通过 / 4d 第三方应用通过）
- 日期：2027-01-02（UTC+8）
- 机器：FROSTIX（控制端，dev，主窗 hwnd `0x7411CC`，pid 10900）→ TC572（被控端，Echo 回显页 `0x807AC`）
- 统一做法：本地注入 Win 键（`send.ps1 -Action win`，BlackBossKey 仍处于临时挂起）；被控端反应以 TC572 `fg` 变为 `SearchApp 搜索` + 被控端截图 + core `系统键捕获转发 vk=0x5B（DOWN/UP）` 三重确认。每一步测前将 TC572 聚焦回 `SML Key Echo 0.13`。
- 设计口径：浮层窗/菜单窗走 menuWin 置顶窗，打开时菜单闸 `menugate 1` 会先停发最多 2000ms（0.13-1 停发链）；因此 4a/4b 在打开菜单窗后等待 `MENUGATE … on=0 reason=timeout maxMs=2000` 再置前台按 Win。2s 内按 Win 属菜单闸停发，不放发，这是设计行为（超时兜底证据见 card5 / 超时行）。

## 4a 浮层窗在前台（帧明细置顶浮层）

- 做法：渲染器调用 `openFramesPanel('e4a',{x:80,y:150})`（等价点状态栏帧率/帧合并打开帧明细），主进程创建/显示 menuWin（kind=frames，rect `759,445,291,161`）；待 timeout 释放后点击浮层窗内部 `(780,452)` 激活，确认前景 `hwnd 0x3A0372 pid=10900 electron`。
- render 日志读数：`MENUGATE key=tab1 host=main on=1 maxMs=2000`（19:17:17.108）→ `MENUOPEN ok=1 host=main type=rect win=759,445,291,161 union=80,150,289,159`（19:17:17.143）→ `MENUGATE key=tab1 host=main on=0 reason=timeout maxMs=2000`（19:17:19.108）。
- core 日志读数：`[261.840] I input: 系统键捕获转发 vk=0x5B（DOWN）`、`[261.951] I input: 系统键捕获转发 vk=0x5B（UP）`；此前有 `[230.697] 系统键捕获 生效（…menu=0）`。
- 被控端反应：TC572 fg 变为 `SearchApp 搜索`；截图 `screens/A4a_remote_start.jpg`；控制端本机聚焦浮层窗期间截图 `screens/A4a_frames_panel_local.jpg`。

## 4b 菜单窗在前台（右键状态栏设置独立置顶窗）

- 做法：渲染器调用 `toggleStatPanel({x:80,y:150})` 打开右键状态栏设置面板（menuWin kind=stat，rect `759,445,348,492`）；待 timeout 释放后点击菜单窗内部 `(782,452)` 激活，确认前景 `hwnd 0x3A0372 pid=10900 electron`。
- render 日志读数：`MENUGATE key=tab1 host=main on=1 maxMs=2000`（19:18:02.390）→ `MENUOPEN ok=1 host=main type=rect win=759,445,348,492 union=80,150,346,490`（19:18:02.398）→ `MENUGATE key=tab1 host=main on=0 reason=timeout maxMs=2000`（19:18:04.391）。
- core 日志读数：`[287.944] I input: 系统键捕获转发 vk=0x5B（DOWN）`、`[288.055] I input: 系统键捕获转发 vk=0x5B（UP）`。
- 被控端反应：TC572 fg 变为 `SearchApp 搜索`；截图 `screens/A4b_remote_start.jpg`；控制端本机截图 `screens/A4b_stat_menu_local.jpg`。

## 4c 0.11 拖出的独立串流窗在前台

- 做法：卡要求 0.11 拖出的独立串流窗；本次用与标签拖拽相同的 `detachTab(1,null)` 入口（未用鼠标实际拖拽，其余路径一致）把 tab1 摘成独立 BrowserWindow。render 日志：`DETACH key=tab1 from=main to=h1 hwnd=0x2C122C pid=32440 rebind=1 wasHidden=0`（19:18:28.583）；窗口标题 `SunMoonLink · I·显示器1 · 独立窗口`，hwnd `0x2C122C` pid 10900 electron，切入前台。
- core 日志读数：`[300.155] 系统键捕获 放行本地（…fg=0…）` → `[300.258] 系统键捕获 生效（mode=2 fg=1 full=0 pause=0 watch=0 menu=0）`（独立窗在前台）；按 Win 后 `[315.658] 系统键捕获转发 vk=0x5B（DOWN）`、`[315.769] 系统键捕获转发 vk=0x5B（UP）`。
- 被控端反应：TC572 fg 变为 `SearchApp 搜索`；截图 `screens/A4c_remote_start.jpg`；控制端截图 `screens/A4c_detached_local.jpg`。
- 测后合回：render 日志 `MERGE key=tab1 from=h1 to=main via=merge_action hwnd=0x7411CC pid=32440 rebind=1`（19:20:00.570）。

## 4d 第三方应用（记事本）在前台：一个字节都不发

- 做法：FROSTIX 聚焦 Notepad（`*正在3 - Notepad`，`hwnd 0x14087C` pid 11396）；TC572 聚焦 Echo 回显页并记基线 `fg=msedge 0x807AC`、`keys count=4`。本机注入 Win；随后 Esc 收本机开始菜单，重新聚焦 Notepad 再注入 Alt+Tab（HoldMs=1000）。
- core 日志读数：`[334.084] I input: 系统键捕获 放行本地（mode=2 fg=0 full=0 pause=0 watch=0 menu=0）`（捕获判定为否）；期间至 Alt+Tab 结束无任何 `转发 vk` 行；Alt+Tab 松手后本机前景回到独立串流窗才出现 `[369.527] 系统键捕获 生效（…fg=1…）`。
- “一个字节没发”证据：
  - Win 注入后：本机打开本机开始菜单（本机前景变 `0x207F4 SearchHost 搜索`；截图 `screens/A4d_notepad_local_win.jpg`）；TC572 前景仍 `0x807AC msedge SML Key Echo 0.13`，keys 仍 `count=4`（无新增），被控端截图 `screens/A4d_remote_echo_after_win.jpg` 无变化。
  - Alt+Tab 注入后：TC572 前景仍 `0x807AC`，keys 仍 `count=4`，无转发日志；本机切换器截图 `C:\sml13\ev\r4d_local_alttab_notepad.png`，被控端待命截图 `C:\sml13\ev\r4d_remote_after_alttab.png`。

## 证据编号

| 编号 | 内容 | 文件 |
|---|---|---|
| E4-1 | 4a 浮层窗在前台本机画面 | `screens/A4a_frames_panel_local.jpg` |
| E4-2 | 4a 被控端出现开始菜单 | `screens/A4a_remote_start.jpg` |
| E4-3 | 4a 日志读数（MENUGATE timeout + 转发 vk=0x5B） | 本文；原始 `C:\sml13\ev\r4a_core.log`、`r4a_render_lines.txt` |
| E4-4 | 4b 右键设置菜单窗在前台本机画面 | `screens/A4b_stat_menu_local.jpg` |
| E4-5 | 4b 被控端出现开始菜单 | `screens/A4b_remote_start.jpg` |
| E4-6 | 4b 日志读数（MENUGATE timeout + 转发 vk=0x5B） | 本文；原始 `C:\sml13\ev\r4b_core.log`、`r4b_render_lines.txt` |
| E4-7 | 4c 独立串流窗前台本机画面 | `screens/A4c_detached_local.jpg` |
| E4-8 | 4c 被控端出现开始菜单 | `screens/A4c_remote_start.jpg` |
| E4-9 | 4c 日志读数（DETACH/生效/转发 vk=0x5B） | 本文；原始 `C:\sml13\ev\r4c_core.log`、`r4c_render_lines.txt` |
| E4-10 | 4d 记事本前台按 Win 本机弹开始菜单 | `screens/A4d_notepad_local_win.jpg` |
| E4-11 | 4d 被控端 Echo 页无变化（keys 4→4） | `screens/A4d_remote_echo_after_win.jpg` |
| E4-12 | 4d 捕获判定为否日志（fg=0 放行本地）与基线/后置 keys=4 | 本文；原始 `C:\sml13\ev\r4d_core.log`、`r4d_core2.log` |

## 一句话结论

帧明细浮层窗、右键设置菜单窗、0.11 独立串流窗三者在前台时 Win 都能发到被控端；切到记事本等第三方应用时本机吸收 Win/Alt+Tab，被控端 keys 0 新增、前台不变、日志捕获判定为否。
