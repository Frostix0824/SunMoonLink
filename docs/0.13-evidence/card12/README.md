# 0.13.1 卡 12/2 · 干净重编、外壳托盘入口、出包与收口（验收 7b–7e / 8 / 9 / 10 冒烟 / R3–R4）

- 日期：2027-01-02（UTC+8）
- 主机仓：`D:\dev_fork\Sunshine-Foundation`（`sml-base`）`ff6811010a858399ce8ee5872ba1426c82acd385`（0.13.1-1，11 文件 +870），`git status --short` 空，`git rev-list --count upstream/master..HEAD = 40`（较 0.13 收口 39 多 1）。
- 客户端仓：`D:\dev\SunMoonLink`（`main`），开工 `57e582c`（0.13.1-2）；代码提交 `0.13.1-3: 外壳托盘入口与踢人键设置`；收口提交 `0.13.1-4: 收口（0.13.1 版本文档、总账与出包）`；tag `v0.13.1-beta.1` 指向收口提交。
- 最终安装包：`dist\SunMoonLink-Setup-0.13.1-beta.1.exe` = **223,230,531 B**，SHA256 **`10E4346FAA8EE1DB117AC61B338985996BEFBA66C8D2B453B34FF6CC12CDAE14`**；构建日志 `dist\0.13.1-beta.1-build.log`。
- 说明：`logs/` 下列日志与终端读数**不入库**；截图（`screens/`）、`scripts/` 与本文件入库。

## 一、干净重编主机 exe

- 在 `ff681101` 干净树重新 configure（Ninja/UCRT64 Release），`build\build_info_defs.h`：
  - `#define SUNSHINE_BUILD_COMMIT "ff6811010a858399ce8ee5872ba1426c82acd385"`
  - `#define SUNSHINE_BUILD_DIRTY 0`
  - `build\version.h`：`#define PROJECT_VER  "2027.0102.150208.ff681101"`（无玩笑后缀，与 0.13.0 格式一致）
- `build\sunshine.exe` = **312,153,197 B**，SHA256 **`CF6FB8A652912C6A40443D4804961CF9216FB648392FB7E6E27709F7349C4348`**，已复制 `D:\dev\SunMoonLink\host\sunshine.exe`。
- 作废的旧脏戳 `312,153,197 B / 497A79A0F20E8CDBBE069CF0A4C79FDADEBA427D28EE3CEE15F6963A9F99C909`（build_info COMMIT `dd728602…`、DIRTY=1、PROJECT_VER 带「杂鱼」）未进包、未进 manifest。

## 二、外壳改动文件

无 `main/native`、无 `.node`，全部走本机 HTTPS 接口：

- `main/host/api.js`：新增 `runtimeAdmission` / `runtimeAdmissionPause` / `runtimeAdmissionResume` / `runtimeSessions` / `runtimeStopSessions`；无 body 的 POST/非 GET 显式 `Content-Length: 0`；`agent:false`（禁连接池复用，消除偶发解除暂停 socket 失败）。
- `main/host/index.js`：新增 `runtimeErrorText` / `normalizeKickHotkey` / `admissionStatus` / `admissionPause` / `admissionResume` / `stopSessions` / `kickHotkeyStatus` / `applyKickHotkey`。
- `main/tray.js`：`buildMenu()` 三入口（`断开当前会话` / `暂停接受新连接 300 秒` / `解除暂停`），仅当本机 Core `/api/runtime/admission` 带 `X-Sunshine-Local-Token` 读通（`admission.ok`）时可用，否则置灰注明「本机未在被控」；暂停/解除项就地显示剩余秒数；tooltip 显示「已暂停接受新连接（剩余 N 秒）」；导出 `notify`。
- `main/index.js`：接三回调；`trayActionDisconnect` / `trayActionPause` / `trayActionResume`（appLog `TRAY: ...` + 气泡反馈）；按 `admission.ok` 启动 1s 轮询 `timer` 刷新剩余秒数并到点归零复位；IPC `host:kick-hotkey-status` / `host:apply-kick-hotkey`。
- `main/preload.js`：暴露 `host.kickHotkeyStatus` / `host.applyKickHotkey`。
- `app/index.html`：`HOTKEYS` 加 `kickAll: ['踢人键','Ctrl + Alt + Shift + P']`，设置页加「踢人键（本机主机）」录制行（复用 `askKey` / `saveKey`，保存走 `applyKickHotkey` 即时换键，不因连接远程主机而改本机项）。
- 版本/出包：`package.json`（`version 0.13.1-beta.1`、`build.buildVersion 0.13.1.1`）、`installer/host-setup.ps1`（`InstalledBy = 'SunMoonLink installer 0.13.1-beta.1 (0.13.1)'`）、`tools/host-manifest.json`（新增 `release-0.4-55`、`active=release-0.4-55`，0.4-54 及更早原样保留）。
- 证据脚本：`docs/0.13-evidence/card12/scripts/tray_click.ps1`（Win11 溢出托盘 UIA 点击/截图）、`scripts/asar_scan_0131.js`。

