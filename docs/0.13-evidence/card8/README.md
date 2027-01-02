# SunMoonLink 老包 0.13 · 卡 8 补交：人工物理按键补证 L2（角色补测 R2）＋账目补记

- 日期：2027-01-02（UTC+8），实测时段 12:51:04.920–12:51:09.216（FROSTIX 时钟）
- 仓库：`D:\dev\SunMoonLink`（老包，`main`）；补交提交 `0.13-7: 补交（物理按键补证与账目补记）`（仅文档；不改代码、不重新出包、不动 tag `v0.13.0-beta.1` / Release / 主机仓 `D:\dev_fork\Sunshine-Foundation` `dd728602`）
- 目的：把 L2（角色补测 R2「总是」下 Alt+Tab 转发到被控端）从「未验证」测出真结论。此前只有 SendInput 注入键，客户端判系统键用 `GetAsyncKeyState(VK_MENU)`，注入下不可靠；本卡改由现场人（用户本人）物理按键，严禁注入替代。

## 1. 布置

| 角色 | 机器 | 配置 / 布置 |
|---|---|---|
| 控制端 | N 机 FROSTIX（`client:582478:1800352198573940`） | dev 客户端 `D:\dev\SunMoonLink\node_modules\electron\dist\electron.exe . --user-data-dir=C:\sml13\ud_func --remote-debugging-port=9333`（version `0.13.0-beta.1`，packaged=false）；`C:\sml13\ud_func\config.json`：`captureSysKeysMode="CSK_ALWAYS"`、`mouseMode="使用主控端鼠标"`；配对设备 `A`（`dev_1798704562356_1`，host `192.168.31.178`） |
| 被控端 | A 机 PC-20260803HECV（`client:582478:3568332815790153`，`192.168.31.178` / `10.126.126.22`） | 备份后停 `SunshineService` → 临时换 0.13 主机 `D:\dev\SunMoonLink\host\sunshine.exe`（SHA256 `100245513910E734287C05F5FC5CFF1854CC0DEDB8D19DEFA30CAC5F2C0694FF`，311,932,678 B）为 `C:\Program Files\SunMoonLink\sunshine.exe` → 起服务（`Sunshine version: 2027.0102.120646.dd728602`，监听 47984/47989/48010）。桌面开记事本 `C:\sml13card8\A_host_echo.txt` 作“键到了”的观察位（回显“SunMoonLink 0.13 被控端 A 机（192.168.31.178）物理按键补证”） |
| 不用的机器 | TC572 | 本卡全程未用；`BlackBossKey` 未运行未挂起 |

- 起流：CDP 调界面同一入口 `startStreamFlow(false)`（132ms 建 tab1，`mode=physical`，A 机单物理屏 H27T22C 2560x1440@180）。app 日志 `C:\sml13\ud_func\logs\app-20270102.log`：`04:47:39Z SMLClaim host=192.168.31.178 verdict=ok`、`render:mount 拉起 key=tab1 pid=11432`、`04:47:40Z CAPS refresh fp=48a1471a…`。
- 按键人：**现场人（用户本人，枫思）** 坐在 FROSTIX 前，在 SunMoonLink 串流窗前台时物理按 Alt+Tab，再物理按 Win；全程未用鼠标点画面、未锁鼠标。
- 执行会话负责：环境搭建、串流、双侧前台监视（FROSTIX `C:\sml13\card8_fgw.ps1`；A 机 `C:\sml13card8\recorder.ps1` 每 35ms 采 `GetForegroundWindow`，前台变更触发连拍截图）、日志读取、截图、测后还原。
- 监视时间线：A 机记录写入 `C:\sml13card8\rec\fg_log.csv`；FROSTIX 记录写入 `C:\sml13\card8_rec\fg_log.csv`（12:49:49 起前台恒为 `electron SunMoonLink`）。A 机系统时钟比 FROSTIX 慢约 12 秒。

## 2. 关键读数

### 2.1 控制端（FROSTIX）

`core\build\stream-ui.tab1.log`（原件归档 `logs/core_stream-ui.tab1.log`）：

```
[   0.953] I [输入][模式] mouseMode=client 行为=absolute-unlocked（切换即生效，不重连）
[   0.953] I [输入][系统键] syskeysMode=CSK_ALWAYS
[   0.953] I input: 系统键捕获 生效（mode=2 fg=1 full=0 pause=0 watch=0 menu=0）
...
[ 205.703] I input: 系统键捕获 生效（mode=2 fg=1 full=0 pause=0 watch=0 menu=0）
[ 207.662] I input: 系统键捕获转发 vk=0x09（DOWN）
[ 207.782] I input: 系统键捕获转发 vk=0x09（UP）
[ 208.871] I input: 系统键捕获转发 vk=0x5B（DOWN）
[ 208.965] I input: 系统键捕获转发 vk=0x5B（UP）
[ 210.018] I input: 系统键捕获 放行本地（mode=2 fg=0 full=0 pause=0 watch=0 menu=0）
[ 210.940] I [输入] 键盘 | 转发 6 次 | 按住 0 | 重复丢弃 0 | 补松 0 | 最后 VK 0x5B mods=0x00 (扩展) | 最大间隔 1088.5ms
```

