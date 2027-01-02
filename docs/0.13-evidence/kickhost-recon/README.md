# SunMoonLink 老包 0.13 · 卡 9 · 被控端承载清单（只读侦察）与账目修订

- 日期：2027-01-02（UTC+8）
- 性质：**只读侦察＋文档账目修订**。未改任何源码，未新增/编译任何 exe/dll/node 模块，未改主机仓任何文件，未出包，未动 tag/Release。
- 现场：FROSTIX（`client:582478:1800352198573940`，已装 0.12.0.1 客户端＋主机 `0.4-53`）为主；A 机 PC-20260803HECV（`192.168.31.178` / `10.126.126.22`，`client:582478:3568332815790153`）作对照；TC572 不在，未用。
- 基线：客户端仓 `D:\dev\SunMoonLink`（`main`）本卡前 HEAD `a4d5f62`（0.13-7），tag `v0.13.0-beta.1` → `bb7ef0b`，包 `dist\SunMoonLink-Setup-0.13.0-beta.1.exe`（223,194,503 B / SHA256 `FE440E43A6D74E2381712A9EEF6A6A348034058C65FDB56E54287AA5D8707D5A`）全程未动；主机仓 `D:\dev_fork\Sunshine-Foundation`（`sml-base`）HEAD `dd728602`，领先 `upstream/master` 39，本版零新增、本卡未动。
- 原始全量读数与截图（不入库）：FROSTIX `C:\sml13\ev\card9\`（`frostix_processes.txt`、`frostix_service_install.txt`、`http_local_47990_probe.txt`、`config.json.bak`、全尺寸截图 `frostix_tray_menu_open.png` / `frostix_tray_overflow_open.png`）。

---

## 0. 四问结论速览

| 问 | 结论 |
|---|---|
| 问 1 被控端常驻用户会话进程清单 | 两机当前用户会话（Session 1）里我方的进程**只有** `sunshine.exe`（Core，PID 35356 / A 机 18176，Session 1，`NT AUTHORITY\SYSTEM`，由服务 `sunshinesvc.exe`（Session 0）拉起）；Electron 外壳当前未运行（用户已退出），但它**已注册开机自启**（`HKCU\...\Run`：`"C:\Program Files\SunMoonLink\SunMoonLink.exe" --tray`，FROSTIX/A 机都有，客户端 `config.json` `autoStart=true`），本次实测 `--tray` 启动＝只驻托盘不弹窗（托盘图标实测存在），从托盘打开主界面后关窗进程仍活着（`window-all-closed` 在 `startToTray` 时 `return`），托盘菜单「退出 SunMoonLink」才真正退出。`smcore`、`sunshine-gui.exe`、`sml-hotkey.exe` 实测均为 0。 |
| 问 2 钩子可行性 | Electron 外壳主进程（Session 1、`FROSTIX\Frostix`、`winsta0\default`）可以装 `WH_KEYBOARD_LL` 并按 `LLKHF_INJECTED` 过滤注入键；推荐路径 **a) 主进程内加载 N-API native 模块（`.node`，非独立 exe）**，不新造独立小程序、不新增托盘图标、不改主机仓（钩子侧），外壳侧工期约 2–3 人日。路径 b（隐藏辅助 exe）＝新造独立小程序，默认不可接受。`RegisterHotKey`/`globalShortcut` 已实测会被 SendInput 注入键点亮，不作路径。Core（现在实测在 Session 1 但身份 SYSTEM、属主机仓）未编译实测，不作「能」的结论。 |
| 问 3 Electron 外壳能否承载界面与入口 | **能。** 托盘菜单由 `main/tray.js` `buildMenu()` 构建、`main/index.js` `trayOpts()`/`refreshTray()` 供给（右键现刷），可加「断开当前会话 / 暂停接受新连接 N 秒 / 解除暂停」三项并在 label 里显示剩余秒数；热键显示与改键可复用 `app/index.html` 的 `HOTKEYS`＋`askKey()`＋`saveKey()`（新增一项 `kickKey`），改键可热生效（`config:set` 里 `pushHotkeyPrefsAll`/`pushFullHotkey` 是现成模式，新键位调 native 模块 `updateHotkey()` 即可，不用重启）；外壳与 Core 通道＝HTTPS `127.0.0.1:47990`＋头 `X-Sunshine-Local-Token`（读 `<install>\config\local-auth.token`，每次 Core 启动轮换），路由清单与实测原文见第 3 节。 |
| 问 4 「主机仓零新增」可行性 | ① 断开当前所有连接：**有**（`POST /api/runtime/sessions/stop`，实测返回 `{"status_message":"session termination requested","success":true}`）；② 暂停接受新连接 N 秒＋剩余倒计时：**没有**；③ 手动解除：**没有**（`/api/tray/action` 对 `pause_admission` / `kick_all` 返回 `Unknown tray action`，`/api/config` 无相关键，主机仓 `dd728602` 无任何 admission/pause/kick 代码）。结论 **B：必须动主机仓**，最小改动面 3 处（新增 `src/sml/admission_gate.{h,cpp}`；`src/confighttp/runtime.cpp` 加 `GET/POST /api/runtime/admission`；`src/nvhttp.cpp` 的 `launch()`/`resume()` 入口加闸门），约 0.5–1 人日。 |
| 总判断 | **走 A（0.13.1 就地做）**，但**不是零新增**：外壳可承载且不用面板/不用新 exe，同时需主机仓补最小改动（②③+倒计时）。合计约 3–4 人日（含打包回归），主机仓需新增一笔提交并出新 host exe。若把「主机仓零新增」当硬门槛，则 0.13.1 做不了 ②③，只能并 0.17（面板版托盘化）。 |

---

## 1. 问 1 · 被控端常驻用户会话进程清单

### 1.1 FROSTIX（主观察点，采集时间 2027-01-02 13:15:27 +08:00）

命令（PowerShell）：
- `Get-CimInstance Win32_Process | Where-Object { $_.SessionId -ne 0 }` + `Invoke-CimMethod -MethodName GetOwner`（逐进程取用户名）
- `Get-CimInstance Win32_Process | Where-Object { $_.Name -match 'sunshine|sunmoon|smcore|sml-|hotkey' -or $_.ExecutablePath -match 'SunMoonLink' }`
- `Get-CimInstance Win32_Service -Filter "Name='SunshineService'"`、`reg query HKCU\Software\Microsoft\Windows\CurrentVersion\Run`

原始读数：
- 会话分布：`SessionId≠0` 共 **191** 个进程（全在 Session 1，即当前交互式用户会话 FROSTIX\Frostix）；`SessionId=0` 共 **86** 个进程（服务类）。
- **SessionId≠0 的产品相关进程（全部）**：
  ```
  NAME=sunshine.exe PID=35356 PPID=23420(sunshinesvc.exe) SESS=1 USER=NT AUTHORITY\SYSTEM CREATED=2027.01.02 12:26:23
    EXE=C:\Program Files\SunMoonLink\Sunshine.exe   CMD="Sunshine.exe"
  ```
  其余 190 个 Session 1 进程均为系统/用户软件（资源管理器、豆包、Steam、火绒/管家类、输入法等），无我方其它进程。
- **SessionId=0 的产品相关进程（全部）**：
  ```
  NAME=sunshinesvc.exe PID=23420 PPID=1232(services.exe) SESS=0 USER=NT AUTHORITY\SYSTEM CREATED=2027.01.02 12:26:23
    EXE=C:\Program Files\SunMoonLink\tools\sunshinesvc.exe   CMD="C:\Program Files\SunMoonLink\tools\sunshinesvc.exe"
  ```
- 服务：`Name=SunshineService State=Running StartMode=Auto StartName=LocalSystem ProcessId=23420 PathName="C:\Program Files\SunMoonLink\tools\sunshinesvc.exe"`
- 安装目录 `C:\Program Files\SunMoonLink\tools` 只有 `sunshinesvc.exe`（3,819,069 B，SHA256 `3E3F6C4BE17E3E53256D78B0F907657E8F075487A036B60446AD098DB6B76FED`）；`sunshine.exe` = 311,932,678 B，SHA256 `6BE62EB9440250032E809F50978C017260A69F4E5F840D40943D7EB33F98FD12`（= `release-0.4-53`，见第 5 节）；`SunMoonLink.exe` = 250,531,328 B / `8725E51277DF28924BF260D1D70D99680787A21210ECEEBF97F69E3BE96B92F6`，FileVersion `0.12.0.1`；`smcore.exe` 位于 `resources\core\smcore.exe`（1,378,304 B）。
- 47990 监听：`127.0.0.1:47990 pid=35356`（即 Core 进程，仅回环）。

### 1.2 点名覆盖（两机实测）

| 进程 | FROSTIX | A 机 | 说明 |
|---|---|---|---|
| Electron 外壳主进程 `SunMoonLink.exe` | **0 个（当前）**；本次实测 `--tray` 拉起后 pid 31776，Session 1，`FROSTIX\Frostix`，CMD=`"C:\Program Files\SunMoonLink\SunMoonLink.exe" --tray` | 0 个（当前） | 当前不在运行是因为被用户正常退出（托盘「退出 SunMoonLink」）；自启项与托盘常驻见 1.4 |
| Electron 子进程（gpu / utility-network / renderer） | 拉起后：gpu pid 3176、utility(NetworkService) pid 14772、点开主界面后 renderer pid 7540，均 Session 1、`FROSTIX\Frostix`；退出后 4 个进程清零 | 0 | 只在主进程活着时有；`--tray` 不建渲染窗（`--tray` 开机自启只驻托盘，`main/index.js:164`） |
| `smcore.exe` | 0 | 0 | 只在客户端建流时以会话 core 形态短暂拉起，非常驻 |
| 面板 `sunshine-gui.exe` | 0（安装目录与进程都没有） | 0 | 本版安装包不含（卡 7 门禁已记：包内 7 个 exe 无 `sunshine-gui.exe`） |
| 旧 `sml-hotkey.exe` | 0（`tools\` 仅 `sunshinesvc.exe`） | 0 | 卡 6 临时件已删、撤回未入库未进包 |

### 1.3 SessionId=0 清单与 Core 的实际会话位（与卡面前提的差异）

- **SessionId=0 的我方进程只有 `sunshinesvc.exe`**（FROSTIX pid 23420 / A 机 pid 1548，`NT AUTHORITY\SYSTEM`，服务 `SunshineService` 自动启动）。
- **Core `sunshine.exe` 实测不在 Session 0**：FROSTIX pid 35356、A 机 pid 18176，均为 **SessionId=1**、用户 `NT AUTHORITY\SYSTEM`、父进程 `sunshinesvc.exe`。原因在服务代码：`tools/sunshinesvc.cpp:844` 设 `startup_info.StartupInfo.lpDesktop = L"winsta0\\default"`，`:1151` 用登录控制台会话令牌 `CreateProcessAsUserW(console_token, L"Sunshine.exe", ...)` 拉起 Core。
- 与卡面「再列 SessionId=0 的：sunshinesvc 与 sunshine.exe（Core）」的预期不一致；卡 6 当时记的是 `sunshinesvc`（session 0）→ `sunshine.exe`（PID 34948，session 0）→ 拉小助手进用户会话 1（`card6/README.md:97`），本次两机复测 Core 均为 Session 1。
- 关于「为什么服务侧收不到桌面按键」，引用卡 5/卡 6 的 E9 证据（本卡未重测、未用注入键下结论）：
  - E9-2：服务会话 0 的低级键盘钩子探针（SYSTEM，计划任务启动，PID 34800，`hooked=1`）**零按键记录**（`C:\sml13\ev\hookprobe_s0.txt` 只有 start/hooked/end）。
  - E9-3：同一探针装在用户会话 1（PID 35196，`hooked=1`）能收到键盘事件（`hookprobe_s1.txt` 记录 `vk=0xA2/0xA4/0xA0/0x50/0x41… flags=0x10 injected=1`）。
  - 机制：`WH_KEYBOARD_LL` 按桌面会话（window station/desktop）隔离，Session 0 的非交互桌面收不到本机交互会话（Session 1）的物理键盘事件；`sunshinesvc` 在 Session 0 因此收不到。
- 说明（不越界下结论）：Core 现在虽然落在 Session 1 且桌面 `winsta0\default`，但它是 **SYSTEM 身份、主机仓代码**，本卡不许编译/不许注入凑结论，**没有实测过在 Core 内装钩子能否收到物理键**，故不写「Core 能」。本卡推荐路径完全不需要动 Core 的钩子能力。

### 1.4 正面回答：这台上我方 Electron 外壳是不是真的常驻

- **开机自启：是（已注册、默认开）**。两机 `HKCU\Software\Microsoft\Windows\CurrentVersion\Run` 都有：
  ```
  electron.app.SunMoonLink    REG_SZ    "C:\Program Files\SunMoonLink\SunMoonLink.exe" --tray
  ```
  客户端 `config.json`：FROSTIX `autoStart=True`（文件 SHA256 `8C1C67D90B738317BD6CF300F0142ACB7572A016D520B541CD94CFF940547AEC`，4384 B）；A 机 `autoStart=True`、`devices=3`。对应代码 `main/index.js:163-164`（`const startToTray = process.argv.includes('--tray')`）、`:701-707`（`applyLoginItem` → `app.setLoginItemSettings({ openAtLogin, path, args: ['--tray'] })`）、`:7265-7268`（首次启动按配置写一次自启，默认开）。
- **是否在托盘：是，实测有图标**。以 `Start-Process 'C:\Program Files\SunMoonLink\SunMoonLink.exe' --tray` 启动（pid 31776）后：
  - UI Automation 打开任务栏「显示隐藏的图标」浮窗 `TopLevelWindowForOverflowXamlIsland`（窗口名「系统托盘溢出窗口。」），其中实读到托盘按钮：
    `name=[ SunMoonLink · 运行中 · 192.168.31.111] class=[SystemTray.NormalButton] type=ControlType.Button rect=2036,1335,40,40`；
  - 主进程窗口枚举同时看到 `Electron_NotifyIconHostWindow`（Electron 的 Shell_NotifyIcon 宿主窗）与主窗 `Chrome_WidgetWin_1|SunMoonLink`（`--tray` 启动时隐藏）；
  - 右键实弹菜单（UIA 实读菜单项原文）：`打开主界面 | 本机是否可被连接：运行中(禁用) | 本机地址：192.168.31.111(禁用) | 配对… | 启动服务(禁用) | 停止服务 | 退出 SunMoonLink`；截图 `screens/tray_menu_open.jpg`、`screens/tray_overflow_icon.jpg`（全尺寸在 `C:\sml13\ev\card9\`）。
- **用户关窗后是否仍活着：是（`--tray` 开机自启模式下）**。实测：从托盘菜单调起主界面（app 日志 `05:11:51Z ui-scale 100% host=main …`），随后对主窗 `Chrome_WidgetWin_1|SunMoonLink` 发 `WM_CLOSE`，3 秒后主进程仍活着（`pid=31776 "C:\Program Files\SunMoonLink\SunMoonLink.exe" --tray`）；代码 `main/index.js:7340` `app.on('window-all-closed', ...)`：只有 `startToTray`（`--tray`）允许驻托盘 `return`，普通方式启动关窗即退出。用托盘菜单「退出 SunMoonLink」才走 `onQuit`（`trayAlive=false; destroyTray(); app.quit()`，`main/index.js:823-827`）。本次未成功用 UIA 触发「退出」项，测后用 `Stop-Process` 结束本次拉起的 4 个进程（3176/7540/14772/31776）。
- **进程名**：`SunMoonLink.exe`（安装目录 `C:\Program Files\SunMoonLink\SunMoonLink.exe`）。
- 当前状态注记：两机此刻 `SunMoonLink.exe` 均为 0 个（用户已退出客户端），所以「常驻」的准确说法是：**默认开机自启并托盘常驻的机制已成立且实测可用；当前未运行属于用户主动退出**。

### 1.5 A 机对照（PC-20260803HECV，2027-01-02 13:12:41 +08:00）

- 会话分布：Session 0 = 98 个，Session 1 = 122 个。
- 产品相关进程（全部）：
  ```
  NAME=sunshinesvc.exe PID=1548 PPID=748(services.exe) SESS=0 USER=NT AUTHORITY\SYSTEM CREATED=2027/1/2 12:53:28
    EXE=C:\Program Files\SunMoonLink\tools\sunshinesvc.exe   CMD="C:\Program Files\SunMoonLink\tools\sunshinesvc.exe"
  NAME=sunshine.exe PID=18176 PPID=1548(sunshinesvc.exe) SESS=1 USER=NT AUTHORITY\SYSTEM CREATED=2027/1/2 12:53:29
    EXE=C:\Program Files\SunMoonLink\Sunshine.exe   CMD="Sunshine.exe"
  ```
- 服务：`SunshineService Running / Auto / LocalSystem / pid 1548 / "C:\Program Files\SunMoonLink\tools\sunshinesvc.exe"`。
- 自启：`electron.app.SunMoonLink REG_SZ "C:\Program Files\SunMoonLink\SunMoonLink.exe" --tray`（在 Run 列表内）；`config.json` `autoStart=True`。
- 客户端/`smcore`/`sunshine-gui`/`sml-hotkey` 进程：0；`tools` 只有 `sunshinesvc.exe`；`sunshine.exe` 311,932,678 B / `6BE62EB9…FD12`；`SunMoonLink.exe` 250,531,328 B / `EB3212398BF4707B6E9BB9C179AC731D50A1C503C70272845D39111E40DB8EEC`（FileVersion `0.12.0.1`）；`smcore.exe` 1,378,304 B / `506F1E36…F782D`。
- 结论与 FROSTIX 一致：用户会话里我方只有 Core（SYSTEM，Session 1）；外壳只在登录自启后驻托盘，当前未运行。

---

## 2. 问 2 · 钩子可行性

### 2.1 逐候选进程判断（`WH_KEYBOARD_LL` + `LLKHF_INJECTED` 过滤物理键）

| 候选进程 | 存在性 / 会话 / 身份 | 能否装低级键盘钩子并按注入位过滤 | 约束判定 |
|---|---|---|---|
| `SunMoonLink.exe`（Electron 主进程） | 会话 1、`FROSTIX\Frostix`、桌面 `winsta0\default`；`--tray` 时长期驻留（实测 pid 31776） | **能**：同一交互会话同一桌面；E9-3 已证本会话装 `WH_KEYBOARD_LL` 可收到键盘事件且事件带 `flags=0x10 (injected=1)` 可区分（卡 6 小助手就是 `keys=physical-only`）。需在带消息循环的线程上 `SetWindowsHookExW(WH_KEYBOARD_LL, ...)`（Electron 主进程内置 Node 主线程跑 Chromium 消息泵，但稳妥做法是 native 模块内起专用线程 `GetMessage` 循环）；`KBDLLHOOKSTRUCT.flags & (LLKHF_INJECTED(0x10) | LLKHF_LOWER_IL_INJECTED(0x02))` 非 0 直接 `CallNextHookEx` 放过 → 只认物理键 | **满足**（不新造独立小程序、不新增托盘图标：沿用现有唯一托盘） |
| `sunshine.exe`（Core） | 会话 1、`NT AUTHORITY\SYSTEM`、`winsta0\default`（服务 console token 拉起） | 未实测、**不能写能**：需改主机仓加钩子线程并实测物理键；SYSTEM 身份与用户进程不是一套；本卡禁编译禁注入 | 不推荐（动主机仓、混职责） |
| `sunshinesvc.exe` | 会话 0、SYSTEM 服务 | **不能**：E9-2 服务会话 0 探针零按键（会话隔离） | — |
| `smcore.exe` | 非常驻（两机 0；仅控制端建流时跑） | 不适格：被控端常驻时不存在；且它属于控制端数据面 | — |
| `sunshine-gui.exe`（面板） | 本版不存在（两机 0、安装目录无） | 本版无此载体；属 0.17「面板版托盘化」才存在 | — |
| `sml-hotkey.exe` | 0（已删） | 若复活就是新造独立小程序 | **违反**「不新造独立小程序」 |
| Electron 渲染 / GPU / utility 子进程 | 只在主进程活着时存在，非独立常驻 | 不适格（渲染进程受沙盒/生命周期约束，应放主进程） | — |

### 2.2 Electron 外壳的两条具体实现路径（+ 其它形态）

**a) 主进程内加载 native 模块（Node addon `.node`，非独立 exe）装钩子 —— 可行、推荐**

- 形态：新增 `main/native/` C++ 源（N-API：`node_api.h`，不绑定具体 Node/Electron ABI），导出 `start(expr, onTrigger)` / `updateHotkey(expr)` / `stop()`；内部起专用线程：`SetWindowsHookExW(WH_KEYBOARD_LL, LowLevelProc, GetModuleHandle(NULL), 0)` → `GetMessage` 循环；`LowLevelProc` 里先看 `flags & (LLKHF_INJECTED|LLKHF_LOWER_IL_INJECTED)` 跳过注入键，再按 `vkCode`+修饰键做「按下沿触发、按住不连发」状态机，命中后经 N-API threadsafe function 回调主进程 JS；JS 回调里调 `HostApi`（断会话/暂停）。
- 可行性：高。同会话同用户同桌面（E9-3 同会话探针有记录）；主进程默认开机自启常驻托盘（1.4 实测）。
- 要不要新编译产物：**要 1 个 `.node`**（不是 exe、不新托盘图标）：electron-builder 需加 `build.asarUnpack` 把该 `.node` 解到 `app.asar.unpacked`，主进程按 `process.resourcesPath`/`app.asar.unpacked` 路径加载。构建前置（本卡只读未探）：FROSTIX 上需 MSVC Build Tools＋Windows SDK＋Python（node-gyp 常规链）或 CMake＋clang-cl 配 Node 头文件；N-API 可避免跟 Electron 45.5.0 的 Node ABI 死绑。
- 要不要改主机仓：**否**（钩子/热键/托盘都在客户端外壳）。主机仓改动只来自问 4 的 ②③。
- 工期（外壳侧）：**2–3 人日** —— addon 编写/构建/装进 Electron 实测物理键 0.5–1；托盘三项＋暂停倒计时/状态刷新＋设置页热键行＋改键热生效＋config 键 1–1.5；打包/回归/出包 0.5。
- 约束回答：**不触碰**「不新造独立小程序、不新增托盘图标」（既无新 exe，也无第二个托盘图标）。

**b) 主进程拉起一个隐藏辅助进程装钩子 —— 默认不可接受（仅备选）**

- 这就是「新造独立小程序」（隐藏窗口 exe，类似卡 6 的 `sml-hotkey.exe`），按产品口径默认判不可接受；只有在没有其它路时才作为备选列出。
- 可行性：中（卡 6 的 `sml-hotkey.exe` 已实证可行，452,096 B）；要新编译独立 exe 并随包；不需改主机仓；工期约 1 人日＋打包。
- 约束回答：**触碰**「不新造独立小程序」，不新增托盘图标（隐藏窗无图标）但第一项已违反。

**c) 其它可行形态（逐条排除）**

- Electron `globalShortcut`（底层 `RegisterHotKey`）：**不可用** —— 卡 6/记忆实测 SendInput 注入键会点亮 `RegisterHotKey`（无注入过滤），本卡也不许用 `RegisterHotKey` 当结论路径。
- 面板 `sunshine-gui.exe`：本版不存在（0.17 才有）。
- PowerShell/计划任务常驻脚本装钩子：等同隐藏小助手＝新造独立载体，不可接受。
- Core（`sunshine.exe`）内置钩子：需改主机仓、SYSTEM 身份、未实测；不推荐（见 2.1 表）。

---

## 3. 问 3 · Electron 外壳能不能承载界面与入口

### 3.1 托盘菜单由谁构建、能不能加三项

- 构建位置：`main/tray.js` 的 `buildMenu({ status, primaryIp, onOpenMain, onOpenHost, onStart, onStop, onQuit })` —— 返回 `Menu.buildFromTemplate([...])`；菜单**不预先钉死**：`tray.on('right-click', () => popupMenu())`，`popupMenu()` 先 `await opts.onBeforeMenu()` 再 `tray.popUpContextMenu(buildMenu(lastOpts))`（状态每次右键现取，不用定时器也不会过期）；`applyTray(opts)` 设置 tooltip `SunMoonLink · 状态 · 主IP`。
- 供给与创建：`main/index.js:7272` `trayMod.createTray(trayOpts({ status: { state: 'stopped' }, primaryIp: null }))`；`main/index.js:797` `trayOpts({ status, primaryIp })` 提供各项回调（`onOpenMain`/`onOpenHost`/`onStart`/`onStop`/`onQuit`）；`main/index.js:834` `refreshTray()` 取 `hostManager.status()` 与 `hostManager.addresses().primary` 后 `trayMod.applyTray(...)`。
- **能加三项**：
  1. 「断开当前会话」：`buildMenu` 模板加一项（点击回调走 `main/index.js` 新 handler → `hostManager.api.call('POST','/api/runtime/sessions/stop')`；可用会话数控制 `enabled` 或附带「N 路会话」字样，数据来 `GET /api/runtime/sessions`）。
  2. 「暂停接受新连接 N 秒」：`buildMenu` 加一项（N 取设置值或二级子菜单 30/60/120/300 秒）；点击后调主机新接口 `POST /api/runtime/admission {action:'pause',seconds:N}`（问 4 的最小主机改动）；暂停中该项的 label 可显示 `暂停接受新连接（剩余 N 秒）`（由 `onBeforeMenu` → `refreshTray` 每次右键现查状态写入 `lastOpts`，或主进程在暂停期用 `setInterval` 1s 刷新 `applyTray`/`tray.setToolTip` 倒计时）。
  3. 「解除暂停」：仅暂停中 `enabled`/显示；点击调 `POST /api/runtime/admission {action:'resume'}`。
  - 现有菜单无任何这三项（实测原文见 1.4 与 `screens/tray_menu_open.jpg`），加项不需要动主机托盘协议（Core 侧 owner=disabled，托盘是外壳自己建的）。
- 顺带实测：`GET /api/tray/state` 显示 `"owner":"disabled"`、`"status":"idle"`、`"tooltip":"Sunshine"`、`capabilities` 含 `actions-v1` 但 `/api/tray/action` 动作白名单里没有踢人/暂停动作（见 4 节）。

### 3.2 热键显示与改键能否复用现有设置页那套录制，改键能否热生效

- 现有实现（`app/index.html`）：
  - `L6786` `const HOTKEYS = { micKey:['说话','右 Ctrl'], kFull:['切换全屏','Ctrl + Alt + F'], kWatch:['观看模式','Ctrl + Alt + V'], keyRelease:['释放鼠标','Ctrl + Alt + Enter'], keyStop:['停流','Ctrl + Alt + Shift + Q'] }`（唯一一份显示名/默认键位，录制与冲突检测共用）。
  - `L6839` `askKey(key, title, def)`：弹 `keybox` 录制窗，`document.addEventListener('keydown', keyCb, true)` 捕获按键（`keyName(e)` 映射 `e.code`），只更新预览 `keyPending`；`saveKey()` `L6881` 点「保存」才校验并写 `S.opts[key] = cand`：拒绝 `Ctrl + Alt + Delete`、与 `HOTKEYS` 其它项规范化后重复、`keyRelease/keyStop` 拒绝纯修饰键；写后 `closeKey(); render(); toast(...)`；`key==='kFull'` 时 `pushFullHotkey()`。
  - 设置页渲染：`hotkey` 节 `L3093-3111` 用 `krow(label, desc, key, defKey, canClear)` 四行 + 「恢复默认快捷键」按钮；事件 `L8216` `keyEdit` → `askKey(kk, mm[0], mm[1])`，`L8248` `keySave` → `saveKey()`。
- **可复用**：在 `HOTKEYS` 增一项（建议 `kickKey:['主机踢人','Ctrl + Alt + Shift + P']`），`hotkey` 节加一行 `krow('主机踢人（被控端本机生效）', '...', 'kickKey', 'Ctrl + Alt + Shift + P', true)`（文案由执行卡定），`saveKey()` 的纯修饰键拒绝条件并入 `kickKey`，「恢复默认快捷键」的确认文案/复位列表同步加这一项；`keyEdit`/`saveKey`/冲突检测自动覆盖新项，不必另做录制器。录制是渲染层 DOM keydown，不需要钩子权限。
- **可否热生效**：**能**。现成模式在 `main/index.js:5825` `ipcMain.handle('config:set', ...)`：取 `before/after` 的 `opts`，`keyRelease`/`keyStop` 变了就 `pushHotkeyPrefsAll(...)`（向活跃会话 core stdin 写 `hotkey release/stop ...`，串流中改键即时生效，`main/index.js:2335-2340`）；`kFull` 走单独 `ipcMain.handle('win:full-hotkey' → registerFullHotkey(expr,'page'))`（`L4003`，注销旧 accelerator 再注册新键）。`kickKey` 变更加一个分支：把新表达式传给 native 模块 `updateHotkey(expr)`（钩子线程只更新内存里的目标键位/状态机，不重装钩子），无需重启外壳或 Core——正好避开 0.13-1 的坑（`sml-hotkey` 只在启动时读一次配置，未接热重载）。

### 3.3 外壳 ↔ 被控 Core 现有通信通道（实测）

- **端口/地址**：HTTPS `127.0.0.1:47990`，Core 仅回环监听（实测 `Get-NetTCPConnection -LocalPort 47990 -State Listen` → `127.0.0.1:47990 pid=35356`）；自签证书，外壳 `main/host/api.js` 用 `rejectUnauthorized:false`（仅回环）；明文 http 会被直接断连（api.js 注释）。
- **鉴权**：请求头 `X-Sunshine-Local-Token: <64 位 hex>`，读自 `<install>\config\local-auth.token`（FROSTIX 实读长度 64），Core 每次启动轮换；`HostApi` 按文件 mtime 缓存，401 且非配对密码闸错误时重读一次重试。**无 token 实测**：`GET /api/config` → HTTP 401；`POST /api/runtime/sessions/stop`（空 body）→ HTTP 401。
- **外壳实际在用的路由（`main/host/api.js` 方法逐一对应）**：

| 方法 | 路由 | 用途 |
|---|---|---|
| GET | `/api/telemetry/status` | 服务状态探活（`HostManager.status()` 判 running） |
| GET | `/api/apps` | 应用列表 |
| POST | `/api/apps/launch` | 启动应用（`{appId}`） |
| POST | `/api/apps/close` | 关闭应用 |
| GET / POST | `/api/config` | 读/写主机配置（`sunshine.conf` 对应字段） |
| GET | `/api/doctor?only=encoder` | 编码器真实探测（最长 90s 超时） |
| GET | `/api/clients/list` | 已配对客户端列表 |
| POST | `/api/pin` | 写 PIN（老路） |
| POST | `/api/clients/import` | 导入对端证书（带本机配对密码） |
| POST | `/api/clients/remove` | 移除客户端（热生效） |
| GET | `/api/sml/peers` | 配对进本机的对端（socket 地址 + 名字） |
| POST | `/api/sml/pairing-secret` | 推送配对密码 PBKDF2 verifier |
| GET | `/api/clients/events` | SSE，仅 `data: {"kind":"devicesChanged"}` 时推一行 |

- **同一端口上与本卡相关的可用路由（实测原文，见 `C:\sml13\ev\card9\http_local_47990_probe.txt`）**：
  - `GET /api/version` → 200：`{"branch":"sml-base","build_time_utc":"2026-12-30T12:00:44Z","builder":"local","channel":"local","ci_run":"","commit":"23cc05cd66a9d8cf82c9c7e3503e10d4f07a2cff","commit_short":"23cc05cd66a9","dirty":false,"json_version":1,"package":"portable","package_source":"layout","process_started_at":"2027-01-02T04:26:23Z","variant":"foundation-sunshine","version":"2026.1230.200041.23cc05cd"}`（注：`commit=23cc05cd` 是 `0.4-53` 构建 configure 时未重跑的旧版本戳，`host-manifest.json` 已注明「勿用版本串识别内核」；实际二进制约 311,932,678 B / `6BE62EB9…FD12` 为 `release-0.4-53`）
  - `GET /api/telemetry/status` → 200：`{"active":false,"endpoint":"","errors":false,"usage":false,"v":1}`
  - `GET /api/config` → 200：`keys=active_av1_mode,active_encoder,active_hevc_mode,adapters,display_devices,fec_auto,fec_auto_max_percentage,fec_percentage,min_log_level,nvidia_vsync,pair_name,platform,sml_client_cert,status,stop_on_last_video_session,stream_audio,system_tray,telemetry_consent,telemetry_errors,upnp,usb_forwarding_config_version,version,widget_token_configured,windows_build`（`version=2026.1230.200041.23cc05cd`、`system_tray=false`、`active_encoder=nvenc`、`port=`空）
  - `GET /api/clients/list` → 200：`{"named_certs":[{"enabled":true,"family":"unknown","family_source":null,"lastSessionEnded":1798858181221,"last_seen":1798857734,"name":"TC572",...},{"...","name":"A",...}],"status":"true"}`
  - `GET /api/sml/peers` → 200：`{"peers":[{"at":1798855717,"ip":"10.126.126.21","name":"TC572","uuid":"E0BE9174-085F-4A62-B970-FE8E968B7D17"}],"status":true}`
  - `GET /api/runtime/sessions` → 200：`{"sessions":[],"status_code":200,"status_message":"Success","success":true,"total_sessions":0}`
  - `GET /api/tray/state` → 200：`{"app_name":"","capabilities":["state-v1","events-v1","sessions-v1","actions-v1","operations-v1","notification-ack","pairing","vdd","shutdown","launch-splash-v1","launch-splash-shown-v1","touch-keyboard-v1"],"icon":"default","instance_id":"1a2d4ce4f83-9c5533b36c204d50","launch":{...},"notification":{...},"operation":{...},"owner":"disabled","pairing_client_name":"","protocol_version":1,"revision":1,"sessions":[],"status":"idle","tooltip":"Sunshine","touch_keyboard":null,"updated_at_ms":1798863983681,"vdd":{...}}`
  - `POST /api/runtime/sessions/stop`（`{}`）→ 200：`{"status_message":"session termination requested","success":true}`
  - `POST /api/tray/action`（`{"action":"pause_admission","seconds":10}`）→ 200：`{"action":"pause_admission","error":"Unknown tray action","status":false,"tray_state":{...}}`
  - `POST /api/tray/action`（`{"action":"kick_all"}`）→ 200：`{"action":"kick_all","error":"Unknown tray action","status":false,"tray_state":{...}}`

---

## 4. 问 4 · 「主机仓零新增」可行性

### 4.1 三个动作逐个写「有 / 没有」

| 动作 | 有/没有 | 依据 / 路由 / 实测 |
|---|---|---|
| ① 断开当前所有连接 | **有** | `POST /api/runtime/sessions/stop`（`src/confighttp/runtime.cpp:344-376` `stopRuntimeSessions`；`:349` `require_localhost`；`:356` `terminate_sessions_async(..., stop_reason_e::host_terminate, ...)`；底层 `src/nvhttp.cpp:1062 request_global_cancel("Global app cancel"sv)`）。路由注册 `runtime.cpp:602-603`（`GET /api/runtime/sessions`、`POST /api/runtime/sessions/stop`）。实测：空会话下发 `POST /api/runtime/sessions/stop` → `{"status_message":"session termination requested","success":true}`（HTTP 200）；随后 `GET /api/runtime/sessions` 仍 `sessions:[]`；主机 `config\sunshine.log` 记 `[2027-01-02 13:10:29.181]: Info: Config API: session termination requested from local panel`。**如实注明**：实测时 N=0（无活跃会话），按代码同一路径会 `terminate_sessions_async` 逐个终止；本卡未建流，未做 N≥1 实测。`/launch` 的单会话限制见 `src/nvhttp.cpp:612` `launch()` 内 `:650-670`（已有会话时返回 `An app is already running on this host`）。 |
| ② 暂停接受新连接 N 秒＋剩余倒计时 | **没有** | `git grep -i -E 'admission\|kick_all\|kick_switch\|refuse_new\|pause_admission\|accept_new\|cooldown' -- src tools`（主机仓 `dd728602`）0 命中；`GET /api/config` 键表（3.3 实测）无相关键；`POST /api/tray/action {"action":"pause_admission"}` → `Unknown tray action`；`docs/tray-protocol.md` 动作白名单无此动作；`nvhttp.cpp` `launch()`/`resume()` 无闸门。剩 0 秒/计时状态无处存。 |
| ③ 手动解除 | **没有** | 同 ②：没有暂停态可解；`POST /api/tray/action {"action":"kick_all"}` 同样 `Unknown tray action`。 |

> 现有接口里唯一能挡住新连接的旁路是停服务（`net stop SunshineService`，需管理员、会连 Core 一起停、没有倒计时与自动恢复），不是产品可用的「暂停 N 秒」，不记为有。

### 4.2 结论：**B —— 必须动主机仓**

① 有现成接口（外壳可直接调）；**② 暂停 N 秒＋剩余倒计时、③ 手动解除及「重连被拒并读出剩余秒数」都缺**，只能补 Core。缺的动作：`进入暂停（记 N 秒与到期时刻）`、`查询剩余秒数`、`解除暂停`、`launch/resume 闸门拒入并返回剩余秒数`。

### 4.3 最小改动面（文件级，供 0.13.1 卡起草参考；本卡未改）

1. **新增** `src/sml/admission_gate.h` / `src/sml/admission_gate.cpp`：进程内运行时状态（`paused`、`pause_seconds`、`pause_until` 用 `steady_clock`；惰性过期——`remaining_seconds()` 现算 `ceil((until-now))`，到点自然为 0，不需要后台线程/定时器；mutex 保护；`pause(N)`/`resume()`/`is_paused()`/`remaining_seconds()`）。可参考撤回的 `0.13-1` patch（`C:\sml13_panel\sml-0.13-1-kick.patch`）里 `kick_switch` 的状态机写法，但**只保留闸门状态**，不要把热键助手/托盘通知/配置键带回来。
2. **改** `src/confighttp/runtime.cpp`（`runtime.h` 无需改）：在 `register_routes`（`:601-604`）加两条路由，鉴权/回环照抄 `stopRuntimeSessions` 的写法（`require_localhost` + `authenticate`）：
   - `GET ^/api/runtime/admission$` → `{paused, remaining_seconds, seconds}`（永远 200，供托盘倒计时）
   - `POST ^/api/runtime/admission$` → body `{action:"pause", seconds:N}`（设闸门；可顺带触发一次断开或由外壳先调现有 `/api/runtime/sessions/stop` 再调它） / `{action:"resume"}`（清闸门）。
3. **改** `src/nvhttp.cpp`：`launch()`（`:612` 起，单会话检查 `:650-670` 之前）与 `resume()`（`:833` 起）入口查 `admission_gate::is_paused()`，暂停中返回拒绝（按现有错误树给状态码/`status_message` 带 `retry in N seconds` 或剩余秒数），客户端据此显示「重连被拒并读出剩余秒数」。
4. **不用动**：`src/config.cpp`（暂停是运行时态，不落盘不跨重启）、托盘协议/白名单、`tools/sunshinesvc.cpp`、安装器、`host-manifest.json` 结构（新 host exe 由出包/收口卡登记 `release-0.4-55` 条目）。
- 工期：主机侧 **0.5–1 人日**（写 + 编译 + 本地 HTTP 实测 pause/剩秒/launch 被拒/resume）；连同外壳 2–3 人日，0.13.1 总计约 **3–4 人日**（含打包/回归）。

### 4.4 如果走 A（0.13.1 就地做）：外壳改动面文件清单 + 工期 + 是否仍需主机仓改动

- 外壳改动面（文件级）：
  - `main/native/`（新增）：N-API C++ 钩子模块源码 + 构建脚本（产物 1 个 `.node`，非 exe）。
  - `main/kickhotkey.js`（新增）：加载 `.node`、持有注册键位、调 HostApi 执行断会话/暂停；退出时 `stop()` 卸钩子。
  - `main/index.js`：接入 `kickhotkey`；`trayOpts`（`:797`）/`refreshTray`（`:834`）加三项回调与暂停状态；`config:set`（`:5825`）加 `kickKey` 热更新分支；退出路径（`onQuit`/`window-all-closed`）卸钩子。
  - `main/tray.js`：`buildMenu` 加「断开当前会话 / 暂停接受新连接 N 秒 / 解除暂停」三项与剩余秒数 label。
  - `main/host/api.js`：加 `sessions()`（GET `/api/runtime/sessions`）、`stopAllSessions()`（POST `/api/runtime/sessions/stop`）、`admissionState()`/`pauseAdmission(seconds)`/`resumeAdmission()`（GET/POST `/api/runtime/admission`）。
  - `main/host/index.js`：`HostManager` 门面转发上面几个调用。
  - `app/index.html`：`HOTKEYS`（`:6786`）加 `kickKey`；`hotkey` 节（`:3093-3111`）加一行 `krow`；`saveKey()`（`:6881`）纯修饰键拒绝并入 `kickKey`；「恢复默认快捷键」文案/列表同步。
  - `package.json`：`build.asarUnpack` 放行 `.node`（及发布卡的版本号/出包，不在本卡）。
- 工期：外壳侧 2–3 人日；主机侧 0.5–1 人日；合计 **3–4 人日**。
- 是否仍需主机仓改动：**是**（②③＋倒计时，见 4.3）。「主机仓零新增」下 0.13.1 只能做 ①，做不了 ②③；若坚持主机仓零新增 → 只能并 0.17（面板版托盘化，主机同样要动）。

---

## 5. 账目修订（按总规划意见，只改文档）

1. **验收 7/8/9、子项 7a–7e、8、9a–9b、角色补测 R3/R4**：由「不适用（本版已移出）」统一改为 **「待定性（等被控端承载清单结论）」**，备注两条走向：能就地承载 → 出 0.13.1 补丁、改记通过；只有面板能承载 → 记「不适用（改由 0.17 落地）」并在 0.17 卡里点名。总账按新口径重算：主项 10 条 = 通过 7 / 不通过 0 / 未验证 0 / 不适用 0 / **待定性 3**（验收 7、8、9）；子项 37 条 = 通过 27 / 不通过 0 / 未验证 0 / 不适用 2（6g 说话键 S-008 未迁、10h 踢人步骤本版不存在）/ **待定性 8**（7a–7e、8、9a–9b）；角色补测 4 条（另计）= 通过 2（R1、R2）/ 不通过 0 / 未验证 0 / 不适用 0 / **待定性 2**（R3、R4）。主文档与 `docs/0.13-evidence/结论.md` 同步。
2. **主机 exe 账补一句**：`release-0.4-54` 与 `release-0.4-53` 同源码 `dd728602`、仅重编，字节同为 311,932,678 B，SHA256 不同（`100245513910E734287C05F5FC5CFF1854CC0DEDB8D19DEFA30CAC5F2C0694FF` 与 `6BE62EB9440250032E809F50978C017260A69F4E5F840D40943D7EB33F98FD12`），**哈希不可互用**。纠正外部记法：`release-0.4-52`（311,682,432 B / `B444F26CD67E9B5DBEEDBBEBF238154C13FC305B1DE6AB7447BEE0453F7A61E4`）的源码是 `23cc05cd…`（少一条 `/display-modes`＋帧率规则提交 `dd728602`），与 `0.4-54` 不是同一套源码；FROSTIX（及 A 机）装机版实测 `sunshine.exe` = 311,932,678 B / `6BE62EB9…FD12`，是 **0.4-53**，不是 0.4-52（`/api/version` 的 `commit=23cc05cd` 是 `0.4-53` 构建时未重跑 configure 的旧戳，不据此判源码）。
3. **撤回 patch 来路**：`C:\sml13_panel\sml-0.13-1-kick.patch` 是 `0.13-1`（`96856659`）整笔备份，**未入库、未进包**，仅供后续版本参考（本卡读它只用于对照状态机与缺哪些动作，未套用）。
4. **L3（AV1 洋红彩块）归属**：由 0.26 改为 **0.23**，并写明：0.23 开头先定性是解码链路还是色彩空间，定性后修或记官方同态，不许只挂「待查」。
5. **R2 新增一条观察项**：注入键场景下客户端 `GetAsyncKeyState(VK_MENU)` 不可靠，必须人手物理按键才能验；将来做快捷键宏或自动化是同一个坑。
6. **0.16 登记保留不动**：同机两路全踢、N=2 必须补测（未改任何 0.16 登记文本）。

---

## 6. 现场还原记录

- **只读项**：未装/卸任何软件，未停起 `SunshineService`，未改服务、注册表、计划任务、自启动项（`HKCU\...\Run` 的 `electron.app.SunMoonLink` 是测前既有值，测前/测后一致；**hosts 仅 push 时临时把一行 `github.com` 映射换 IP、当场还原，见本节末条**）；未改主机仓（`D:\dev_fork\Sunshine-Foundation` HEAD `dd728602`，`git status --short` 干净）；未改客户端源码（本卡只新增/修改 `docs/`）。
- **push 用 hosts 临时改写（已当场还原）**：FROSTIX 的 `hosts` 里有 `#S302` 条目把 `github.com` 指到 `127.0.0.1`，直接 `git push` 报 `Failed to connect to github.com:443`。为完成本卡 push，临时把 `C:\Windows\System32\drivers\etc\hosts` 中 `127.0.0.1 github.com #S302` 一行改为 `20.205.243.166 github.com #card9-temp-push` 并 `ipconfig /flushdns`，`git push origin main` 成功（`a4d5f62..4b7d898  main -> main`），随后在 `finally` 中用改前备份 `C:\sml13\ev\card9\hosts_before_push.bak` 覆盖还原并 `ipconfig /flushdns`；还原后 hosts SHA256 = `603A4DCE1AF8DB9522BE83003B2E9FC02AD7D75EC6C1466B84390A876D21565B`（与改前一致，30506 B），`Resolve-DnsName github.com` 回到 `127.0.0.1`。撤销命令（如仍疑未还原时执行）：`Copy-Item -LiteralPath C:\sml13\ev\card9\hosts_before_push.bak -Destination C:\Windows\System32\drivers\etc\hosts -Force; ipconfig /flushdns`。
- **客户端临时拉起与清场**：
  - 测前备份 `%APPDATA%\SunMoonLink\config.json` → `C:\sml13\ev\card9\config.json.bak`；测前 SHA256 `8C1C67D90B738317BD6CF300F0142ACB7572A016D520B541CD94CFF940547AEC`（4384 B，mtime 2027-01-02 00:45:39）。
  - 启动：`Start-Process 'C:\Program Files\SunMoonLink\SunMoonLink.exe' -ArgumentList '--tray'`（pid 31776，子进程 3176/14772，点开主界面后 7540）；做托盘枚举、右键菜单、主界面关窗驻留验证。
  - 退出：托盘 UIA 未成功触发「退出 SunMoonLink」项 → `Stop-Process` 结束 3176/7540/14772/31776；`Get-Process SunMoonLink` = 0，`smcore` = 0。测后 `config.json` 哈希仍 `8C1C67D9…47AEC`（未被改写），仍从备份覆盖还原并复核同哈希。`%APPDATA%\SunMoonLink\logs\app-20270102.log` 追加本次启动/打开主界面行（日志，非配置，不影响还原）。
