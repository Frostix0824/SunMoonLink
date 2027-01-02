# SunMoonLink 老包 0.13.1 · 卡 11/2 主机侧：踢人热键与暂停接入（重做，不带独立 exe）自测证据

- 日期：2027-01-02（UTC+8）
- 主机仓：`D:\dev_fork\Sunshine-Foundation`（`sml-base`），提交 **`ff6811010a858399ce8ee5872ba1426c82acd385`**，提交信息 `0.13.1-1: 主机侧踢人热键与暂停接入`（11 files changed, 870 insertions(+)）；`git rev-list --count upstream/master..HEAD = 40`（基线 39，差 1）；`git status --short` 空。
- 客户端仓：`D:\dev\SunMoonLink`（`main`），HEAD 仍为 `034ff2c`（0.13-9）；本证据提交只新增 `docs/0.13-evidence/card11/`，未改客户端源码与版本号。
- 结论：a–f 六项自测均通过；钩子装在 Core 进程内，按会话按需装卸；无独立 exe、无托盘图标、无 `RegisterHotKey`；代码里没有任何把按键内容落盘或上报的路径。

## 1. 主机仓提交与构建产物

- 提交改动文件：`cmake/sources/host.cmake`、`src/config.cpp`、`src/config.h`、`src/confighttp/runtime.cpp`、`src/main.cpp`、`src/nvhttp.cpp`、`src/sml/admission_gate.cpp`、`src/sml/admission_gate.h`、`src/sml/kick_hotkey.cpp`、`src/sml/kick_hotkey.h`、`src/stream.cpp`。
- 新增配置项：`kick_all_hotkey`（默认 `Ctrl+Alt+Shift+P`）、`kick_all_pause_seconds`（默认 `300`）。
- 构建命令（UCRT64 工具链，先 `$env:PATH="D:\dev_fork\toolchain\msys64\ucrt64\bin;" + $env:PATH`，改过 cmake 先 configure 再 ninja）：
  - `cmake.exe -S D:\dev_fork\Sunshine-Foundation -B D:\dev_fork\Sunshine-Foundation\build`
  - `ninja.exe -C D:\dev_fork\Sunshine-Foundation\build sunshine`
- 编译产物（仓外保留，供 0.13.1 新 manifest 条目 `release-0.4-55` 使用；本卡未登记 manifest）：
  - 路径：`D:\dev_fork\Sunshine-Foundation\build\sunshine.exe`
  - bytes：**312,153,197**
  - SHA256：**`497A79A0F20E8CDBBE069CF0A4C79FDADEBA427D28EE3CEE15F6963A9F99C909`**
  - 内嵌 version 戳：**`2027.0102.140823.dd728602.杂鱼`**（`build\version.h` 的 `PROJECT_VER`）

## 2. 测试环境与调用方式

- 主机：FROSTIX（Win11，EasyTier `10.126.126.2`），临时把新 exe 装到 `C:\Program Files\SunMoonLink\Sunshine.exe` 并起 `SunshineService`；测前装机版 `release-0.4-53` 备份在 `C:\sml13_card10\installed-sunshine-0.4-53.exe`。
- 客户端：TC572（EasyTier `10.126.126.21`），安装版 0.12.0-beta.1 `C:\Program Files\SunMoonLink\SunMoonLink.exe`，带 `--remote-debugging-port=9333`。
- 主机管理面令牌：`C:\Program Files\SunMoonLink\config\local-auth.token`，请求头 `X-Sunshine-Local-Token`，基址 `https://127.0.0.1:47990`。
- a/b/c/e 的 admission 状态调用（PowerShell 7）：

```powershell
$tok = (Get-Content 'C:\Program Files\SunMoonLink\config\local-auth.token' -Raw).Trim()
$h = @{ 'X-Sunshine-Local-Token' = $tok }
Invoke-WebRequest 'https://127.0.0.1:47990/api/runtime/admission' -Headers $h -SkipCertificateCheck
Invoke-WebRequest 'https://127.0.0.1:47990/api/runtime/admission/pause' -Method Post -Headers $h `
  -ContentType 'application/json' -Body '{"seconds":60}' -SkipCertificateCheck
Invoke-WebRequest 'https://127.0.0.1:47990/api/runtime/admission/resume' -Method Post -Headers $h -SkipCertificateCheck
```

- 主机日志查看命令：

```powershell
Get-Content 'C:\Program Files\SunMoonLink\config\sunshine.log' |
  Select-String -Pattern 'Kick hotkey|Host admission|Stopping streaming session|New streaming session|Config API'