- 鼠标未锁：`ipc mouse -> client(使用主控端鼠标/绝对不锁)`，HUD `locked:false`（`mouse=1 keyboard=1 released=0 mode=client`）。
- 时间线（FROSTIX）：12:51:04.920 点串流窗标题栏使其前台（`[205.703] 生效`）→ 约 12:51:06.7 物理 Alt+Tab（`vk=0x09` DOWN/UP）→ 约 12:51:07.95 物理 Win（`vk=0x5B` DOWN/UP）→ 12:51:09.216 用户主动点回豆包（`[210.018] 放行本地 fg=0`）→ `[210.940] 转发 6 次 | 最后 VK 0x5B`（Alt+Tab 4 次＋Win 2 次）。

### 2.2 被控端（A 机，A 机本地时钟）

`C:\sml13card8\rec\fg_log.csv`（原件归档 `logs/a_fg_log.csv`）：

```
12:50:51.144,beat,Notepad,16404,0x4A0828,Notepad,
12:50:54.785,change,explorer,6764,0x101CC,ForegroundStaging,
12:50:54.879,change,explorer,6764,0x7107BA,XamlExplorerHostIslandWindow,任务切换
12:50:54.972,change,RadeonSoftware,14032,0x1B06D0,Qt683QWindowIcon,AMD Software: Adrenalin Edition
12:50:56.111,change,Idle,0,0x0,,
12:50:56.204,change,SearchHost,8552,0x30220,Windows.UI.Core.CoreWindow,搜索
```

- Alt+Tab：`12:50:54.785 ForegroundStaging` → `12:50:54.879 XamlExplorerHostIslandWindow「任务切换」`（切换器出现，截图为记事本＋AMD Software 两张缩略卡片）→ `12:50:54.972 RadeonSoftware AMD Software: Adrenalin Edition`（已切到下一窗）。
- Win：`12:50:56.111 Idle` → `12:50:56.204 SearchHost「搜索」`（开始菜单打开，截图可见搜索框/已固定/推荐项目），之后保持 SearchHost 至 12:51:52。
- 主机 `C:\Program Files\SunMoonLink\config\sunshine.log`（归档 `logs/host_sunshine_a.log`）仅 SMLTick/AOUT/音频告警，**无按键转发行**；被控端证据为前台切换记录＋截屏（与卡 2/3 口径一致）。

### 2.3 反向对照（控制端本机未切窗）

FROSTIX `C:\sml13\card8_rec\fg_log.csv`（归档 `logs/n_fg_log.csv`）：

```
12:51:04.920,change,electron,30704,0x1050CC2,Chrome_WidgetWin_1,SunMoonLink
12:51:05.282,beat,electron,30704,0x1050CC2,Chrome_WidgetWin_1,
12:51:06.310,beat,electron,30704,0x1050CC2,Chrome_WidgetWin_1,
12:51:07.343,beat,electron,30704,0x1050CC2,Chrome_WidgetWin_1,
12:51:08.373,beat,electron,30704,0x1050CC2,Chrome_WidgetWin_1,
12:51:09.216,change,Doubao,1036,0x208D8,Chrome_WidgetWin_1,v0.13 · 卡 8 - 豆包
```

- 按键期间（12:51:04.920→12:51:09.216）前台恒为 `electron 30704 SunMoonLink`，逐秒 beat 无变化，无 explorer/SearchHost/切换器：按 Alt+Tab 时本机未切窗、按 Win 时本机未弹开始菜单，键未被本机吃掉又被转发。

## 3. 证据编号

| 编号 | 内容 | 文件 |
|---|---|---|
| E8-1 | 控制端按键前：SunMoonLink 串流窗在前台显示 A 机桌面＋记事本，状态栏「A 物理屏 · 全部显示器 … 31 fps」 | `screens/05_control_before_press_stream_fg.jpg`（原 `C:\sml13\card8_rec\f_change_03_125104920.jpg`） |
| E8-2 | 被控端按键前基线：记事本回显窗在前台 | `screens/01_host_before_press_notepad.jpg`（原 `a_before_125051192.jpg`） |
| E8-3 | 被控端 Alt+Tab 切换器出现（explorer `XamlExplorerHostIslandWindow「任务切换」`，记事本＋AMD Software 两张缩略卡片） | `screens/02_host_alttab_switcher.jpg`（原 `a_switcher_125054879.jpg`）＋`logs/a_fg_log.csv` 12:50:54.785/54.879 |
| E8-4 | 被控端 Alt+Tab 切换完成（已切到 AMD Software 窗口） | `screens/03_host_after_alttab_switched.jpg`（原 `a_after_alttab_125054972.jpg`）＋`logs/a_fg_log.csv` 12:50:54.972 |
| E8-5 | 被控端 Win 开始菜单打开（SearchHost「搜索」，搜索框/已固定/推荐项目可见） | `screens/04_host_win_startmenu.jpg`（原 `a_startmenu_125056204.jpg`）＋`logs/a_fg_log.csv` 12:50:56.111/56.204 |
| E8-6 | 控制端 core/app 日志原文（`[205.703] 生效`、`[207.662]/[207.782] vk=0x09`、`[208.871]/[208.965] vk=0x5B`、`[210.940] 转发 6 次`；`SMLClaim verdict=ok`、`render:mount`、`CAPS refresh fp=48a1471a…`） | `logs/core_stream-ui.tab1.log`、`logs/control_app.log` |
| E8-7 | 控制端前台反证（按键期间恒 electron SunMoonLink）＋被控端前台记录＋A 机主机日志（无按键转发行） | `logs/n_fg_log.csv`、`logs/a_fg_log.csv`、`logs/host_sunshine_a.log` |

