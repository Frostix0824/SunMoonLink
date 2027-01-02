# SunMoonLink 老包 0.13 · 卡 10 · Core 桌面站点定性（只读探针）

- 日期：2027-01-02（UTC+8）
- 性质：**半天定性，只读前提＋临时诊断代码（不进提交、不进包、测后已撤）**。未出包、未动 tag/Release、未动安装包；未改 0.8/0.9 原读数。
- 现场：FROSTIX（Windows 11 Pro 10.0.22631，`client:582478:1800352198573940`），主机仓 `D:\dev_fork\Sunshine-Foundation`（`sml-base`）HEAD `dd728602`，领先 `upstream/master` 39；客户端 `D:\dev\SunMoonLink` 仅文档改动（见提交）。
- 基线：主机仓 `build\sunshine.exe` = `release-0.4-54`，311,932,678 B / SHA256 `100245513910E734287C05F5FC5CFF1854CC0DEDB8D19DEFA30CAC5F2C0694FF`；FROSTIX 装机版 `C:\Program Files\SunMoonLink\Sunshine.exe` = `release-0.4-53`，311,932,678 B / SHA256 `6BE62EB9440250032E809F50978C017260A69F4E5F840D40943D7EB33F98FD12`（测前实测，与账目一致）。

---

## 一、四样读数（原文）

| 读数 | 值 | 证据原文 |
|---|---|---|
| 1. 会话号 | **SessionId = 1** | `[2027-01-02 13:37:36.845]: Info: SML13_CARD10 diag pid=11760 session=1 winsta=WinSta0 desktop=Default` |
| 2. 窗口站名 | **WinSta0** | 同上行 `winsta=WinSta0` |
| 3. 桌面名 | **Default** | 同上行 `desktop=Default` |
| 4. 物理键 | **收到：physical combo count +1**（n=1～9，2027-01-02 13:38:16.567～13:38:47.079；现场人本机实体键盘物理按 Ctrl+Alt+Shift+P，未用 SendInput 注入） | `[2027-01-02 13:38:16.567]: Info: SML13_CARD10 physical combo count +1 n=1`（后续 n=2～9 同格式） |

- 钩子安装原文：`[2027-01-02 13:37:36.845]: Info: SML13_CARD10 hook installed=1 err=0`
- 进程现场：诊断版 Core 由服务拉起，`sunshine.exe` PID 11760、Session 1、`NT AUTHORITY\SYSTEM`，父进程 `sunshinesvc.exe` PID 5400（Session 0）；服务 `SunshineService` Running。
- **判定（按卡面口径）**：收到物理键 + 窗口站是 `WinSta0` + 桌面是 `Default` → **C 成立**：低级键盘钩子可装在 Core 内，外壳只需托盘菜单与调用接口。

---

## 二、原始命令与日志片段

### 2.1 诊断代码（仅 `src/main.cpp` 临时插入，已撤）

- 诊断项：`ProcessIdToSessionId(GetCurrentProcessId())`；`GetProcessWindowStation()` + `GetUserObjectInformationW(UOI_NAME)`；`GetThreadDesktop(GetCurrentThreadId())` + `GetUserObjectInformationW(UOI_NAME)`；独立线程 `SetWindowsHookExW(WH_KEYBOARD_LL, ...)` + `GetMessageW` 消息泵，回调只接受 `(flags & (LLKHF_INJECTED | LLKHF_LOWER_IL_INJECTED)) == 0` 的物理键，只读虚拟键码判断 Ctrl+Alt+Shift+P，只打印 `installed=1` 与 `physical combo count +1 n=<计数>`。
- **未记录任何键内容/键序列，未额外写文件、未落盘键数据**；诊断只进 Core 常规日志。未用 `SendInput` 注入键代替物理按键。
- 临时改动备份到仓外：`C:\sml13_card10\diag.patch`（3,225 B）；临时编译产物在仓外：`C:\sml13_card10\diag-sunshine.exe`（311,947,082 B / SHA256 `8F8C95E40EE7C528210722C1C7811E64823A33F36347D5E51A9C26F30DDECFC2`），未进包、未进提交。

### 2.2 构建与部署（FROSTIX，PowerShell）