```

- b/c/f 的客户端 `/launch` 原始响应：在 TC572 上用 Node 脚本 `C:\sml_13\card11\grab_launch.js` 走 mTLS 47984（客户端外壳同一链路）抓包，原始 XML 粘在下面（Sunshine 的 `/launch` 外层 HTTP 状态为 200，业务状态在 `<root status_code="…">` 里，下面照实保留原文）。
- 测前主机日志备份：`C:\sml13_panel\out\sunshine_before_0131.log`；证据原文收集在 `C:\sml13_panel\out\card11\`（FROSTIX）与 `C:\sml_13\card11\`（TC572），按惯例 logs 不入库。

## 3. a–f 六项读数原文

### a) 起 Core 后初始状态

`C:\sml13_panel\out\card11\b_trace.txt` 首两行（发起任何 pause 之前）：

```text
log_lines_before_pause=274
GET_before: {"paused":false,"remaining_seconds":0} http=200
```

结论：初始 `paused=false`、`remaining_seconds=0`。

### b) pause 60 秒 → 递减 → 真客户端 503 → resume 可连

`b_trace.txt` 原文：

```text
POST_pause_60: {"paused":true,"remaining_seconds":60} http=200
GET_t0: {"paused":true,"remaining_seconds":60} http=200
GET_t3: {"paused":true,"remaining_seconds":57} http=200
POST_resume: {"paused":false,"remaining_seconds":0} http=200
GET_after_resume: {"paused":false,"remaining_seconds":0} http=200
```

暂停期间真实客户端 `/launch` 被拒的主机日志原文（`host_trace_abcef.txt`）：

```text
[2027-01-02 14:17:09.973]: Info: Host admission is paused; refusing launch with 53 s remaining
[2027-01-02 14:18:15.034]: Info: Config API: admission pause requested (60 s)
[2027-01-02 14:18:21.367]: Info: Host admission is paused; refusing launch with 54 s remaining
[2027-01-02 14:18:34.105]: Info: Config API: admission resume requested
```

TC572 抓回的原始响应（`C:\sml_13\card11\b_503_launch_raw.txt`）：

```text
HTTP 200
<?xml version="1.0" encoding="utf-8"?>
<root status_code="503" status_message="当前没有连接可断开，已暂停接受新连接 60 秒，剩余 54 秒后可重试"><resume>0</resume><sunshine_error_code>HOST_ADMISSION_PAUSED</sunshine_error_code><sunshine_error_hint/><sunshine_recovery_action>wait_for_host</sunshine_recovery_action><sunshine_error_source>session</sunshine_error_source><sunshine_error_stage>admission</sunshine_error_stage><sunshine_recoverable>1</sunshine_recoverable><remaining_seconds>54</remaining_seconds></root>
```

结论：paused 时 `/launch` 返回 `status_code=503`、中文 `status_message`（无连接边界写明「当前没有连接可断开，已暂停接受新连接 60 秒，剩余 54 秒后可重试」）且带机器可读字段 `<remaining_seconds>54</remaining_seconds>`；`POST /api/runtime/admission/resume` 后状态回到 `paused=false`，客户端恢复正常建连（后续 c 项重连成功）。

### c) 真实单路会话中物理按 Ctrl+Alt+Shift+P

1. 会话建立（FROSTIX 主机日志 `host_trace_abcef.txt`）：

```text
[2027-01-02 14:38:25.890]: Info: New streaming session started [active sessions: 1]
[2027-01-02 14:38:26.033]: Info: Kick hotkey: installed=1 hotkey=Ctrl+Alt+Shift+P
[2027-01-02 14:38:26.739]: Info: First video packet sent: frame 1 (key frame), 849 ms after the session was created
```

2. 会话进行中，在 FROSTIX 本机物理键盘按下 `Ctrl+Alt+Shift+P`（非 SendInput 注入），主机日志原文：

```text
[2027-01-02 14:43:48.890]: Info: Kick hotkey: triggered count=1 disconnected=1 paused_seconds=300
[2027-01-02 14:43:48.890]: Info: Stopping streaming session 4 [client_uuid=E0BE9174-085F-4A62-B970-FE8E968B7D17, reason=host_terminate]
[2027-01-02 14:43:48.903]: Info: SmlControl: session gone, control cleared [client=E0BE9174..., name="TC572"]
[2027-01-02 14:43:49.106]: Info: Kick hotkey: uninstalled=1
```

`N=1` 真实读数：触发行 `disconnected=1`，`paused_seconds=300`；主机侧 stop reason 为 `reason=host_terminate`。

3. 触发后约 36 秒读取状态（`GET /api/runtime/admission`）：

```text
[2027-01-02 14:44:24] GET {"paused":true,"remaining_seconds":264} http=200
```

说明：读数是 14:44:24，距 14:43:48.890 触发约 36 秒，所以 `remaining_seconds=264` 而不是 300；触发当时日志明确 `paused_seconds=300`，且倒计时随读取递减。

4. 暂停期间（N=1）真实客户端 `/launch` 原始响应（`C:\sml_13\card11\c_503_n1_raw.txt`）：

```text
HTTP 200
<?xml version="1.0" encoding="utf-8"?>
<root status_code="503" status_message="已暂停接受新连接，已断开 1 个连接，剩余 222 秒后可重试"><resume>0</resume><sunshine_error_code>HOST_ADMISSION_PAUSED</sunshine_error_code><sunshine_error_hint/><sunshine_recovery_action>wait_for_host</sunshine_recovery_action><sunshine_error_source>session</sunshine_error_source><sunshine_error_stage>admission</sunshine_error_stage><sunshine_recoverable>1</sunshine_recoverable><remaining_seconds>222</remaining_seconds></root>
```

主机侧对应拒绝日志：

```text
[2027-01-02 14:43:55.403]: Info: Host admission is paused; refusing launch with 294 s remaining
[2027-01-02 14:43:58.664]: Info: Host admission is paused; refusing launch with 291 s remaining
[2027-01-02 14:44:04.895]: Info: Host admission is paused; refusing launch with 284 s remaining
[2027-01-02 14:44:16.133]: Info: Host admission is paused; refusing launch with 273 s remaining
[2027-01-02 14:44:27.437]: Info: Host admission is paused; refusing launch with 262 s remaining
[2027-01-02 14:45:07.635]: Info: Host admission is paused; refusing launch with 222 s remaining
```

5. resume 后：

```text
[2027-01-02 14:45:14.478]: Info: Config API: admission resume requested
[2027-01-02 14:45:45.523]: Info: New streaming session started [active sessions: 1]
[2027-01-02 14:45:45.682]: Info: Kick hotkey: installed=1 hotkey=Ctrl+Alt+Shift+P
[2027-01-02 14:45:46.365]: Info: First video packet sent: frame 1 (key frame), 842 ms after the session was created
```

`POST /api/runtime/admission/resume` 返回 `{"paused":false,"remaining_seconds":0} http=200`，GET 同值。TC572 重连后 core 日志（`C:\sml_13\card11\c_after_resume.txt`）摘录：

```text
recv: lastPktAgo=3ms bytes=4392 q=0 fps=75.0
recv: lastPktAgo=0ms bytes=4428 q=1 fps=80.0
VSTAT1 win=1000 dec=76 lost=0 mg=-1 mx=-1 t=13927
VSTAT recv=230 req=1152 err=0 gap=30 ses=1 ... 收到=772 解码=771 显示=771 队列峰值=1 帧率=77.2 分辨率=2560x1440
consistency: ok
```

客户端 app 日志（同文件）显示 `[SMLClaim] ... duration_ms=82 ok=1 code=- verdict=ok`、`render:mount 拉起 key=tab2`，重建成功。

6. 客户端断开日志的诚实说明：
   - 主机侧 stop reason 原文有：`Stopping streaming session 4 [client_uuid=E0BE9174-085F-4A62-B970-FE8E968B7D17, reason=host_terminate]`。
   - 客户端侧，原会话 core 子进程退出后自动重连立即以同名日志文件 `core-tab1-20270102.log` 重新打开并覆盖，原 core 的 `LiStopConnection` 段未保留，因此不能编造该段原文。留存的客户端侧证据是 app 日志（`C:\sml_13\card11\c_client_reconnect_fail.txt`）：断开后 5 次重连全部失败，节选原文：

```text
[2027-01-02T06:43:42.114Z] [INFO] render:mount 退出 key=tab1 code=0 signal=null
[2027-01-02T06:43:43.448Z] [WARN] core: /launch OK | /launch 没有给出 RTSP 会话 | 失败。非交互模式（stdin 不是控制台）：不等待重试，直接退出，由主进程按退出码分类
...
[2027-01-02T06:44:15.481Z] [WARN] 自动重连终态 detail=other reason=peer-lost err=exit code 3
[2027-01-02T06:44:15.482Z] [ERROR] 自动重连 5 次失败 key=tab1 lastErr=exit code 3
```

   这 5 次重连与主机侧 5 条 `Host admission is paused; refusing launch ...` 对应；resume 后重建成功。

7. 截图：
   - `screens/01_session_before_trigger.png`：TC572 端看到的真实会话画面（FROSTIX 桌面 + 本机物理按键提示窗，右上角「1 个会话」，时间 14:35，按下之前）。
   - `screens/02_after_resume.png`：resume 后 TC572 重连成功的截图。界面右上角显示「2 个会话」是客户端遗留的旧 tab1 + 新 tab2 两个标签计数；主机侧日志只接受了 1 路（`New streaming session started [active sessions: 1]`），活动会话在 tab2（`core-tab2` 的 `VSTAT1 ... dec=76 lost=0`）。

### d) 注入键对照（SendInput 同组合键不得触发）

注入脚本：`scripts/inject_combo.ps1`（`Add-Type` 调 `user32.dll SendInput`，`INPUT` size=40；按键序列 Ctrl、Alt、Shift、P）。运行命令：

```powershell
powershell -ExecutionPolicy Bypass -File C:\sml13_panel\out\card11\inject_combo.ps1
# 输出：sent size=40 lastRet=1 err=0
```

注入时（14:18:46 起的真实会话仍在进行）主机日志原文：

```text
[2027-01-02 14:19:48.849]: Info: Kick hotkey: injected filtered count=1
[2027-01-02 14:19:49.003]: Info: Kick hotkey: injected filtered count=2
```

结果：主机无 `triggered`、无 `Stopping streaming session`，`GET /api/runtime/admission` 仍为 `{"paused":false,"remaining_seconds":0} http=200`，会话继续运行直到后续由 `POST /api/runtime/sessions/stop` 正常结束（14:36:44.589）。日志只有被注入位过滤计数增加，不含键名、VK 值、键序列或时间序列。

（说明：测试过程中为尝试模拟物理键还额外发过两组注入，14:36:33/34 与 14:38:38 的 `injected filtered count=3..6`，同样全部被注入位过滤、未触发；不纳入 d 项主读数。）

### e) 钩子生命周期（按需装卸）

来自 `host_trace_abcef.txt` 原文：

```text
# 空闲未开会话：无任何 installed=1（14:14:07 ~ 14:18:46 只有 Config API 与拒绝日志）
[2027-01-02 14:18:46.491]: Info: New streaming session started [active sessions: 1]
[2027-01-02 14:18:46.648]: Info: Kick hotkey: installed=1 hotkey=Ctrl+Alt+Shift+P

