# 0.6.4-D 证据：失焦键盘双发修复 + 点击画面取回前台

- 基线：`D:\dev\SunMoonLink` 分支 `main` @ `e04001c7100426d6630b8dae79fc079a6facceca`（0.6.4-B 未做，按任务卡使用 `e04001c` 作基线）；子模块 `core/third_party/moonlight-common-c` gitlink 保持 `f007641bd148a0d2f3b611178f4f606facb9156b`（工作区既有 7 个未提交改动未动）。
- 范围：只改产品源码与 dev 构建；`package.json` 未改（仍 0.6.3-beta.1），未出包、未动 tag/Release、未改主机程序与配置、未改 0.6.4-A 证据原文。
- 修改前 dev 构建：`core/build/Release/smcore.exe` 1,364,480 B，SHA256 `70A057B2576C4E5A1551A4B5FD646BC317CFF3689EA48D74F4B1B7A0A87F5453`。
- 修改后 dev 构建：`core/build/Release/smcore.exe` 1,367,040 B，SHA256 `06D2D8C5CAE063264D0E1F236A2D263D80B06E545940BAE61E08988C754B1CB0`（未入库，`core/build` 被忽略）。

## 一、前置事实核对

1. 0.6.4-A 的键盘闸为 `if (!(Active() || MouseCanAct())) return;`（`core/src/sml_input.cpp` `OnKey`），已核对。
2. `MouseCanAct()` 的失焦保护只有「前台是第三方进程且光标落在该前台窗口矩形内 → false」一条；光标停在串流画面内、前台为记事本/浏览器时 `MouseCanAct()` 为 true，键盘照发，已核对。
3. 0.6.3 原行为只认 `Active()`；本缺陷确系 0.6.4-A 引入的回归（修改前日志见 `logs/core_pre_client.log`，`门 激活=0 接管=1` 下 `转发 18 次`）。
4. A 卡 s1 记录「修改前 Client 档画面内 `hud mouse=1 keyboard=0`」表示点击画面未让宿主取得前台；本机修改前点击复测详见第二节根因结论 1。

## 二、根因核对（三处）

1. **`WM_MOUSEACTIVATE` 的 `SetForegroundWindow(host)`**：修改前代码调用后**未检查返回值、无日志、无兜底**。修改前在本机实测（记事本前台、光标 1280,750 在画面内、`input_client.ps1 -Click` 点击画面）点击后 `GetForegroundWindow` 为 electron `pid=31308 class=Chrome_WidgetWin_1`，说明**本机直接调用成功、未被前台锁拒绝**；但失败环境（无前台权限/被前台锁拒绝）会静默失败且无任何留痕。修复后每次点击记录成功/失败路径，失败走 `AllowSetForegroundWindow(ASFW_ANY)` + `AttachThreadInput` + `BringWindowToTop` 兜底（`core/src/smcore_main.cpp`，约 1573 行 `PictureWndProc`）。
2. **Electron 主窗 focusable / 点击是否 `win.focus()`**：主窗本身可聚焦；修改前 `main/index.js` 的 `pageClickAtCursor()` 只在 `down` 时发 `sendInputEvent`，**从未调用 `mainWindow.focus()`**，且 Client 档点击画面根本不发 `uipage`（只有 Smart/捕获入口发），所以 Electron 侧没有主动拿回前台的动作。修复后 `pageClickAtCursor(down)` 在 down 时先 `mainWindow.focus()` 并记 `PAGE focus down`；core 在任意档位画面内左键按下时发 `uifocus down`，主进程 `pageFocusHost()` 调用 `mainWindow.focus()` 并记 `PAGE focus host (uifocus) focused=...`（不静默失败）。
3. **overlay 样式**：`core/src/sml_embed.cpp:45` 为 `WS_EX_NOACTIVATE | WS_EX_TRANSPARENT | WS_EX_TOOLWINDOW`（本机日志 `overlay HITTEST: exstyle=0x080000A0`）；`WM_MOUSEACTIVATE` 返回 `MA_NOACTIVATE`。`WS_EX_NOACTIVATE` 使点击不会自动激活 overlay，必须依赖显式 `SetForegroundWindow(host)` + Electron `focus()`，这正是前台获取必须补强并记录结果的原因。

**主因**：双发（同一批输入同时进入前台应用和被控端）的直接原因是 0.6.4-A 键盘闸把 `MouseCanAct()`（仅表达「鼠标能否操作画面」）并入了键盘放行；光标停在画面内时即使前台是第三方应用也放行。

## 三、修改内容

