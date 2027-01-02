# 卡 5/6 · 快捷键实测、踢人验收（验收 6–9）与 N 机作被控端角色补测

- 日期：2027-01-02（UTC+8）
- 仓库：`D:\dev\SunMoonLink`（main，基线 HEAD `b67f3fb`）；主机仓 `D:\dev_fork\Sunshine-Foundation` HEAD `96856659`（本卡未加提交、未改源码）
- 角色：FROSTIX（N 机，10.126.126.2）装 0.13 主机构建作**被控端**；TC572（10.126.126.21）安装版 0.12.0-beta.1 客户端作**控制端**（经重新配对，旧证书无 peer 问题已消）
- 主机安装方式：备份旧 `C:\Program Files\SunMoonLink\sunshine.exe`（0.12）到 `C:\sml13\host_backup_012\sunshine.exe` 后，用 0.13 `build\sunshine.exe`（312,126,387 B）覆盖，并把 `tools\sml-hotkey.exe`（452,096 B）放到安装目录 `tools\`；服务 `SunshineService` 正常启动并拉起小助手。主机日志 `C:\Program Files\SunMoonLink\config\sunshine.log`。
- 三态口径：逐条只取 通过 / 不通过 / 未验证 / 不适用 之一，不设“部分通过”。
- 说明：`screens/` 内为精选缩图（全屏图缩到最大宽 1280 的 JPG，裁图保留 PNG）；原始 2560×1440 图与全部原始日志在 FROSTIX `C:\sml13\ev\`、TC572 `C:\sml_13\shots\` 与 `%APPDATA%\SunMoonLink\logs\`，`logs` 不入库。

## 结论速览

| 条目 | 状态 | 说明 |
|---|---|---|
| 验收 6 快捷键 | **通过** | 四键（Ctrl+Alt+F / Ctrl+Alt+V / Ctrl+Alt+Enter / Ctrl+Alt+Shift+Q）逐项实测通过；设置页只有这四项＋麦克风节“说话快捷键”；停流语义只断会话不关机、可立即重连；说话键记**不适用**（S-008 麦克风上行未迁，1.0 后，无环境可测） |
| 验收 7 踢人正向 | **未验证** | 核心场景要求同机两路会话（含仅观看）N=2，但主机 `/launch` 同时只接受一路桌面会话（第二路 400 An app is already running），客户端无 `/resume` 路径，两路并发造不出来 → 两路子项未验证；其余可测子项（单路真实会话物理踢人 N=1、暂停接入并拒绝重连、托盘暂停/剩余时间/手动解除/解除后连通、无连接边界提示）全部**通过**，无未通过项 |
| 验收 8 踢人反向 | **通过** | 控制端在串流画面内按 Ctrl+Alt+Shift+P，主机连接不断、无提示、未暂停，日志无任何踢人记录 |
| 验收 9 注册位置 | **通过** | 注册在用户会话 1 的 `sml-hotkey.exe`（PID 15848，FROSTIX\Frostix），日志 `pid=15848 session=1 hotkey=CTRL+ALT+SHIFT+P installed=1 keys=physical-only`；服务会话 0 里装同类低级钩子实测收不到桌面按键 |
| 角色补测 · 重新配对串流 | **通过** | TC572 安装版 0.12 客户端与 N 机重新配对后成功建立一次串流（`会话状态: established`） |
| 角色补测 · ①「总是」下 Alt+Tab 转发到 N 机 | **未验证** | 控制端确实捕获并阻断本地切换器、core 转发计数增加，但主机侧钩子探针只收到 Alt 没收到 Tab、主机前台未变化；判断为 SendInput 注入下客户端 `GetAsyncKeyState(VK_MENU)` 判定不可靠的测试手段限制，真实物理按键无法由自动化代按，未改代码 |
| 角色补测 · ② 踢人键 | **通过（单路 N=1） / 未验证（两路）** | 在 N 机按物理踢人键单路会话被断开并暂停（同验收 7 单路证据）；“两路全断”因上述同机单会话限制无法构造 |

**主项（验收 6–9）4 条：通过 3 / 不通过 0 / 未验证 1 / 不适用 0**（验收 6 通过、验收 7 未验证、验收 8 通过、验收 9 通过）。

**子项展开 15 条：通过 13 / 不通过 0 / 未验证 1 / 不适用 1**。角色补测另计 4 子项：通过 2 / 未验证 2（不计入验收 6–9 的 15 条）。

---

## 验收 6 · 快捷键实测（四键通过 + 说话键不适用 + 设置项与停流语义核查）

| 子项 | 状态 | 实测读数 | 证据 |
|---|---|---|---|
| 6a Ctrl+Alt+F 全屏 | **通过** | TC572 在串流中注入快捷键，core 日志 `disp applied=窗口（会话不变：ses 不重建、参数不动）` → `disp applied=无边框全屏（会话不变：ses 不重建、参数不动）`，客户端切为无边框全屏；被控端 FROSTIX 无异常、服务与画面正常 | E6-1 `screens/E6_fullscreen.jpg`，TC572 `%APPDATA%\SunMoonLink\logs\core-tab1-20270102.log` |
| 6b Ctrl+Alt+V 观看模式 | **通过** | core 日志 `ipc watch -> 仅观看（一个输入包都不发）`、`[ 136.957] I input: 补松 3 个键（进入仅观看）`；再按恢复 `ipc watch -> 恢复输入`；被控端无异常 | E6-2 `screens/E6_watch.jpg`，同上 core 日志 |
| 6c Ctrl+Alt+Enter 释放鼠标 | **通过** | core 日志 `[ 199.714] I input: 补松 2 个键（快捷键释放鼠标）`、`快捷键 Ctrl + Alt + Enter -> 强制释放鼠标（mouseMode=smart，本档内不再自动捕获…）`；再按一次 `[ 214.026] 快捷键 Ctrl + Alt + Enter（再次按下） -> 已恢复鼠标` | E6-3 `screens/E6_release_mouse.jpg`，同上 core 日志 |
| 6d Ctrl+Alt+Shift+Q 停流 | **通过** | core 日志 `收到 Ctrl + Alt + Shift + Q -> 停流并解锁`、`[ 278.582] I input: 补松 3 个键（线程退出）`，会话结束，标签关闭、主机侧会话消失；被控端服务继续运行、立即重连成功（见 6f） | E6-4 `screens/E6_stop_stream.jpg`，同上 core 日志 |
| 6e 设置页核查 | **通过** | “快捷键（仅UI）”页只有四条可改键：切换全屏 `Ctrl + Alt + F`、观看模式 `Ctrl + Alt + V`、释放鼠标 `Ctrl + Alt + Enter`、停流 `Ctrl + Alt + Shift + Q`（另有“恢复默认快捷键”按钮）；没有第六个功能快捷键项，也没有官方那十一项的灰置占位；麦克风页“说话快捷键”仍置灰“未接入” | E6-5 `screens/E6_set_hotkey.jpg`、E6-6 `screens/E6_set_mic.jpg` |
| 6f 停流语义 | **通过** | Ctrl+Alt+Shift+Q 只结束当前会话（客户端退出进流、标签关闭；主机日志 `Stopping streaming session … reason=control_disconnect`，不是 `host_terminate`）；被控端 FROSTIX 未关机、未休眠、未待机，`SunshineService` 与 `sunshine.exe` 一直在运行，停流后 TC572 立即重连成功出画面 | E6-4、E6-7 `screens/E6_reconnect_after_stop.jpg`；主机日志同时间段无关机/休眠记录 |
| 6g 说话键（micKey） | **不适用** | 原因：S-008 麦克风上行未迁（1.0 后），本版无环境可测；不为了凑“五个都生效”改写结论 | — |

---

## 验收 7 · 踢人正向（主机本机物理热键）

### 7a 同机两路会话（控制＋仅观看）N=2 —— 未验证（环境/产品现状限制，不是踢人功能缺陷）

- 做法：TC572 客户端开两个标签：tab6 走控制连接 FROSTIX DISPLAY1；tab7 设 `onlyView` 走虚拟屏 DISPLAY2（`{01b1941b-215c-5aee-9e2f-195a315c6fa6}`，2560×1600/240）。结果第二路反复发 `/launch` 均无会话，core 退出码 3 循环重连。
- 根因读数：
  - 主机 `src/nvhttp.cpp:696-703`：`/launch` 在 `proc::proc.running()>0` 时直接返回 400 `An app is already running on this host` 且不打日志；实测第二路发 `/launch` 后主机日志只有 `Launch request` 无后续、无新 session。
  - 客户端 core 只走 `/launch`，不会调 `/resume`（`core/src/smcore_main.cpp:4090-4106`）；`main/index.js:5314-5336` 注释明确“主机侧同一时刻只接受一路桌面会话”，第二路 UI 报“主机上还有应用没结束”；TC572 app log：`core: /launch 没有给出 RTSP 会话 | 主机上还有应用没结束。`（02:35–02:38Z 多行）。
  - 主机 `resume()`（`nvhttp.cpp:895-1055`）注释支持第二客户端 resume，但我方客户端无此路径；多控/仅观看并发属后续版本（0.16 多控、第 8 条多控仅观看）范围，本卡不扩做。
- 结论：同机两路并发无法构造，因此“主机侧两路都在（含仅观看）时按热键 → N=2 两路全断”**未验证**。已用同一物理热键在单路真实会话补齐正向机制（N=1，见 7b），并保留空连接边界（7e）。

### 7b 单路真实会话物理踢人（N=1） —— 通过

- 做法：FROSTIX 主屏 DISPLAY1 物理主屏 2560×1440@180 上由 TC572 控制（主机 session 5，主机本机会话表 1 个连接）；由用户在 FROSTIX 本机**物理按下** Ctrl+Alt+Shift+P 一次（10:41:00.073 触发，连拍 `card7_kick1_b0..b7.png` 无气球提示；Win11 通知未弹出/超时，`card7_kick1_event.txt` 记录了日志检测时刻）。
- 同时发生：
  - 会话断开：`10:41:00.073 Stopping streaming session 5 [client_uuid=…, reason=host_terminate]`。
  - 提示原文：`10:41:00.073 一键踢人（主机本机热键）：已断开 1 个连接，暂时不接受新连接 300 秒；另有 0 个尚未握手的 launch 票据一并作废`；英文行 `Kick switch (主机本机热键): disconnected 1 session(s); new connections are refused for 300 s (0 pending launch ticket(s) revoked as well)`。N 为真数字 1（按实际会话数得出，不是写死）。
  - 托盘：菜单第一行 `暂停中 · 剩余 4:35 · 上次断开 1 个连接`，下方 `解除暂停，重新接受连接`、`热键：CTRL+ALT+SHIFT+P`（E7-2 `screens/E7_tray_paused.jpg`）。
  - 控制端被拒：TC572 自动重连被主机拒绝，主机日志 `主机暂停接受新连接中，拒绝开流请求（launch），剩余 293 / 290 / 284 / 272 / 261 秒`（对应 10:41:06 / 09 / 16 / 27 / 38），客户端 UI 显示“连不上/主机已离线，请稍后重试”，app log `自动重连 5 次失败 key=tab6 lastErr=exit code 3`（E7-3 `screens/E7_kicked_client.jpg`）。
  - 手动解除：10:42:02.053 主机托盘点击“解除暂停，重新接受连接”，日志 `暂停接入已解除（主机托盘手动解除），本次共断开 1 个连接` / `Host admission resumed (主机托盘手动解除); 1 session(s) were disconnected by that kick`（E7-4 `screens/E7_tray_resume_after.jpg`）。
  - 解除后连通：TC572 点重试后重新挂上 tab6，主机重连成功出画面（E7-5 `screens/E7_after_resume_connected.jpg`）。
- 备注：两路并发时预期为 N=2 的同一代码路径（`kick_switch.cpp` 按真实 session 计数）；本卡未能构造两路，不据此推断 N=2 已实测。

### 7e 无连接边界 —— 通过

- 做法：主机无任何连接（会话表为空、无 launch 票据）时，在主机关闭会话后由用户物理按 Ctrl+Alt+Shift+P（10:26:08.531）。
- 日志原文（E7-6）：`一键踢人（主机本机热键）：当前没有连接可断开，已暂停接受新连接 300 秒（另有 0 个尚未握手的 launch 票据作废）`；英文 `Kick switch (主机本机热键): no session to disconnect; new connections are refused for 300 s (0 pending launch ticket(s) revoked)`。没有报“已断开 0 个连接”。
- 托盘：`暂停中 · 剩余 4:21`（E7-6b `screens/E7_empty_menu_paused_crop.png`）；空连接边界后同样由托盘手动解除恢复（10:29:23.235 `本次共断开 0 个连接`）。

### 表：验收 7 子项三态

| 子项 | 状态 | 说明 |
|---|---|---|
| 7a 两路会话（控制＋仅观看）物理踢人 N=2 | **未验证** | 同机只支持一路桌面会话（主机 /launch 400 already running；客户端无 /resume），环境/产品现状构造不出两路 |
| 7b 单路真实会话物理踢人 N=1、断开＋N 真数字＋暂停 300 秒 | **通过** | session 5 `reason=host_terminate`，提示原文 N=1，托盘剩余 300 秒倒计时 |
| 7c 暂停接入＋重连被拒＋剩余秒数 | **通过** | 重连 5 次全被拒，主机日志读出剩余 293/290/284/272/261 秒，客户端显示连不上 |
| 7d 托盘暂停/剩余时间/手动解除/解除后连通 | **通过** | 托盘显示 `暂停中 · 剩余 4:35 · 上次断开 1 个连接`；手动解除日志；点重试后重新出画面 |
| 7e 无连接边界提示 | **通过** | 原文“当前没有连接可断开，已暂停接受新连接 300 秒…”，非“已断开 0 个连接” |

---

## 验收 8 · 踢人反向（控制端按同键，主机无反应） —— 通过

- 做法：TC572 在串流画面内（session 4，主机连接正常）用输入注入发送 Ctrl+Alt+Shift+P（不是代码推断，是控制端实际按键路径）；控制端画面保持在线。
- 主机侧读数：在 10:29:23 解除暂停之后到 10:41:00 下一次物理踢人之前，`sunshine.log` 中**没有**任何 `一键踢人` / `Kick switch` / `主机暂停接受新连接中` / `已断开` 记录；主机没有暂停、连接不断、无提示。
- 原会话一直持续到 10:32:18 由用户正常停流：`Stopping streaming session 4 [client_uuid=…, reason=control_disconnect]`（`control_disconnect` 而非 `host_terminate`），证明不是踢人断开。
- 机制解释：控制端发来的键到主机后是 `SendInput` 注入键（`LLKHF_INJECTED`），小助手标注 `keys=physical-only` 并忽略注入键，所以不会被同一热键吃掉；只有主机本机物理按才触发。

---

## 验收 9 · 注册位置 —— 通过

### 9a 注册在哪个进程

- 进程：`sml-hotkey.exe`，PID **15848**，会话 ID **1**，用户 **FROSTIX\Frostix**；隐藏窗口 class `SunMoonLinkKickHotkeyWindow`、标题“SunMoonLink 一键踢人”。
- 宿主关系：`sunshinesvc`（PID 29004，session 0，SYSTEM）→ `sunshine.exe`（PID 34948，session 0）→ 将小助手拉进用户会话 1。
- 主机日志原文：
  - `[2027-01-02 10:00:54.413] 已把一键踢人小助手拉进用户会话 1（PID 15848），热键：Ctrl + Alt + Shift + P`
  - `[2027-01-02 10:00:55.414] 一键踢人小助手回报：pid=15848 session=1 hotkey=CTRL+ALT+SHIFT+P installed=1 keys=physical-only`

### 9b “服务进程那条路确实收不到按键”的证据

- 最小对照验证：同一台 FROSTIX 上用同一份低级键盘钩子探针 `hookprobe.ps1` 分别装在：
  - 服务会话 0（SYSTEM，计划任务 `SMLProbeS0` 启动，PID 34800，`hooked=1`）：**零按键记录**（`hookprobe_s0.txt` 只有 start/hooked/end）。
  - 用户会话 1（PID 35196，`hooked=1`）：正常记录到按键事件（`hookprobe_s1.txt` 记录了 10:19:14–10:19:16 的 vk=0xA2/0xA4/0xA0/0x50/0x41 等，`flags=0x10 injected=1`）。
- 机制依据：`WH_KEYBOARD_LL` 低级钩子与全局热键都是**按桌面会话（window station/desktop）隔离**的；Windows 服务（`sunshinesvc`/`sunshine.exe`）跑在 Session 0 的非交互桌面，用户在本机按的物理键盘事件只送到交互式用户会话（Session 1）。因此热键/钩子必须装在用户会话进程里，服务进程里注册既收不到按键也无法触发。
- 实测呼应：真正生效的物理踢人触发发生在用户会话 1 的小助手（日志 10:41:00.073 踢人），与上面机制一致。

---

## 角色补测 · N 机（FROSTIX）作被控端

- 环境：N 机 FROSTIX 装 0.13 被控端（sunshine.exe 312,126,387 B + tools\sml-hotkey.exe 452,096 B，服务正常，小助手已拉起）；控制端 TC572 用安装版 0.12.0-beta.1 客户端，**重新配对**成功后建立连接（旧证书无 peer 的建不出 tab 问题消除）。TC572 core 日志 `[init] 会话状态: established（RTSP 会话已建立）`，画面正常（E7-5）。
- 为测 ①，把 TC572 客户端的系统键捕获档通过 config IPC 设为 `CSK_ALWAYS`（已确认 config.json opts 写入 `captureSysKeysMode:"CSK_ALWAYS"`，core log `[输入][系统键] syskeysMode=CSK_ALWAYS`，设置页此前默认 CSK_OFF）。

| 子项 | 状态 | 读数 / 说明 |
|---|---|---|
| R1 重新配对并完成一次串流 | **通过** | TC572→FROSTIX 成功，`会话状态: established`，画面出图（E7-5 `screens/E7_after_resume_connected.jpg`） |
| R2 「总是」下 Alt+Tab 转发到 N 机 | **未验证（测试手段限制）** | 在 TC572 注入 alt+tab 三次（`key.ps1 -Spec alt+tab -HoldMs 120/150`）：客户端 core 统计 `转发 2→4→6 次 | 最后 VK 0x12`（只增加 Alt 的 down/up），本机未弹切换器（`R1_alttab_local.jpg` 无切换器）；主机侧 `hookprobe` 只记录到 `vk=0xA4 flags=0x30 injected=1`（Alt），**没有 Tab vk=0x09**；主机前台窗口查询始终为原窗口未变化，主机截图仍为豆包界面（`R1_host_after_alttab.jpg`）。补充试验把 Alt 换成 VK_LMENU(0xA4)、拉开 120/180ms 间隔仍只有 `vk=0xA4` 无 Tab（`probe_alttab2.txt`）。根因判断：客户端低级钩子在 `IsSystemShortcutVk(rawVk)` 中以 `GetAsyncKeyState(VK_MENU)&0x8000` 判断是否按着 Alt，SendInput 注入的 Alt 在该钩子回调时刻异步键状态不可靠，Tab 未被判为系统快捷键；本地因 Alt 被吞也未出现切换器。该现象属合成注入测试手段限制，真实物理 Alt+Tab 需人手按，本环境无法代按；未改代码。风险：若真机物理 Alt+Tab 仍不转发，属缺陷需另开卡核实（0.13 验收 2 已在 FROSTIX 作控制端时用转发日志验证过 `vk=0x09`）。 |
| R3 踢人键在 N 机按下（单路） | **通过** | 同 7b：用户在 N 机 FROSTIX 物理按 Ctrl+Alt+Shift+P，TC572 会话 session 5 被 `reason=host_terminate` 断开，暂停接入并拒绝重连（E7-1～E7-5） |
| R4 踢人两路全断 | **未验证** | 同 7a：同机只能一路桌面会话，无法构造两路 |

---

## 证据编号索引

| 编号 | 内容 | 文件 / 位置 |
|---|---|---|
| E6-1 | Ctrl+Alt+F 全屏后客户端界面 | `screens/E6_fullscreen.jpg` |
| E6-2 | Ctrl+Alt+V 观看模式后界面 | `screens/E6_watch.jpg` |
| E6-3 | Ctrl+Alt+Enter 释放鼠标后界面 | `screens/E6_release_mouse.jpg` |
| E6-4 | Ctrl+Alt+Shift+Q 停流后界面 | `screens/E6_stop_stream.jpg` |
| E6-5 | 设置页快捷键四条（无第六项/无十一项灰置） | `screens/E6_set_hotkey.jpg` |
| E6-6 | 设置页麦克风节“说话快捷键”置灰未接入 | `screens/E6_set_mic.jpg` |
| E6-7 | 停流后立即重连成功画面 | `screens/E6_reconnect_after_stop.jpg` |
| E6-8 | 四键 core 日志原文（disp watcher / watch / 释放鼠标 / 停流） | TC572 `%APPDATA%\SunMoonLink\logs\core-tab1-20270102.log` |
| E7-1 | 物理踢人事件日志（session5 host_terminate + 提示原文 N=1） | `C:\sml13\ev\card7_kick1_event.txt`；`sunshine.log` 10:41:00.073 |
| E7-2 | 主机托盘暂停菜单（暂停中·剩余 4:35·上次断开 1 个连接） | `screens/E7_tray_paused.jpg`；原始 `C:\sml13\ev\card7_kick1_menu_paused.png` |
| E7-3 | 控制端被拒界面（未连上/主机已离线） | `screens/E7_kicked_client.jpg`；原始 TC572 `C:\sml_13\shots\card7_kicked1_client.png` |
| E7-4 | 手动解除后主机托盘 | `screens/E7_tray_resume_after.jpg`；原始 `C:\sml13\ev\card7_kick1_resume_after.png` |
| E7-5 | 解除后重连成功画面（也是 R1 串流证据） | `screens/E7_after_resume_connected.jpg` |
| E7-6 | 无连接边界提示原文 + 托盘暂停 | `screens/E7_empty_menu_paused_crop.png`、`screens/E7_empty_after_key.jpg`；`C:\sml13\ev\card7_empty_event.txt` |
| E7-7 | 两路并发无法构造的源码/日志读数 | 本文 7a；`src/nvhttp.cpp:696-703`、`core/src/smcore_main.cpp:4090-4106`、`main/index.js:5314-5336`；TC572 app log `/launch 没有给出 RTSP 会话 | 主机上还有应用没结束` |
| E8 | 控制端按同键主机无反应（日志无踢人、session4 control_disconnect 正常收尾） | 本文验收 8；`sunshine.log` 10:29:23–10:41:00 区间无 Kick 记录 |
| E9-1 | 小助手进程/注册日志 | `sunshine.log` 10:00:54.413 / 10:00:55.414 |
| E9-2 | 服务会话 0 探针零按键 | `C:\sml13\ev\hookprobe_s0.txt` |
| E9-3 | 用户会话 1 探针记录按键 | `C:\sml13\ev\hookprobe_s1.txt` |
| R2 | Alt+Tab 未验证的主机探针/截图 | `C:\sml13\ev\probe_alttab.txt`、`probe_alttab2.txt`、`screens/R1_host_after_alttab.jpg`、`screens/R1_alttab_local.jpg` |

## 一句话结论

快捷键四键与设置页/停流语义实测通过，说话键按 S-008 记不适用；踢人正向在单路真实会话上物理按键全流程通过、空连接边界原文正确、控制端按同键主机完全无反应、注册在用户会话 1 的小助手且有服务会话收不到键的对照证据；唯一未能实测的是“同机两路并发（含仅观看）N=2”——主机同时只接受一路桌面会话、客户端无 resume 路径，按环境限制记未验证，等裁决后续补测方式；N 机作被控端已完成重新配对串流与单路踢人，Alt+Tab 因注入键在客户端钩子判定下不完整未能取得主机侧确证，如实记未验证、未改代码。