# 会话结束（POST /api/runtime/sessions/stop）→ 立即卸钩子
[2027-01-02 14:36:44.589]: Info: Config API: session termination requested from local panel
[2027-01-02 14:36:44.589]: Info: Stopping streaming session 1 [client_uuid=E0BE9174-085F-4A62-B970-FE8E968B7D17, reason=host_terminate]
[2027-01-02 14:36:44.762]: Info: Kick hotkey: uninstalled=1

# 新会话 → 再装
[2027-01-02 14:36:51.315]: Info: New streaming session started [active sessions: 1]
[2027-01-02 14:36:51.466]: Info: Kick hotkey: installed=1 hotkey=Ctrl+Alt+Shift+P

# 客户端断开 → 卸
[2027-01-02 14:37:31.485]: Info: CLIENT DISCONNECTED
[2027-01-02 14:37:31.485]: Info: Stopping streaming session 2 [client_uuid=E0BE9174-085F-4A62-B970-FE8E968B7D17, reason=control_disconnect]
[2027-01-02 14:37:31.606]: Info: Kick hotkey: uninstalled=1

# 物理踢人触发后 → 卸
[2027-01-02 14:43:48.890]: Info: Kick hotkey: triggered count=1 disconnected=1 paused_seconds=300
[2027-01-02 14:43:49.106]: Info: Kick hotkey: uninstalled=1