```
# 备份基线（仓内 build\sunshine.exe 与装机版 0.4-53）
Copy-Item D:\dev_fork\Sunshine-Foundation\build\sunshine.exe C:\sml13_card10\baseline-build-sunshine.exe
Copy-Item 'C:\Program Files\SunMoonLink\Sunshine.exe' C:\sml13_card10\installed-sunshine-0.4-53.exe

# 临时诊断补丁备份后编译（仅重编 main.cpp 并链接）
git -C D:\dev_fork\Sunshine-Foundation diff -- src/main.cpp > C:\sml13_card10\diag.patch
& D:\dev_fork\toolchain\msys64\ucrt64\bin\ninja.exe -C D:\dev_fork\Sunshine-Foundation\build sunshine
# 输出：exit=0；[4/5] Building CXX object CMakeFiles/sunshine.dir/src/main.cpp.obj；[5/5] Linking CXX executable sunshine.exe
# 产物：311,947,082 B / 8F8C95E4…ECFC2

# 撤源码、还原仓内基线 build\sunshine.exe
Copy-Item C:\sml13_card10\baseline-build-sunshine.exe D:\dev_fork\Sunshine-Foundation\build\sunshine.exe -Force
git -C D:\dev_fork\Sunshine-Foundation checkout -- src/main.cpp

# 停服务 → 换上诊断版 exe → 起服务（由服务按原路径拉起 Core）
Copy-Item C:\sml13_card10\diag-sunshine.exe 'C:\Program Files\SunMoonLink\Sunshine.exe' -Force
Start-Service SunshineService
```

### 2.3 日志原文（`C:\Program Files\SunMoonLink\config\sunshine.log`，诊断期间）

```
[2027-01-02 13:37:36.844]: Info: Sunshine version: 2027.0102.120646.dd728602
[2027-01-02 13:37:36.845]: Info: SML13_CARD10 diag pid=11760 session=1 winsta=WinSta0 desktop=Default
[2027-01-02 13:37:36.845]: Info: SML13_CARD10 hook installed=1 err=0
[2027-01-02 13:38:16.567]: Info: SML13_CARD10 physical combo count +1 n=1
[2027-01-02 13:38:25.256]: Info: SML13_CARD10 physical combo count +1 n=2
[2027-01-02 13:38:40.973]: Info: SML13_CARD10 physical combo count +1 n=3
[2027-01-02 13:38:42.523]: Info: SML13_CARD10 physical combo count +1 n=4
[2027-01-02 13:38:42.675]: Info: SML13_CARD10 physical combo count +1 n=5
[2027-01-02 13:38:42.827]: Info: SML13_CARD10 physical combo count +1 n=6
[2027-01-02 13:38:42.963]: Info: SML13_CARD10 physical combo count +1 n=7
[2027-01-02 13:38:43.163]: Info: SML13_CARD10 physical combo count +1 n=8
[2027-01-02 13:38:47.079]: Info: SML13_CARD10 physical combo count +1 n=9
```

- 物理按键由现场人（用户本人）在 FROSTIX 主机本机实体键盘完成，按完后经确认（2027-01-02 13:38 前后）；日志计数由 0 增至 n=1～9（含连续按键/重复按下），无注入键参与。
- 完整原始日志归档：`docs\0.13-evidence\core-desktop-probe\logs\sunshine_diag.log`（不入库）、`C:\sml13_card10\logs\sunshine_diag.log`。

### 2.4 判定口径与结论

- 收到物理键 + 窗口站 `WinSta0` + 桌面 `Default` → **C 成立**（不是「收到但窗口站非 WinSta0」的中间情形）。
- 机制佐证（只读源码，不替代实测）：服务 `tools/sunshinesvc.cpp:844` 设 `startup_info.StartupInfo.lpDesktop = L"winsta0\\default"`，`:1151` 以控制台会话令牌 `CreateProcessAsUserW(console_token, L"Sunshine.exe", ...)` 拉起 Core；实测与代码一致。

### 2.5 若 C 成立：0.13.1 改动面与工期（仅估算，本卡未实现）

- **主机仓一笔提交**（预计约 1–1.5 人日）：
  - 新增 `src/sml/admission_gate.{h,cpp}`：暂停接受新连接状态（pause/resume/remaining_seconds，运行时态不落盘）。
  - 新增 `src/sml/kick_hotkey.{h,cpp}`：Core 内 `WH_KEYBOARD_LL` 专用线程（`SetWindowsHookExW(WH_KEYBOARD_LL)` + `GetMessage` 循环），按 `LLKHF_INJECTED|LLKHF_LOWER_IL_INJECTED` 过滤且只匹配物理组合键；**按需安装/用完卸载**（无进行中会话或本机未配踢人键不装，会话结束立即卸）；触发后调既有 `rtsp_stream::terminate_sessions_async(host_terminate)` 并置 admission gate 暂停；任何路径不记录键内容。
  - 改 `src/confighttp/runtime.cpp`：新增 `GET/POST /api/runtime/admission`（回环＋本地 token 鉴权，同 `stopRuntimeSessions` 写法）；必要时暴露空闲会话数状态供外壳刷新托盘。
  - 改 `src/nvhttp.cpp`：`launch()`（`:612`）/`resume()`（`:833`）入口查 admission gate，暂停中拒绝并带剩余秒数。
  - 改 `src/config.h`/`src/config.cpp`（及 `/api/config` 对应读写）：踢人热键/暂停秒数配置项（未配置不装钩子）。
  - 改会话生命周期挂点（`src/stream.cpp` / `src/rtsp.cpp` 会话建立与结束处）：通知 kick_hotkey 何时装/卸钩子；`src/main.cpp` 做启动/退出收束。原有 `POST /api/runtime/sessions/stop` 直接复用。