- `core/src/sml_input.h`：新增 `bool KeyboardAllowed() const;` 与 `void EmitFocusRequest();` 声明，注明 `MouseCanAct()` 不再参与键盘放行。
- `core/src/sml_input.cpp`：
  - 新增 `KeyboardAllowed()`：`Active()` 为真直接 true；否则要求 overlay/host 存在、会话已连接、overlay 可见，且仅当前台为空（`fg==0`）、桌面/任务栏类（`Progman`/`WorkerW`/`Shell_TrayWnd`/`Shell_SecondaryTrayWnd`）、或前台属于本程序/overlay 时为 true；**前台是任何第三方应用一律 false**。不用「光标是否在画面内」做放行判据，也不放宽到「会话开着就发」。
  - `Tick()`：`hud` 的 `kbOk = KeyboardAllowed()`；失焦时 `ReleaseAllKeys("失焦")`；随后仍保留 `if (!Active()) return;` 的鼠标原口径（`Active()` 仅指宿主前台）。
  - `OnKey()`：键盘闸改为 `if (!KeyboardAllowed()) { if (!up) st_.inactive++; return; }`；`HandleHookedKey` 的 `!Active()` 改为 `!KeyboardAllowed()`。
  - `MouseCanAct()` / `HoverOnly()` 注释明确只服务鼠标能否操作画面/HUD；原「前台第三方窗口矩形覆盖光标才 false」逻辑保留不动，但不再参与键盘放行。
  - 新增 `EmitFocusRequest()` 打印 `uifocus down`；`OnButtons` 画面内左键按下（`!chromeOver_` 且纯几何命中画面）时调用。
- `core/src/smcore_main.cpp` `PictureWndProc` 的 `WM_MOUSEACTIVATE`：当 `host && GetForegroundWindow()!=host` 时先 `SetForegroundWindow(host)`，成功打印 `overlay FOCUS: ... 结果=成功(直接)`；失败走 `AllowSetForegroundWindow(ASFW_ANY)` + `AttachThreadInput` + `BringWindowToTop` + `SetForegroundWindow(host)` 兜底并打印 `结果=成功(兜底)` / `失败`（均 `fflush`）；仍返回 `MA_NOACTIVATE`。
- `main/index.js`：`pageClickAtCursor(down)` 在 down 时先 `mainWindow.focus()` 并记 `PAGE focus down focused=...`；新增 `pageFocusHost()` 调用 `mainWindow.focus()` 并记 `PAGE focus host (uifocus) focused=...`；stdout 解析新增 `/^uifocus down$/` → `pageFocusHost()`。

## 四、验收逐条三态（a–h）