# 每次会话开始/结束均成对出现；最后一次（post-resume）会话 14:46:11 经接口结束后：
[2027-01-02 14:46:11.420]: Info: Stopping streaming session 5 [client_uuid=E0BE9174-085F-4A62-B970-FE8E968B7D17, reason=host_terminate]
[2027-01-02 14:46:11.630]: Info: Kick hotkey: uninstalled=1
# 之后空闲到 14:46:55 服务停启，日志无新的 installed=1
```

结论：无会话不装、会话开始 `installed=1`、会话结束 `uninstalled=1`、空闲不常驻。

### f) 尝试造两路：第二路 `/launch` 返回 400

在单路会话进行中，从 TC572 用 mTLS 47984 再发一次 `/launch?rikey=abc&rikeyid=1&localAudioPlayMode=1&appid=1`，原始响应（`C:\sml_13\card11\f_400_raw.txt`）：

```text
HTTP 200
<?xml version="1.0" encoding="utf-8"?>
<root status_code="400" status_message="An app is already running on this host"><resume>0</resume></root>
```

未改动 `proc::proc.running() > 0` 单应用限制；N=2 属 0.16 多控，本卡只留此证据。

## 4. 键内容 0 落盘 / 0 上报检索证明

检索位置：`D:\dev_fork\Sunshine-Foundation`，提交树 `ff681101`。以下命令均实际执行，输出为空（`exit=1` = git grep 无匹配）：

```powershell
cd D:\dev_fork\Sunshine-Foundation