> `card8/logs/` 仅本地归档、**未入库**（同 card1–7 约定）；`logs/recorder_control.ps1` 为 FROSTIX 记录脚本，A 机记录脚本原件在 A 机 `C:\sml13card8\recorder.ps1`。原始全尺寸截图与日志另存 FROSTIX `C:\sml13\ev\card8\`、`C:\sml13\card8_rec\`、A 机 `C:\sml13card8\rec\`。

## 4. 结论

- **L2（角色补测 R2）= 通过**：人工物理按键补证，测于 2027-01-02 12:51（UTC+8），控制端 N 机（FROSTIX）、被控端 A 机（PC-20260803HECV，`192.168.31.178`）；`CSK_ALWAYS`＋鼠标未锁下，物理按 Alt+Tab 被控端出切换器并切窗、物理按 Win 出开始菜单，控制端本机未切窗未弹开始菜单。
- 阈值上的“物理键”另一侧（被控端不是前台：记事本在前台）0.13 已验，见主文档 5.1 表「验收 3a」行（E3-1、E3-2、E3-9），本卡不重测只引用编号。
- 总账：主项 10 条 = 通过 7 / 不通过 0 / 未验证 0 / 不适用 3（不变）；子项 37 条 = 通过 27 / 不通过 0 / 未验证 0 / 不适用 10（不变）；角色补测 4 条（另计）= **通过 2（R1、R2）/ 未验证 0 / 不通过 0 / 不适用 2（R3、R4）**。
- 账目补记：L1 增前置条件（后续「面板版托盘化」立项第一条必须是“面板 `sunshine-gui.exe` 与 Core 的 GUI 托盘首次随安装包启用”；本版包内 7 个 exe 无 `sunshine-gui.exe`、Core 托盘 owner=disabled）；L2 关闭；L4 明确不单独排版本（停发闸日志原因码被 destroy 抢先，功能已即时恢复，作为 0.14 串流会话韧性观察项登记）。
- 原 TC572→FROSTIX 注入键尝试（`转发 2→4→6 次 | 最后 VK 0x12`、主机探针只见 `vk=0xA4 injected=1` 未见 Tab、前台未变化）保留为“测试手段限制”说明，不作为结论。

## 5. 测后还原

- **FROSTIX**：`CloseMainWindow` 关闭 dev 客户端（app `04:53:18Z render:stop key=tab1 reason=window closed`、`[SMLCancel] sent host=192.168.31.178 why=stop:window closed result=ok`、`应用退出 before-quit reason=window closed`），`electron`/`smcore` 残留 0；`C:\sml13\ud_func\config.json` 被运行改写（`C2B6C456…`）后用测前备份 `C:\sml13\ud_func_config_backup_card8.json` 还原为 SHA256 `9ACCB7876033B69C855758C91B94E106ACFAB5FB255F1E2B6C134E2337C6A6F7`；FROSTIX 本机安装版仍 0.12.0.1（`C:\Program Files\SunMoonLink\sunshine.exe` `6BE62EB9…FD12`、`SunshineService` Running）未动。
- **A 机**：停 serve2（pid 11476）→ 发 Esc 收起开始菜单、关闭记事本（残留 0）→ 停 `SunshineService` → 拷回备份 `C:\sml13card8\backup\sunshine-0.12.exe` 为 `C:\Program Files\SunMoonLink\sunshine.exe`（SHA256 `6BE62EB9440250032E809F50978C017260A69F4E5F840D40943D7EB33F98FD12`，FileVersion `2026.1230.200041.23cc05cd`）→ 拷回 `sunshine.conf`/`sunshine_state.json`/`apps.json`（`sunshine_state.json` 还原哈希 `F898167BFD38263E395516552B239380E9AD849FD300987B4ABD1F2A6B594BB3`，与备份一致）→ 起服务（Running，`sunshine` PID 18176 + `sunshinesvc` PID 1548）；无客户端/`smcore` 残留；取证目录 `C:\sml13card8\` 保留（不入库）。