## 三、manifest release-0.4-55（原文要点）

```
id: release-0.4-55
applicableVersion: 0.4-55 0.13.1-1：admission gate + Core 内踢人热键（ff681101 干净重编，无独立 exe）
file: sunshine.exe, bytes: 312153197
sha256: CF6FB8A652912C6A40443D4804961CF9216FB648392FB7E6E27709F7349C4348
source.commit: ff6811010a858399ce8ee5872ba1426c82acd385
source.versionStamp: 2027.0102.150208.ff681101（构建 configure 时 HEAD ff681101 工作区干净 dirty=0）
customInterfaces.peercheck: true
notes: 相对 release-0.4-54 多了 0.13.1-1 一笔：admission gate + Core 内踢人热键，无独立 exe。
```

`active = release-0.4-55`；`activeWhy` 写明：0.13.1 出包用主机，在 ff681101 干净树重编（dirty=0），Core 内置 WH_KEYBOARD_LL 踢人热键（按需装卸、注入键过滤、键内容 0 落盘）与 admission 暂停闸门；无独立 exe；相对 0.4-54 只多一笔，替换 0.13 收口时那份 dd728602 重编，0.4-54 与更早保留。

## 四、出包与硬门禁

- 构建日志原文：
  - `[host-check] OK host 校验通过 size=312,153,197 bytes sha256=CF6FB8A652912C6A40443D4804961CF9216FB648392FB7E6E27709F7349C4348 entry=release-0.4-55（0.4-55 0.13.1-1：admission gate + Core 内踢人热键（ff681101 干净重编，无独立 exe），peercheck=有）`
  - `[host-check] OK packaged host 二进制与清单 active=release-0.4-55（0.4-55 0.13.1-1：admission gate + Core 内踢人热键（ff681101 干净重编，无独立 exe））一致 size=312,153,197 sha256=CF6FB8A652912C6A40443D4804961CF9216FB648392FB7E6E27709F7349C4348`
- 五项硬门禁（7za 解包 `dist\_gate12\new_outer_v2` 对比 `old_outer`）：
  1. 逐文件比对：new=194 / old=194，diff=0。
  2. exe 个数 = 7（与 0.13.0 一致）：`resources\core\smcore.exe`、`resources\elevate.exe`、`resources\vdd\tools\nefconw.exe`、`resources\vdd\win11\vulkan_hdr_probe.exe`、`SunMoonLink.exe`、`sunshine.exe`、`tools\sunshinesvc.exe`；`.node = 0`；无 `sml-hotkey.exe`、无 `sunshine-gui.exe`。
  3. asar 内 `package.json` `version = 0.13.1-beta.1`（electron-builder 剥掉 `build` 段，`build.buildVersion=undefined` 属正常）。
  4. 包内 `host\sunshine.exe` bytes=312,153,197、SHA256=CF6FB8A6…C4348，与 `release-0.4-55` 完全一致。
  5. asar 条目 31 个；`sml-hotkey` / `sunshine-gui` / `sml13` / `SML13_CARD` 关键字全 false（0 命中）；解包 `resources\host-setup.ps1` 为 `InstalledBy = 'SunMoonLink installer 0.13.1-beta.1 (0.13.1)'`。扫描读数 `logs\gate12_asar_scan.txt`。

## 五、真机验收读数（0.13.1 最终包）

### 7b 单路真实会话物理踢人 N=1 — 通过