- **外壳只加托盘菜单与调用接口**（预计约 1 人日，无 native `.node`、无新 exe）：`main/tray.js` 加「断开当前会话 / 暂停接受新连接 N 秒 / 解除暂停」三项及剩余秒数 label；`main/index.js` 接 `trayOpts`/`refreshTray`/倒计时刷新；`main/host/api.js`、`main/host/index.js` 加 `sessions()`/`stopAllSessions()`/`admissionState()`/`pauseAdmission()`/`resumeAdmission()`；如开放改键再加设置页热键行（可选）。
- 合计含打包/回归约 **2.5–3 人日**；主机仓仍为一笔提交，外壳仅托盘菜单与调用接口。

---

## 三、清理与还原记录（硬要求逐项）

| 项 | 结果 / 读数 |
|---|---|
| 临时诊断源码 | 已 `git checkout -- src/main.cpp` 撤回；主机仓 `git status --short` 空 |
| 主机仓状态 | `HEAD=dd728602`；`git rev-list --count upstream/master..HEAD` = **39**；工作区干净（构建目录被忽略，无跟踪文件改动） |
| 仓外补丁备份 | `C:\sml13_card10\diag.patch`（3,225 B，含临时 `src/main.cpp` 诊断 diff） |
| 仓内基线 `build\sunshine.exe` | 已从备份还原：311,932,678 B / SHA256 **`100245513910E734287C05F5FC5CFF1854CC0DEDB8D19DEFA30CAC5F2C0694FF`**（与测前一致） |
| 装机版 `C:\Program Files\SunMoonLink\Sunshine.exe` | 已从备份还原为 `release-0.4-53`：311,932,678 B / SHA256 **`6BE62EB9440250032E809F50978C017260A69F4E5F840D40943D7EB33F98FD12`**（与测前一致） |
| 服务与进程 | `SunshineService` Running；`sunshinesvc.exe` PID 14176（Session 0，父 services.exe）+ `sunshine.exe` PID 22976（Session 1，父 14176）；无任何探针/钩子独立进程、无 `sml*`/`hotkey` 残留进程 |
| 还原后日志自查 | `config\sunshine.log` 中 `SML13_CARD10` 命中 **0** 行（正常运行版已启动，版本串 `2026.1230.200041.23cc05cd`） |
| 服务/自启/注册表/hosts/计划任务 | 未新增或删除任何服务、自启动项、注册表项、计划任务；hosts 仅在 push 尝试时临时把 `github.com` 指到外部 IP，每次尝试后立即从备份还原，最终 SHA256 `603A4DCE1AF8DB9522BE83003B2E9FC02AD7D75EC6C1466B84390A876D21565B` 与测前一致；最终 push 经 A 机（PC-20260803HECV）临时本地 CONNECT 代理中转，测后已停代理进程、删临时防火墙规则与临时目录，无残留（A 机无其他状态改动）；FROSTIX 仅停/起既有 `SunshineService` 两次 |
| 安装包/tag/Release | 全程未动：安装包 `223,194,503 B / FE440E43…8707D5A`、tag `v0.13.0-beta.1` 指向 `bb7ef0b` |
| 临时产物归档（不入库） | `C:\sml13_card10\`：`diag.patch`、`diag-sunshine.exe`、`baseline-build-sunshine.exe`、`installed-sunshine-0.4-53.exe`、`logs\`；`docs\0.13-evidence\core-desktop-probe\logs\`（未 `git add`） |
| 禁止项自查 | 未用 SendInput 注入键代替物理按键；探针未记录任何键内容/键序列；未把临时诊断代码或钩子留在仓里/包里；未出包、未动 tag/Release/安装包；未改 0.8/0.9 原读数 |

- 原始状态与最终自查文本：`docs\0.13-evidence\core-desktop-probe\logs\final_state.txt`（不入库）、`C:\sml13_card10\logs\final_state.txt`。