git grep -n -E "RegisterHotKey[[:space:]]*\(" -- src cmake
# exit=1（0 命中，未使用 RegisterHotKey）

git grep -n -i "sml-hotkey" -- src cmake tools
# exit=1（0 命中，无独立 exe）

git grep -n -E "(BOOST_LOG|std::cout|std::cerr|printf|puts).*(vkCode|virtual_key|scanCode|key_info|dwExtraInfo)" -- src/sml/kick_hotkey.cpp
# exit=1（0 命中）

git grep -n -E "(ofstream|fopen|WriteFile|CreateFile|socket|sendto|connect|curl|request|telemetry).*(vkCode|virtual_key|scanCode|key_info|dwExtraInfo)" -- src/sml/kick_hotkey.cpp
# exit=1（0 命中）

git grep -n -E "(vkCode|virtual_key|scanCode|key_info|dwExtraInfo).*(BOOST_LOG|std::cout|std::cerr|printf|puts|ofstream|fopen|WriteFile|CreateFile|socket|sendto|connect|curl|request|telemetry)" -- src/sml/kick_hotkey.cpp
# exit=1（0 命中，反向顺序同样无命中）

git grep -n "BOOST_LOG" -- src/sml/kick_hotkey.cpp
# exit=0，仅 4 行，均为卡面允许的三类日志：
```

`BOOST_LOG` 全部 4 行原文：

```text
src/sml/kick_hotkey.cpp:315:      BOOST_LOG(info) << "Kick hotkey: triggered count="sv << trigger_total
src/sml/kick_hotkey.cpp:337:            BOOST_LOG(info) << "Kick hotkey: injected filtered count="sv << injected_filtered_total;
src/sml/kick_hotkey.cpp:381:      BOOST_LOG(info) << "Kick hotkey: installed=1 hotkey="sv << active_combo.name;
src/sml/kick_hotkey.cpp:390:      BOOST_LOG(info) << "Kick hotkey: uninstalled=1"sv;
```

说明：钩子只在内存里比较虚拟键码集合判断是否为配置组合键；`vkCode` 没有任何落盘、日志、网络上报路径，日志里也不出现 VK 值、键序列或时间序列；仅打印配置组合键名（如 `Ctrl+Alt+Shift+P`）。

## 5. 平台限制（不记缺陷）

多用户切换时钩子只挂在当前活动桌面，其他登录会话里按不到，属平台限制，不记缺陷。（已写在 `src/sml/kick_hotkey.h:11`。）

## 6. 测后现场还原

- FROSTIX 装机版已从备份还原为 `release-0.4-53`：
  - `C:\Program Files\SunMoonLink\Sunshine.exe`：bytes **311,932,678**，SHA256 **`6BE62EB9440250032E809F50978C017260A69F4E5F840D40943D7EB33F98FD12`**。
  - `SunshineService` 状态 **Running**（StartType=Automatic）；主机进程 `sunshine` PID 31604，路径 `C:\Program Files\SunMoonLink\Sunshine.exe`；启动日志 `[2027-01-02 14:47:04.861]: Info: Sunshine version: 2026.1230.200041.23cc05cd`。
  - 无残留 `SunMoonLink` 客户端进程、无残留测试辅助进程（press_prompt / receiver / fake_phys / flagstrip）。
- TC572：测试客户端进程已全部关闭（`Get-Process SunMoonLink` 为空，无 `--host 10.126.126.2` 残留子进程）。
- 新构建 exe 仍保留在 `D:\dev_fork\Sunshine-Foundation\build\sunshine.exe`，未覆盖客户端仓库 `host\sunshine.exe`，未登记 `tools/host-manifest.json`（留给卡 12）。
- 本卡未出包、未打 tag、未建 Release、未改客户端源码与版本号。