- 布置：FROSTIX 装 0.13.1 包作被控端（`sunshine.exe` = CF6FB8A6…，`SunshineService` Running；Core PID 13780、Session 1、SYSTEM），TC572 用 0.12.0-beta.1 安装版客户端串流至 FROSTIX（`session_id 2`，app `桌面`，client `SunMoonLink-TC572`，10.126.126.21，2560x1440@180，AV1，码率 2000/实测 2438kbps）；主机日志 `Kick hotkey: installed=1 hotkey=Ctrl+Alt+Shift+P`。
- 15:37:16 桌面置顶提示窗（截图 `screens\07_kick_prompt.png`）；**15:42:18 用户本人在 FROSTIX 物理按 Ctrl+Alt+Shift+P**。主机 `C:\Program Files\SunMoonLink\config\sunshine.log` 原文：
  - `[2027-01-02 15:42:18.458]: Info: Kick hotkey: triggered count=1 disconnected=1 paused_seconds=300`
  - `[2027-01-02 15:42:18.458]: Info: Stopping streaming session 2 [client_uuid=E0BE9174-085F-4A62-B970-FE8E968B7D17, reason=host_terminate]`
  - `[2027-01-02 15:42:18.587]: Info: Kick hotkey: uninstalled=1`
- 客户端断开：TC572 日志 `[07:42:23.250Z] core: /launch OK | /launch 没有给出 RTSP 会话`、`render:mount 退出 key=tab2 code=3`、`[SMLCancel] sent host=10.126.126.2 why=reconnect result=ok`，随后重连 `/launch` 均被 503 拒绝。
- 托盘提示：`GET /api/runtime/admission` → `{"paused":true,"remaining_seconds":283}`；tooltip 原文「SunMoonLink · 运行中 · 192.168.31.111 · 已暂停接受新连接（剩余 281 秒）」（`logs\tray_tooltip_after_kick.txt`，菜单截图 `screens\08_tray_paused_after_kick.png`）。

### 7c 暂停接入＋重连被拒＋剩余秒数 — 通过

- 暂停驱动（外壳真实点按「暂停接受新连接 300 秒」）：app 日志 `TRAY: 已暂停接受新连接，剩余 300 秒`；tooltip `… 已暂停接受新连接（剩余 286 秒）`，5 秒后同一 tooltip 为 `剩余 272 秒`（`logs\tray_tooltip_paused_final.txt`、`logs\tray_tooltip_paused_final_t5.txt`，截图 `screens\06_tray_paused_final.png`）。
- 真实客户端 TC572 暂停期间建 tab 失败（app 日志 `render:mount 退出 key=tab2 code=3`、`WARN core: /launch OK | /launch 没有给出 RTSP 会话`、`WARN 自动重连终态 key=tab2 reason=host_no_app`）；`grab_launch.js` 原始返回（TC572 `C:\sml_13\card12\card12_7bc_503_n1_raw.txt`）：
  - `HTTP 200` + `<root status_code="503" status_message="已暂停接受新连接，已断开 1 个连接，剩余 266 秒后可重试"><resume>0</resume><sunshine_error_code>HOST_ADMISSION_PAUSED</sunshine_error_code>…<sunshine_error_stage>admission</sunshine_error_stage><sunshine_recoverable>1</sunshine_recoverable><remaining_seconds>266</remaining_seconds></root>`
  - 主机日志 `Host admission is paused; refusing launch with 266 s remaining`（另有 290/284/273/262/168 等递减读数）。
- 解除后连通：托盘点「解除暂停（剩余 135 秒）」→ app 日志 `TRAY: 已解除暂停，可以重新连接了`；`GET /api/runtime/admission` 立即 `{"paused":false,"remaining_seconds":0}`；tooltip 回 `SunMoonLink · 运行中 · 192.168.31.111`（`logs\tray_tooltip_after_resume_final.txt`）；TC572 建流成功：主机日志 `[15:34:31.930] New streaming session started [active sessions: 1]`、`[15:34:32.085] Kick hotkey: installed=1`，`/api/runtime/sessions` 读回 session 1 RUNNING，TC572 截图 `C:\sml_13\card12\card12_tc_session.png`。
- 到点自动归零：物理踢人暂停 300 秒后，2027-01-02 15:47:27 `GET /api/runtime/admission` 读到 `{"paused":false,"remaining_seconds":0}`（无需手动解除）。

### 7d 托盘三项 — 通过