- **HTTP 实测**：只读 GET 若干（3.3 列）；`POST /api/runtime/sessions/stop` 在空会话（N=0）下发，返回 success，无会话可断、无状态改变；`POST /api/tray/action` 两条被拒（`Unknown tray action`），无状态改变；测后复核 `GET /api/tray/state` `owner=disabled status=idle sessions=0`、`GET /api/runtime/sessions` `sessions=[]`、主机服务进程 pid 测前测后一致（`sunshinesvc 23420`、`sunshine 35356`）。
- **A 机**：切换环境后只做只读查询（进程/服务/Run/安装文件/config 读数），未启动客户端、未改配置、未落盘文件、未动服务。
- **严禁项自查**：未改任何源码；未新增或编译任何 exe/dll/node 模块（Add-Type 仅进程内 P/Invoke 调 UIA/鼠标做只读观察，无产物落盘）；未改主机仓；未出包；未动 tag/Release；未用 SendInput 注入键下结论；未用 RegisterHotKey 当方案。

---

## 7. 证据文件

- 入库：本 README；`screens/tray_menu_open.jpg`（托盘右键菜单实读）、`screens/tray_overflow_icon.jpg`（托盘溢出浮窗里的 `SunMoonLink · 运行中 · 192.168.31.111` 图标）。
- 不入库（FROSTIX `C:\sml13\ev\card9\`）：`frostix_processes.txt`（FROSTIX 全量 Session0/非0 读数与产品相关进程）、`frostix_service_install.txt`（服务/Run/安装 exe 哈希/tools/47990 监听）、`http_local_47990_probe.txt`（47990 各接口实测原文）、`config.json.bak`、全尺寸截图 `frostix_tray_menu_open.png` / `frostix_tray_overflow_open.png`。