| 项 | 状态 | 证据与读数 |
|---|---|---|
| a 双发复现（修改前） | **通过** | Client 档、光标 1280,750 在画面内、记事本前台（rect 435,232..1415,652，光标在记事本矩形外）、输入 `q1w2e3r4`：`logs/core_pre_client.log:1055,1087,1117` 显示 `拒:前台 0`、`转发 18 次`（含 2 次初始点击相关计数）、`hud mouse=1 keyboard=1`（`:174`）、`门 激活=0 接管=1 可见=1`；`logs/host_keys_pre.csv` 收到全部 8 键 DOWN/UP 共 16 条（vk `0x51/0x31/0x57/0x32/0x45/0x33/0x52/0x34`，scan `0x10/0x02/0x11/0x03/0x12/0x04/0x13/0x05`，t=38599..39439，injected=1），同时记事本本地也收到该串 → 双发成立，P0 缺陷。 |
| b 修改后同场景 | **通过** | 同一 Client 档、光标仍在 1280,750（画面内、记事本矩形外），记事本前台（`fg_state.ps1`：`fgPid=19128 proc=Notepad rect=435,232..1415,652 cursor=1280,750`），再输入 `q1w2e3r4`：`logs/core_post_client.log:704` `hud mouse=1 keyboard=0`；`:839` `拒:前台 9`（由 1→9，+8 正好 8 个键按下；初始 1 为切换前台前点击被拒）；测试输入期间 `转发` 保持 18 不变（`:839`；18 中 16 为甲场景真实字符、2 为 `focus_other.ps1` 置前时自身产生的 Alt 轻敲 VK 0xA4，见 CSV t=102730/102738）；主机侧输入前后 KEY 计数 18→18，**0 字节被转发**；记事本本地收到该串（仅本地一份）。 |
| c 画面内正常打字（甲） | **通过** | 点击画面取回前台（见 f）后，光标 1280,750 在画面内、宿主 Electron 前台，输入 `q1w2e3r4`：`logs/core_post_client.log:383` `hud mouse=1 keyboard=1`；`:524-525` `拒:前台 1`（该 1 为点击时的拒绝，与键盘无关）、`键盘 16`、`转发 16 次 | 最后 VK 0x34`；主机 `logs/host_keys_post_client.csv` 收到 `Q/1/W/2/E/3/R/4` 各 DOWN/UP 共 16 条（t=71097..71935，injected=1），未误判失焦。 |
| d 鼠标移出窗口、前台仍是本程序 | **通过** | Client 档；`focus_other.ps1 -Proc electron` 置前（`fg_state.ps1`：`fgPid=4964 proc=electron rect=672,293..1888,1107`），光标移到 `300,180`（窗口外）后 `fg` 仍为 electron `pid=4964`；`logs/core_post_client.log:2401/2430` `hud mouse=0 keyboard=1`；输入 `zxcv`：`:2550-2551` `转发 26 次`（18→26，+8）、`最后 VK 0x56`；主机 CSV 由 18→26 条，收到 `Z/X/C/V` 各 DOWN/UP 共 8 条（t=380052..380444）。A 卡修复的窗口外体验不回退。 |
| e 前台是浏览器时不泄漏 | **通过** | 启动 Edge（独立配置 `--window-size=800,500 --window-position=50,50`，`fg_state.ps1`：`fgPid=33708 proc=msedge class=Chrome_WidgetWin_1 rect=50,50..850,550 cursor=1280,750`，光标在画面内且在 Edge 窗口矩形外），`type_chars.ps1 -Text "p9o0"` 返回 `typed=p9o0 fgPid=33708`；`logs/core_post_client.log:1681` `hud mouse=1 keyboard=0`；`:1788→:1818` `拒:前台 67→71`（+4 = p9o0 4 个键按下）、`键盘 18`、`转发 18` 不变；主机 CSV 18→18，**0 条新增**。两端对照：客户端拒绝计数增长、转发不增；主机无对应按键。 |
| f 前台获取 | **通过** | 修改后 Client 档、记事本前台（`fg_state.ps1`：`fgPid=19128 proc=Notepad rect=435,232..1415,652 cursor=1280,750`），点击画面：`logs/core_post_client.log:381` `uifocus down`；`:382` `overlay FOCUS: 点击画面取前台 host=0000000000131356 before=0000000000A70318 直接SetForegroundWindow=1(err=0) -> after=0000000000131356 结果=成功(直接)`；`logs/t07_PAGE_focus_lines.log` 记录 `2026-12-29T09:18:55.389Z [render] PAGE focus host (uifocus) focused=true`（t07-render.log 行 88952）；点击后 `fg_state.ps1` 为 `fg=0x131356 pid=4964 proc=electron class=Chrome_WidgetWin_1`，前台已回到宿主。**说明**：本机直接 `SetForegroundWindow` 即成功，兜底分支（AllowSetForegroundWindow + AttachThreadInput）未在本机触发；代码路径与日志已存在，失败时会记录原因并走兜底。 |
| g 回归 | **通过** | 在 Host 档（`mouseMode=host 行为=absolute-locked`，`进入锁定`、`系统键捕获 生效（mode=2 disp=0 active=1 lock=1）`）下实跑（该档才启用系统键捕获；日志 `logs/core_post_regression_host.log`，主机 `logs/host_keys_post_g.csv` 共 90 条 KEY）：Alt+Tab（`:356,358` 钩子转发 vk=0x09；`转发 4`，主机 0x09×2）；Win（`:420,421` vk=0x5B；`转发 6`，主机 0x5B×2，本机开始菜单未弹出）；Alt+F4（`:482,484` vk=0x73；`转发 10`，主机 0x73×4 含 F4，Electron 进程未被关闭）；F1–F24（`转发 10→58`，+48，末次 VK 0x87，主机 0x70…0x87 每个 ×2）；小键盘 Enter（`转发 58→60`，+2，`最后 VK 0x0D (扩展)`，主机 0x0D 扩展；另 combo4 的 0x0D 各带 ctrl=1 alt=1 shift=1）；按住 R 1300ms（客户端 `转发 60→62` 只 +2，主机 0x52 DOWN×21/UP×1，连发由主机产生）；Ctrl+Alt+Shift+Enter（`转发 62→70` +8，主机 0x0D 带 ctrl=1 alt=1 shift=1，未出现任何 `快捷键 Ctrl + Alt + Enter` / `退出锁定` 动作行，仅配置文件中的热键说明静态行）。 |
| h 文档 | **通过** | 本 README；`docs/0.6-大版本总账.md` 末尾「十一、0.6.4 发布后缺陷修复」追加 0.6.4-D 本条，前文未改。 |

## 五、双发前后对照（被控端实际收到键位清单）