- 托盘菜单可用性与三项（本机在被控）：`screens\02_tray_menu_crop.png`、`03_tray_paused_menu_crop.png`、`06_tray_paused_final.png`、`08_tray_paused_after_kick.png`；本机未在被控时三项灰显并注「本机未在被控」（实现见 `main/tray.js`）。
- 暂停：见 7c（`TRAY: 已暂停接受新连接，剩余 300 秒`，剩余 300→286→272 递减）。
- 手动解除：见 7c（`TRAY: 已解除暂停，可以重新连接了`，解除后 TC572 成功建流）。
- 断开当前会话：有会话时真实点按「断开当前会话」→ app 日志 `TRAY: 已断开当前会话（1 路）`；主机日志 `[15:36:23.629] Config API: session termination requested from local panel`、`Stopping streaming session 1 [client_uuid=E0BE9174…, reason=host_terminate]`、`[15:36:23.831] Kick hotkey: uninstalled=1`；TC572 自动重连在 15:36:33 建立 session 2。

### 7e 无连接边界提示 — 通过

- 无会话时托盘点暂停（15:31:22，`TRAY: 已暂停接受新连接，剩余 300 秒`），核门由主机 `/launch` 返回 503，不静默；TC572 原始返回（`C:\sml_13\card12\card12_7c_503_raw.txt` / `card12_503_n0_raw.txt`）：
  `<root status_code="503" status_message="当前没有连接可断开，已暂停接受新连接 300 秒，剩余 262 秒后可重试">…<sunshine_error_code>HOST_ADMISSION_PAUSED</sunshine_error_code>…<remaining_seconds>262</remaining_seconds></root>`（另一读数 272 秒同文案）。
- 备注：钩子按需装卸，无会话时 Core 不装物理钩子（这是设计）；边界提示由托盘暂停＋客户端 `/launch` 中文 503 原文验证。

### 7a 同机两路全踢 N=2 — 不适用（产品不具备），归 0.16 补测

- `/launch` 受 `proc::proc.running()>0` 限制，同机第二路必回 400；卡 11 原文（`C:\sml_13\card11\f_400_raw.txt`，副本 `C:\sml_13\card12\card12_7a_400_from_card11.txt`）：
  `HTTP 200` + `<root status_code="400" status_message="An app is already running on this host"><resume>0</resume></root>`
- 不改变限制凑 N=2；同机多路（N=2）归 0.16 补测。

### 8 注入键反向 — 通过

- 0.13.1 包会话运行中，在 FROSTIX 用 `card11/scripts/inject_combo.ps1` SendInput 注入 Ctrl+Alt+Shift+P（输出 `sent size=40 lastRet=1 err=0`）：主机日志只新增 `[15:37:04.062] Kick hotkey: injected filtered count=1`、`[15:37:04.226] Kick hotkey: injected filtered count=2`；无 triggered / Stopping / paused，`GET /api/runtime/admission` 未暂停、sessions total=1（session 2 RUNNING）。

### 9 注册位置（新形态） — 通过

- 注册进程不再是独立小助手，而是 Core 自身：`sunshine.exe` PID **13780**、**SessionId=1**、owner **`NT AUTHORITY\SYSTEM`**、窗口站 **WinSta0**、桌面 **Default**，代码位置主机仓 `src/sml/kick_hotkey.cpp`（`WH_KEYBOARD_LL`，随会话 0→1 装、1→0 卸）。
- 可放 Core 的定性依据：`docs/0.13-evidence/core-desktop-probe/README.md`（commit `034ff2c`「0.13-9: Core 桌面站点定性与历史账勘误」）：`SML13_CARD10 diag pid=11760 session=1 winsta=WinSta0 desktop=Default`、物理 Ctrl+Alt+Shift+P 探针计数 +1、`sunshinesvc` 以 `lpDesktop = L"winsta0\\default"` 拉起 Core，结论 C 成立（钩子可放 Core 内）。
- 判据形态变更：总规划已批 C 路线，本项按新形态记通过，不是放宽；服务会话 0 收不到按键的旧证据 E9-2/E9-3 仍成立（服务进程 sunshinesvc 在 Session 0，Core 在 Session 1）。

### 10 冒烟回归 — 通过（0.13.1 包复测）

- 静默装 0.13.1 到 FROSTIX：`SunMoonLink.exe` FileVersion `0.13.1.1` / ProductVersion `0.13.1.0`；`C:\Program Files\SunMoonLink\sunshine.exe` = CF6FB8A6…（release-0.4-55）；`SunshineService` Running；应用日志 `应用启动 version=0.13.1-beta.1 packaged=true`；`tools\sunshinesvc.exe` 仅一项，无 sml-hotkey/sunshine-gui/热键文件。
- 10c 首次串流（**0.13.1 客户端 → TC572 0.12 主机**，同时覆盖反向兼容另一方向）：`[SMLClaim] host=10.126.126.21 … ok=1 verdict=ok`；`startStreamFlow(false)` 建 `tab1`（物理屏 `{4de9e747-0d22-52c2-97ed-f20f7e9326c8}`、1920x1080@100、mode=physical）；`render:mount 拉起 key=tab1 pid=20100`；core `VSTAT1 win=1000 dec=25~26 lost=0`；截图 `screens\10_smoke_first_stream.png`。
- 10d 四键仍生效（SendInput `C:\sml13\card7_key.ps1 -Focus`）：
  - F：app `屏幕模式 -> borderless（只改窗口形态，不重启会话）`、core `disp applied=无边框全屏（会话不变：ses 不重建、参数不动）`、CDP `innerWidth/Height=2560×1440 dpr=1 full=true`（截图 `11_smoke_ctrl_alt_f.png`）；再按 F 回 `window`、`1200×800 full=false`。
  - V：`S.tabs[0].onlyView=true / S.rd.watch=true`，core `ipc watch -> 仅观看（一个输入包都不发）`；再按恢复 `onlyView=false / rd.watch=false`，core `ipc watch -> 恢复输入`。
  - Enter：core `[52.538] 快捷键 Ctrl + Alt + Enter -> 强制释放鼠标（mouseMode=smart…）`。
  - Q：core `收到 Ctrl + Alt + Shift + Q -> 停流并解锁`、`EVT user-stop`、`停止连接 (LiStopConnection)`；app `[07:45:49.290Z] [SMLCancel] sent host=10.126.126.21 why=stop:user-stopfkey result=ok`；CDP `tabs=0 active=null remote=false view=host`；`smcore_left=0`；截图 `12_smoke_after_stop_q.png`。
- 10e 退出无残留：`CloseMainWindow` 后 app `应用退出 before-quit reason=window closed`，`app_left=0`、`smcore_left=0`。
- 10f 再进一次串流：重启安装版客户端（`应用启动 version=0.13.1-beta.1 packaged=true`，`pre_smcore=0`），`SMLClaim ok=1`，`render:mount 拉起 key=tab1 pid=26500`，`VSTAT1 win=1000 dec=25~26 lost=0`（截图 `13_smoke_second_stream.png`）；再 Q 停流 `smcore_left=0`、关闭 `app_left=0`。
- 踢人步骤（10h 相关）：0.13.1 包上的踢人见 7b（同包物理踢人 N=1 通过）；10h 在 0.13.0 表内原记「不适用（本版不存在）」保留作 0.13.0 历史行，0.13.1 已由 7b/7d 实测覆盖。
- 反向兼容：TC572 0.12.0-beta.1 客户端 → FROSTIX 0.13.1 主机（session 1/2 真实串流、托盘断开与物理踢人均成功）＋ FROSTIX 0.13.1 客户端 → TC572 0.12 主机（10c/10d/10f）两方向均通过。
- 说明：FROSTIX 客户端首次 `/displays` 请求偶发挂起（`peerDisplaysOf` 缓存停在 pending，非产品代码改动）；清 `VDD_CACHE` 重读后 `ok=true,n=1` 即建流；TC572 客户端同法清缓存后正常。属既有缓存读取时序，记录备查，不改产品代码。

### 角色补测 R3/R4（N 机 FROSTIX 作被控端，按 7b/7c 同口径） — 均通过

- R3 踢人键在 N 机按下（单路）：同 7b（FROSTIX 物理 Ctrl+Alt+Shift+P → `triggered count=1 disconnected=1 paused_seconds=300`，单路会话 2 断开、钩子 `uninstalled=1`）——通过。
- R4 踢人后续（暂停/重连被拒/边界与恢复）：同 7c/7e（503 原文含 `remaining_seconds`、解除后 TC572 可重新建流；N=2 同机两路仍归 0.16）——按 7b/7c 同口径改通过。
- R1/R2 保持通过（R1 TC572→FROSTIX 串流、R2 卡 8 人工物理 Alt+Tab/Win 补证）。