- **修改前（a，Client 档、记事本前台、光标画面内、输入 q1w2e3r4）**：`logs/host_keys_pre.csv` KEY 共 16 条，全部 injected=1：
  `Q(vk 0x51,scan 0x10) / 1(0x31,0x02) / W(0x57,0x11) / 2(0x32,0x03) / E(0x45,0x12) / 3(0x33,0x04) / R(0x52,0x13) / 4(0x34,0x05)`，每键 DOWN 一次 + UP 一次（t=38599..39439）；本地记事本同时收到 → 双发。
- **修改后同场景（b）**：主机 CSV 在输入前后均为 18 条（18 条中 16 条为甲场景的 Q1W2E3R4、2 条为置前脚本 Alt 轻敲），**无任何新增**；测试串 8 键在客户端全部被 `拒:前台` 拦下（`拒:前台` 1→9），记事本本地仍收到（本地单发）。

## 六、甲、乙两场景 HUD 与转发计数

- **场景甲（光标画面内 + 我方窗口前台）**：`hud mouse=1 keyboard=1 released=0 mode=client`（`core_post_client.log:383`）；转发 0→16 次（`:524-525`）；`拒:前台 1`（点击那一下的计数，不随打字增长）；主机收到 Q1W2E3R4 16 条。
- **场景乙（光标画面内 + 记事本/浏览器前台）**：记事本：`hud mouse=1 keyboard=0`（`:704`），`拒:前台` 1→9（+8），转发不因测试输入增加（18 不变），主机 0 条；Edge：`hud mouse=1 keyboard=0`（`:1681`），`拒:前台` 67→71（+4），转发 18 不变，主机 0 条。

## 七、前台获取日志（原文摘录）

```
uifocus down
  overlay FOCUS: 点击画面取前台 host=0000000000131356 before=0000000000A70318 直接SetForegroundWindow=1(err=0) -> after=0000000000131356 结果=成功(直接)
hud mouse=1 keyboard=1 released=0 mode=client      （点击后宿主取回前台，HUD 键盘由 0→1）
```

Electron 主进程：`2026-12-29T09:18:55.389Z [render] PAGE focus host (uifocus) focused=true`（`logs/t07_PAGE_focus_lines.log`）。

## 八、环境与还原

- 客户端配置：`%APPDATA%\SunMoonLink\config.json` 测前备份 `backup/config.before.json`（3,734 B，SHA256 `EDF390098339C4AF638E0D115FE89673481B0302FA5AD4DA86FAEA37470ACD1F`，原档位「使用被控端鼠标」）；测中曾切 Client 档与 Host 档，测后已按备份还原并校验 SHA256 一致（app 退出时会改写配置，已再次还原校验）。
- 主机：PC-20260803HECV（192.168.31.178）仅运行外部按键观察脚本与只读文件服务（均在测试后停止），主机程序与配置未改：`C:\Program Files\SunMoonLink\config\apps.json` 仍 149 B、SHA256 `0FE6BB2DC40F3F070B7AD5D855F505403717F744712F4C1BC133FE9150A11315`。
- 测试进程：FROSTIX 的 dev Electron/smcore、测试 Edge 配置、记事本均已关闭；主机 observer/hostserve 进程数均为 0。
- 备注：FROSTIX 为日常桌面环境，测试期间同机存在豆包等窗口活动，`core_post_client.log` 中部分非测试时段的 `拒:前台`/原始鼠标计数含背景输入（例如 b 之后 21→66、d 之前 67 等）；各判据均以 `fg_state.ps1` / `type_chars.ps1` 返回的 `fgPid`、测试串前后统计差值与主机 CSV 时间戳为准，未把背景输入计入测试结果。

## 九、证据文件清单

- `logs/core_pre_client.log`（修改前 Client 复现全文）
- `logs/core_post_client.log`（修改后 Client 档 f/c/b/e/d 全文）
- `logs/core_post_regression_host.log`（Host 档 g 回归全文）
- `logs/core_focus_hud_lines.log`（前台获取与 hud 变更摘录）
- `logs/t07_PAGE_focus_lines.log`（Electron 主进程 PAGE focus 行）
- `logs/host_keys_pre.csv`（修改前主机收到 q1w2e3r4 16 条）
- `logs/host_keys_post_client.csv`（修改后 Client 阶段主机 26 条：Q1W2E3R4×16 + 置前 Alt×2 + ZXCV×8；无 b/e 泄漏）
- `logs/host_keys_post_g.csv`（Host 回归 90 条）
- `backup/config.before.json`（客户端配置原件）
- `screens/pre_double_send_notepad.png`（修改前现场抓屏，含测试环境其它窗口）
- `screens/post_hostmode_lock_session.png`（修改后 Host 档锁定会话实拍，窗口显示「鼠标已锁定 · 按 Ctrl+Alt+Enter 释放」与系统状态栏）
- `scripts/type_chars.ps1`、`scripts/fg_state.ps1`（本次新增取证脚本）