### 三态结论（本次卡 12 收口）

- 主项 10 条：**通过 10 / 不通过 0 / 未验证 0 / 不适用 0 / 待定性 0**（验收 7、8、9 转最终态通过）。
- 子项 37 条：**通过 34 / 不通过 0 / 未验证 0 / 不适用 3（6g、10h、7a）/ 待定性 0**。
- 角色补测 4 条（另计）：**通过 4（R1、R2、R3、R4） / 不通过 0 / 未验证 0 / 不适用 0 / 待定性 0**。

## 六、测后还原

- FROSTIX：关闭 0.13.1 客户端（`app_left=0`、`smcore_left=0`）→ 重装 `dist\SunMoonLink-Setup-0.12.0-beta.1.exe /S`（exit=0）→ 停 `SunshineService` 拷回备份配置（`C:\sml13\card12_backup\`：`f_client_config.json`、`f_host_sunshine.conf`、`f_host_sunshine_state.json`、`f_host_apps.json`）→ 起服务 Running。
  - `C:\Program Files\SunMoonLink\sunshine.exe` = 311,932,678 B / SHA256 **`6BE62EB9440250032E809F50978C017260A69F4E5F840D40943D7EB33F98FD12`**（0.4-53）；`SunMoonLink.exe` FileVersion `0.12.0.1` / ProductVersion `0.12.0.0`；注册表 `SunMoonLink 0.12.0-beta.1`；`tools` 仅 `sunshinesvc.exe`；安装目录无 `*hotkey*`/`*kick*`/`*gui*.exe` 文件。
  - 配置还原哈希：`host_conf=6BD1D1FCD5D28A258D1976355F1963DB07FD43F237CC47766BD40C78B5091B7E`、`host_state=5A3592FE4C6F35CBBCEF809468BCFE54D7DCBBFEBC9C382A08CE63ACE8BA09CD`、`host_apps=0FE6BB2DC40F3F070B7AD5D855F505403717F744712F4C1BC133FE9150A11315`、`client_conf=8C1C67D90B738317BD6CF300F0142ACB7572A016D520B541CD94CFF940547AEC`（均与备份一致）。
  - 进程：仅 `sunshine`（PID 27912，Session 1）+ `sunshinesvc`（PID 4264，Session 0）；`SunMoonLink`/`smcore` 0；服务 Running。
- TC572：未安装任何新包（保持 0.12.0-beta.1）；临时启动的 0.12 客户端已关闭（`应用退出 before-quit reason=window closed`，`app_left=0`、`smcore_left=0`）；主机服务未动；配置仅运行期字段更新（`config.json` 测后 539339D3781230845E1AEFDE6FF5339C81B08C2434ECB829EB02141B6BE5623E，副本 `C:\sml_13\card12\t_client_config_after.json`），无手工改写。
- A 机 PC-20260803HECV：本卡未触碰（只读核对 `C:\Program Files\SunMoonLink\sunshine.exe` 仍为 0.12 `6BE62EB9…FD12`，`SunshineService` Running，仅 `sunshine` PID 18176 + `sunshinesvc` PID 1548，无客户端/smcore）。

## 七、提交 / tag / Release / 推送

- 客户端代码提交：`0.13.1-3: 外壳托盘入口与踢人键设置`（`main/host/api.js`、`main/host/index.js`、`main/tray.js`、`main/index.js`、`main/preload.js`、`app/index.html`、`package.json`、`installer/host-setup.ps1`、`tools/host-manifest.json`、`host/sunshine.exe` 等；不含 `core/third_party/moonlight-common-c` 与任何 logs）。
- 客户端收口提交：`0.13.1-4: 收口（0.13.1 版本文档、总账与出包）`（`docs\0.13-键盘与快捷键及踢人.md`、`docs\0.13-evidence\结论.md`、`docs\0.13-evidence\card12\README.md` 与 `card12\screens\`、`card12\scripts\`；logs 不入库）；tag `v0.13.1-beta.1` 指向该提交；GitHub Release（prerelease）正文含：踢人补回（Core 内热键按需装卸、注入键无效、绝不记录键内容）、外壳托盘三项、暂停剩余秒数、多用户切换平台限制说明，并附安装包与 SHA256。
- 主机仓：不打 tag，推送 `ff681101` 到 `origin/sml-base`。
