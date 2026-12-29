# 0.6.4-beta.2：出包与三台安装验收证据（重点：锁定态热键修复复测）

- 日期：2026-12-29（UTC+8）
- 仓库/分支：`D:\dev\SunMoonLink` / `main`；基线 `9ca0847c660e94446992c4f12ba308546f2b1264`（0.6.4-E）；子模块 `core/third_party/moonlight-common-c` gitlink `f007641bd148a0d2f3b611178f4f606facb9156b`（未动）
- 本版相对 0.6.4-beta.1 只多一个修复：0.6.4-E「锁定 / 系统键捕获态下释放与停流热键不响应」（已在基线 9ca0847c 内；根因是钩子吞键后异步键状态不更新、热键轮询恒假，改为钩子按物理按下/抬起边沿记 pending，与 AsyncKeyDown 轮询互斥）
- 版本定位：`0.6.4-beta.1` 是内部测试包，不对外发布、保留不覆盖；`0.6.4-beta.2` 是对外候选包
- 本卡不宣称：不建 tag、不建 Release（下一张卡）；不改 0.6.4-beta.1 与 0.6.3-beta.1 两个包；不改主机程序与主机配置（A 机 apps.json 临时改名用于造智能相对态，已还原并校验）；安装包不入库
- 卡面口径修正（前置事实 3）：Host 档锁定下 Alt+Tab / Win / Alt+F4 的正确口径是「本地拦下、照旧转发被控端」（与 0.6.4-出包 f3 一致），不是「主机端计数 0」；本 README 按本口径记录

## 一、版本与出包

### 1. 版本字段（`package.json`）

```
-  "version": "0.6.4-beta.1",        +  "version": "0.6.4-beta.2",
-    "buildVersion": "0.6.4.1",       +    "buildVersion": "0.6.4.2",
```

`git diff --numstat -- package.json` 为 `2 2`（仅以上两行），未改其它字段。

### 2. 完整 dist 链

`npm run dist`（apply-vendor-patches → build-vdd-assistant → verify-host → electron-builder --dir → verify-host --check-packaged → build-vdd-assistant --check-packed → electron-builder --win nsis）一次跑通。构建日志 `dist\0.6.4-beta.2-build.log`（7,503 B，末行 `EXITCODE=0`，不入库）；打包校验行：「[vdd-assistant] OK 打包产物存在且大小正常：87040 字节（>= 61440）」。

### 3. 安装包与旧包核对（`dist\`，不入库）

| 包 | 大小（B） | SHA256 | 状态 |
|---|---|---|---|
| **本次** `SunMoonLink-Setup-0.6.4-beta.2.exe` | **222,970,331** | `8FCE39DC4498F65AADDBF2726664FCC6D9250BB0CB0CBC111FE9C95AFCBC977E` | 对外候选包 |
| `SunMoonLink-Setup-0.6.4-beta.1.exe` | 222,970,089 | `A25B4B194AE0B997C4F4FECB8F9E3503309A704344C92B057EC594BAED42A908` | 内部测试包，未动 |
| `SunMoonLink-Setup-0.6.3-beta.1.exe` | 222,967,634 | `49E5C57F3E597309207DD766769C9DE93FFBD3BC5AD4653E9A26C4DE6B7EACE1` | 未动 |

- 安装器 FileVersion=`0.6.4.2`，ProductVersion=`0.6.4-beta.2`。
- `win-unpacked\SunMoonLink.exe` 250,531,328 B，FileVersion=`0.6.4.2` / ProductVersion=`0.6.4.0`。

### 4. 包内核对（`dist\win-unpacked` 与 dev 产物对照，详见 `logs\01_package_audit.txt`）

| 文件 | 大小（B） | SHA256 | 备注 |
|---|---|---|---|
| `resources\core\smcore.exe` | 1,367,552 | `CF31BAD75246AE55D40EF98E57ED92A17612FD38D0775D9376BFC2E41BFDD66A` | 与 `core\build\Release\smcore.exe`（dev 构建）**大小与 SHA256 完全一致**，同 HEAD 9ca0847c 同源；beta.1 包内为 1,367,040 B / `055B7228…`，本版多 512 B 为 0.6.4-E 修复增量 |
| `resources\vdd-assistant\VddAssistant.exe` | 87,040 | `DCE58858E0122576B50A8FAB361DBEFDFEEDC4FFB684F8C63A2B130F823AD6EE` | 在包内，大小正常 |
| `resources\app.asar` | 1,074,242 | `74B51F4E8D8B9EEC2BA3AFC9E09B17F11A22F97EF19E0CD639676D6758E39218` | 内 `package.json` version=`0.6.4-beta.2`（electron-builder 剥离 build 段，buildVersion 只在 exe 版本资源体现） |

全包文本扫描（node 审计脚本遍历 `dist\win-unpacked` 187 个文件 + 安装包 exe = 188 个文件，逐文件按 UTF-8 与 UTF-16LE 检索）：

- `SML_E_TEST_APPID`：**0 命中**
- `SML_TEST_CURSOR_MODE_FAIL`：**0 命中**
- `SML_CURSOR_MODE_FAIL`：**0 命中**
- `SML_E_DIAG_FILE`：**0 命中**
- 旧文案「外部安装，卸载不会删除」：**0 命中**；新文案「外部安装，虚拟屏模式不支持」：**1 命中**

## 二、三台覆盖安装（`/S` 静默覆盖）

### 1. FROSTIX（自家 VDD，其主机侧被 A 机等控制端连接；同一机也是本次热键测试的客户端）

日志：`logs\a_FROSTIX_pre.txt`、`logs\a_FROSTIX_install.txt`、`logs\a_FROSTIX_post.txt`。

| 项 | 安装前 | 安装后 |
|---|---|---|
| 退出码 / 耗时 | — | **0** / 39.9 s（安装器自动拉起的客户端由测试关闭） |
| 版本 | 0.6.4.1 / 0.6.4.0 | **0.6.4.2 / 0.6.4.0**（卸载项 `SunMoonLink 0.6.4-beta.2`） |
| 双服务 | SMLVddAssistant Running/Automatic；SunshineService Running/Automatic | 同左（均 Running） |
| 桌面屏数 | 2（DISPLAY1 2560x1440 主屏 + DISPLAY2 1707x1067 @-2560） | **2，不变** |
| VDD 记录 | Stage=installed、InstalledAt 18:23:43、MonitorInstanceIds `…40` | Stage=installed、InstalledAt **21:43:15**、MonitorInstanceIds `…41`、DeviceInstanceId `ROOT\DISPLAY\0002`、oem83.inf |
| 主机配置 | — | 未改：apps.json 149 B `0FE6BB2D…A11315`、sunshine.conf 311 B `4EA692A4…FDDD94` |

### 2. A 机 PC-20260803HECV（自家 VDD，192.168.31.178，本次全部热键/键盘/光标测试的被控端主机）

日志：`logs\b_A_pre.txt`、`logs\b_A_post.txt`。

| 项 | 安装前 | 安装后 |
|---|---|---|
| 退出码 / 耗时 | — | **0** / 20.8 s |
| 版本 | 0.6.4.1 / 0.6.4.0 | **0.6.4.2 / 0.6.4.0**（卸载项 `SunMoonLink 0.6.4-beta.2`） |
| 双服务 | 均 Running/Automatic | 均 Running/Automatic |
| 桌面屏数 | 1（DISPLAY1 2560x1440） | **1，不变（2560x1440）** |
| VDD 记录 | Stage=installed、InstalledAt 18:29:27、MonitorInstanceIds `…2f` | Stage=installed、InstalledAt **21:47:09**、MonitorInstanceIds `…30`、`ROOT\DISPLAY\0002`、oem7.inf |
| 主机配置 | — | 未变：apps.json 149 B `0FE6BB2D…A11315`、sunshine.conf 1,315 B `72A1674C…73FD10`、sunshine.exe 313,322,537 B `549B886E…11DEB3C`（安装后及收尾均已复核） |

### 3. TC572（用户自装 VDD，外部安装场景）

日志：`logs\01_baseline_pre.txt`、`logs\02_tc572_install.log`、`logs\tc572_install-log_02_tc572_install.log.txt`、`logs\03_post.txt`、`logs\03_tc572_settings_vdd.txt`；截图 `screens\tc572_settings_vdd.png`（52,620 B）。

| 项 | 安装前 | 安装后 |
|---|---|---|
| 退出码 / 耗时 | — | **0** / 25.5 s（提权脚本 `scripts\02_tc572_install.ps1`，`Start-Process powershell -Verb RunAs -Wait`） |
| 版本 | 0.6.4.1 / 0.6.4.0 | **0.6.4.2 / 0.6.4.0**（卸载项 `SunMoonLink 0.6.4-beta.2`） |
| 双服务 | 均 Running/Automatic | 均 Running/Automatic |
| 桌面屏数 | 2（1920x1080 主屏 + DISPLAY28 1463x823 @-2560） | **2，不变** |
| 用户 VDD | `ROOT\DISPLAY\0003` MikeTheTech / oem73.inf，Status=Started | **仍 Started，未被 disable、卸载未删**（输出同左） |
| VDD 记录（外部最小 5 字段） | DeviceInstanceId=ROOT\DISPLAY\0003、Schema=1、Source=external、Stage=external、InstalledAt 18:31:40 | 同 5 字段，Source=external、Stage=external、InstalledAt **21:49:06** 刷新；安装日志 `pre-existing VDD detected (user-installed), registering only: instance=ROOT\DISPLAY\0003 provider=MikeTheTech status=OK problemCode=0` + `external minimal record written … (fields: Schema Stage Source DeviceInstanceId InstalledAt)` |
| 设置页「本机虚拟屏」只读文案 | — | 标题「外部安装，虚拟屏模式不支持」（`BODY_HAS_NEW=true`），说明段「这台电脑已装有第三方虚拟显示器，本程序不接管它的启停、分辨率和摆位。扩展虚拟屏需要本程序自带的虚拟显示驱动；卸载本程序不会删除你自己的驱动和设置。」；`BODY_HAS_OLD=false`、`BAD_WORDING=false` |

## 三、热键复测（本版重点）

测试拓扑：FROSTIX 安装版 0.6.4-beta.2 客户端（`--remote-debugging-port=9333`，pid 5100）→ 被控端 A 机 PC-20260803HECV。客户端 core 日志 `%APPDATA%\SunMoonLink\logs\core-tab1/2/3-20261229.log`；A 机侧另有独立低级键盘钩子观察器 `host_key_observer.ps1`（只读，记录物理键码 DOWN/UP，`logs\host_keys.csv`）。

关于「A 机至少复验 Host 档一次」的落点：本轮 Host 档整段操作（释放/恢复/长按/连按/系统键/停流）全程由 A 机侧观察器独立取证（`logs\host_keys.csv`，KEY 行 131 条）：Host 档热键与停流各时段无 0x0D、无 0x51，系统键 0x09/0x5B/0x73 各收到一对。未做「A 机当客户端反向连 FROSTIX」的复验（本轮不宣称）。

### 1. Host 档（使用被控端鼠标，锁定态）— `logs\g_host_hotkeys.txt`，截图 `screens\c_host_*.png`（6 张）

| 步骤 | 操作 | 读数 | 结果 |
|---|---|---|---|
| H0 / 初始 | 切到 Host 档，点击画面锁定 | HUD `locked=true released=false mode=host hide=true`，提示「鼠标已锁定 · 按 Ctrl+Alt+Enter 释放」 | 通过 |
| C1 / 释放 | 按 `Ctrl+Alt+Enter` 一次（21:57:18.961） | `[154.361] 补松 2 个键（快捷键释放鼠标）`、`[154.398] 本地光标已恢复`、`退出锁定（Ctrl + Alt + Enter）丢弃余量 0 px`、`强制释放鼠标（mouseMode=host…）`、`系统键捕获 放行本地（…lock=0…）`；`hud mouse=1 keyboard=1 released=1 mode=host hide=1`；HUD `locked=false released=true`，提示「鼠标已释放（使用被控端鼠标档）· 再按 Ctrl+Alt+Enter 或点击画面恢复」 | 通过 |
| C2 / 恢复 | 再按一次（21:57:20.999） | `[156.379] 快捷键 Ctrl + Alt + Enter（再次按下） -> 已恢复鼠标（mouseMode=host…）`、`进入捕获 原因=被控端档进入即捕获 行为=absolute-locked`、`进入锁定 …1280,763`、`系统键捕获 生效（…lock=1…）`；`hud … released=0 mode=host`；HUD 提示「鼠标已恢复（使用被控端鼠标档）」 | 通过 |
| C3 / 长按 | 按住 `Ctrl+Alt+Enter` 1200 ms（含自动重复） | 只出现 1 次释放：`[158.413] 补松 2 个键`、`[158.454] 退出锁定`、`released=1`；无第二次释放或恢复行 | 通过（只触发一次） |
| C4 / 连按两次 | 恢复后快速按两次（21:57:26.127 起） | 第一次 163.327 释放（`released=1`）→ 第二次 164.330 恢复（`released=0`）；计数 2 次，日志各一对 | 通过（计两次） |
| A 机观察 | 上述 21:57:05.019–21:57:15.276（Host 热键段，A 机时钟慢约 14.7 s） | host_keys.csv 该段仅 0xA2（Ctrl）/0xA4（Alt）成对，**0x0D 0 条**、0x51 0 条 | 通过 |

注：Host 档 HUD `hide=1` 为该档「恒隐藏本机箭头、只显示被控端箭头」的既有语义，未改。

### 2. 智能相对态（非桌面场景）— `logs\h_smart_relative_hotkeys.txt`，截图 `screens\d_smart_*.png`（6 张）

造场景：按 0.6-F 的 apps.json 备份改名法，把 A 机主机 `apps.json` 桌面条目 `name` 由「桌面」改为 `SMLND`（只改 name 字段，其余不动），记录在 `backup\apps.json.before / apps.json.modified / apps.json.after_restore`。客户端复连日志：`使用 appid=1305821115 appKind=non_desktop（智能档 S6）`；选「智能」档 +「无边框全屏」并点击画面后：`[输入][智能] decision=relative mapping=relative-locked reason=non_desktop_fullscreen_relative fallback=0 full=1 rect=0,0,2560,1440 cursorIn=1 focused=1 app=non_desktop`。

| 步骤 | 操作 | 读数 | 结果 |
|---|---|---|---|
| D1 / 进入相对锁定 | 智能档 + 无边框全屏 + 点击画面 1280,720（21:59:15 起） | HUD `mode=smart locked=true released=false hide=true`；提示「鼠标已锁定 · 按 Ctrl+Alt+Enter 释放」 | 通过 |
| D2 / 释放 | 按 `Ctrl+Alt+Enter`（21:59:23.869） | `[23.509] 补松 2 个键（快捷键释放鼠标）`、`[23.546] 本地光标已恢复`、`退出锁定（Ctrl + Alt + Enter）丢弃余量 0 px`、`强制释放鼠标（mouseMode=smart…）`、`系统键捕获 放行本地（mode=2 disp=1 … lock=0…）`、`画面内本机光标 恢复（档位=smart … 智能相对=1 已释放=1 … 锁定=0 …）`；`hud mouse=1 keyboard=1 released=1 mode=smart hide=0` | 通过 |
| D3 / 恢复 | 再按一次（21:59:26.047） | `[25.650] 快捷键 Ctrl + Alt + Enter（再次按下） -> 已恢复鼠标（mouseMode=smart…）`、`进入捕获 原因=智能档相对态 行为=relative-locked 光标回中=是`、`进入锁定 裁剪=0,0 2560x1440 …`、`系统键捕获 生效（mode=2 disp=1 … lock=1…）`、`画面内本机光标 隐藏（…锁定=1…）`；`hud … released=0 mode=smart hide=1` | 通过 |
| D4 / 长按 | 按住 1200 ms（21:59:28.185 起） | 只 1 次释放（`[27.979] 补松 2 个键`、`[28.017] 退出锁定`、`released=1`），无第二次 | 通过（只触发一次） |
| D5 / 连按两次 | 恢复后快速按两次（21:59:31.613 起） | 33.046 释放（`released=1`）→ 34.369 恢复（`released=0`），共 2 次 | 通过（计两次） |
| A 机观察 | 21:59:09.957–21:59:21.070（智能相对热键段） | 仅 0xA2/0xA4 成对，**0x0D 0 条**、0x51 0 条 | 通过 |

### 3. 停流热键 `Ctrl+Alt+Shift+Q`（两种锁定来源各一次）

| 来源 | 日志 / 截图 | 停流前标签页状态 | 按停流键 | 停流后标签页状态（含 4 s 后） | core / app 日志 | A 机观察 |
|---|---|---|---|---|---|---|
| Host 档锁定（tab1） | `logs\g_stop_host_locked.txt`；`screens\e_host_before_tab.png / e_host_after_tab.png / e_host_after_4s.png` | `{"tabs":[{"id":1,"dev":"dev_1798293660603_0"}],"active":1,"remote":true,"view":"host","toast":"","modal":""}` | 21:57:46.487 | `{"tabs":[],"active":null,"remote":false,"view":"host","toast":"","modal":""}`（无 toast/modal、无断开提示、无自动重连） | `EVT user-stop`、`收到 Ctrl + Alt + Shift + Q -> 停流并解锁`、`Stop() 兜底解锁，裁剪已放开`、`退出锁定（线程退出）`、`补松 3 个键（线程退出）`；app `render:mount 退出 key=tab1 code=0`（21:57:46.667） | 该段仅 0xA2+0xA4+0xA0，**0x51 0 条** |
| 智能相对态（tab2） | `logs\g_stop_smart_relative.txt`；`screens\e_smart_before_tab.png / e_smart_after_tab.png / e_smart_after_4s.png` | `{"tabs":[{"id":2,…}],"active":2,"remote":true,…}` | 21:59:52.266 | `{"tabs":[],"active":null,"remote":false,…}`（同上，4 s 后仍空） | `EVT user-stop`、`收到 Ctrl + Alt + Shift + Q -> 停流并解锁`、`补松 3 个键（解锁请求）`、`Stop() 兜底解锁`、`退出锁定（解锁请求）`、`解锁请求（mouseMode=smart 原本锁定=是 已放开裁剪=是）`、`已发本地光标通道关闭请求（IDX_CURSOR 0x5509 mode=0，返回 0）`；app `render:mount 退出 key=tab2 code=0`（21:59:52.252） | 该段仅 0xA2+0xA4+0xA0，**0x51 0 条** |

说明：host_keys.csv 整表 131 条 KEY 行里 `0x51` 共 2 条（DOWN/UP 一对），是 f1「Client 档画面内打字 q1w2e3」中的字母 q（t=83000/83056，对应 21:55:15.84），不是停流热键；`0x0D` 整表 **0 条**。整表直方图：0xA4×52、0xA2×28、0x00×29（注入噪声）、0xA0×4、0x09/0x5B/0x73/0x31/0x32/0x33/0x45/0x57/0x51 各 2。

## 四、键盘与光标回归

### 1. 键盘（`logs\f_keyboard.txt`，截图 `screens\c_host_after_system_keys.png`，A 机 `logs\host_keys.csv`）

| 项 | 操作 | 客户端读数 | A 机观察 | 结果 |
|---|---|---|---|---|
| f1 Client 档画面内打字 | 切「使用主控端鼠标」，点击画面锁前台，在画面内打 `q1w2e3` | core `键盘 14`（转发到 14 次）、`最后 VK 0x33`、`拒:前台 0` | 收到 0x51/0x31/0x57/0x32/0x45/0x33 各 DOWN/UP 一对（t=83000–83617），逐键收到 | 通过 |
| f2 Client 档失焦打字 | Alt+Tab 切到本机记事本（pid 24732）后打 `z9x8c7` | `拒:前台` 8→14、`键盘` 仅 +2（Alt+Tab 修饰键）不增长 | 该时段无 z/9/x/8/c/7 任何键，**0 字节** | 通过 |
| f3 Host 档锁定系统键 | Host 档锁定下依次 Alt+Tab、Win、Alt+F4 | `系统键捕获转发 vk=0x09（DOWN/UP）`、`vk=0x5B（DOWN/UP）`、`vk=0x73（DOWN/UP）`；每步后 SunMoonLink pid 5100 仍为前台（`fg=0x37129E pid=5100`）、进程存活 4 个（Electron 未被关、本机不切换），HUD 仍 `locked=true` | host_keys.csv 收到 0x09（t=185600/185671，alt=1）、0x5B（187703/187784）、0x73（189789/189860，alt=1）各一对 | 通过（本地拦下、照旧转发被控端，与 0.6.4-出包 f3 一致） |

### 2. 光标

| 项 | 操作 | 读数 | 结果 |
|---|---|---|---|
| g1 Host 档 30 秒快速移动 | Host 档无边框全屏锁定，`fast_move.ps1` 30 s 往返扫动（rows=10,718,1425,48,20,10,4，steps=200，delay=0） | `logs\s1_host_fastmove_30s.txt`：START 22:01:42.528 → END 22:02:19.181，sweeps=**255**，录屏 `screens\s1_after_host_fastmove_fullscreen_30s.mp4`（289,472 B，540 帧 30fps 约 36 s）；`logs\s1_after_core_segment.txt`：核心段 274..509 行 `画面内本机光标 恢复` **0 次**、`隐藏` 0 次、cursor_event_lines=0；`logs\s1_cursorinfo.csv` 31,022 行：hcur=0（blank）15,510 行、blank 0x16AC1267 15,511 行、标准箭头 0x10005 **0 次** | 通过（画面内本机箭头恢复 0 次） |
| g2 鼠标三档切换 5 次 | 「使用被控端鼠标 / 使用主控端鼠标 / 智能」依次点击，循环 5 轮（21:56:19 起） | `logs\e_mode_switch_5cycles.txt`：15 次点击均 `clicked=on`、按钮态与 `mode` 一致；core `[输入][模式]` 依次 `mouseMode=host 行为=absolute-locked` → `mouseMode=client 行为=absolute-unlocked` → `mouseMode=smart 行为=absolute-unlocked`，每轮一致，5 轮全同 | 通过（3 档 × 5 次共 15 次一致） |

## 五、已知限制复现与 Release 说明草稿

详细记录：`logs\kk_known_limit_repro.txt`（含 k1–k4 四次尝试经过）；取证录屏与关键帧在 `screens\`：`k3_client_drag_hostwin.mp4`（使用主控端鼠标档，有效复现）、`k4_smart_drag_hostwin.mp4`（智能档，有效复现），及 k3_client/k4_smart 的 `f*_single / f*_two_arrows / f*_single_after_release` 帧截图与放大图。

- **复现结论：已复现。** 使用主控端鼠标档拖动 A 机记事本标题栏空白区（1300,621 → 1900,900，elapsed 568 ms），30fps 录屏第 58–65 帧共 **8 帧（≈0.27 s）** 同框出现两个标准白箭头（如帧 59：(673,322) 与 (719,343)；帧 65：(881,419) 与 (950,450)），帧 66 起（松手后）恢复只剩 1 个箭头；智能档拖动回原位（1900,900 → 1250,627，elapsed 568 ms），第 59–65 帧共 **7 帧（≈0.23 s）** 双箭头（帧 60：(800,387) 与 (875,420)；帧 65：(625,314) 与 (675,336)），帧 66 起恢复单箭头。两个箭头均沿拖动路径一前一后：前一个为客户端本机箭头，后一个为被控端桌面合成光标随帧带过来。
- 主机侧只读核对：A 机 sunshine.log 22:01:16.474 enabled → 22:01:22.024 disabled → 22:03:06.697 enabled for session 1，此后至 22:11（含两次拖动）0 条 `Local cursor mode` 切换行 —— 主机未切模式，双箭头是 Windows 窗口移动循环把光标合成进桌面帧导致。
- 另记两次非结论尝试（k1 未录屏、k2 点到 Win11 记事本标签页触发 tear-off 重挂，非「拖标题栏」口径，录屏 `k2_client_drag_hostwin.mp4` 逐帧单箭头）。
- 还原：A 机记事本窗口拖回原 rect 790,610..1590,1110；apps.json 已还原（`logs\host_restore_verify.txt`：149 B `0FE6BB2D…A11315`、两服务 Running、1 屏 2560x1440）。

### Release 说明「已知限制」文字草稿（可直接放入下一张卡的 Release 正文）

```markdown
### 已知限制

- 在「智能」档或「使用主控端鼠标」档下，快速拖动被控端窗口的标题栏（或任何会触发 Windows 窗口移动循环的操作）时，画面可能短暂出现第二个鼠标箭头（本机箭头旁边多出一个被控端合成进桌面帧的光标，约 0.2–0.3 秒），松手后即恢复。这是 Windows 桌面合成导致，本版不修。
```

## 六、验收三态（a–i，逐条三态，无「部分通过」）

| 项 | 验收内容 | 结论 | 依据 |
|---|---|---|---|
| a | 版本：两字段正确，diff 仅两行 | **通过** | `git diff --numstat -- package.json` = 2/2；仅 version 0.6.4-beta.2、buildVersion 0.6.4.2 两行 |
| b | 出包：包生成成功、大小与 SHA256 已记录；beta.1 与 0.6.3-beta.1 两包仍在且哈希未变 | **通过** | `dist\SunMoonLink-Setup-0.6.4-beta.2.exe` 222,970,331 B `8FCE39DC…C977E`；完整 dist 链 EXITCODE=0；beta.1 `A25B4B19…2A908`、0.6.3-beta.1 `49E5C57F…B7EACE1` 均未变 |
| c | 包内：smcore 同源说明清楚、VddAssistant 在包内、测试开关与旧文案 0 命中 | **通过** | `logs\01_package_audit.txt`：smcore.exe 1,367,552 B `CF31BAD7…FDD66A` 与 dev 构建完全一致；VddAssistant.exe 87,040 B 在包内；188 文件扫描 SML_E_TEST_APPID / SML_TEST_CURSOR_MODE_FAIL / SML_CURSOR_MODE_FAIL / SML_E_DIAG_FILE / 旧文案均 0 命中 |
| d | 三台安装：退出码 0、双服务 Running、版本号 0.6.4-beta.2 / 0.6.4.2、桌面屏数不变；TC572 外部安装 5 字段记录与只读文案仍正确 | **通过** | FROSTIX 0 / 39.9 s、A 机 0 / 20.8 s、TC572 0 / 25.5 s；三台均 0.6.4.2（卸载项 SunMoonLink 0.6.4-beta.2）、双服务 Running、屏数 2/1/2 不变；TC572 Source/Stage=external 最小 5 字段、用户 VDD 仍 Started、设置页只读文案正确（`BODY_HAS_NEW=true`、`BODY_HAS_OLD=false`、`BAD_WORDING=false`） |
| e | 热键：Host 档释放/恢复、长按/连按计数、主机端 0x0D 为 0；相对态同上；停流两种锁定来源均生效且语义不变 | **通过** | `g_host_hotkeys.txt`（C1 释放 released=1、`已恢复鼠标（mouseMode=host）`；C2 恢复 released=0；C3 长按 1 次；C4 连按计 2 次）、`h_smart_relative_hotkeys.txt`（同四项读数一致）、`g_stop_host_locked.txt` / `g_stop_smart_relative.txt`（tabs→[]、无提示、不重连、`render:mount 退出 code=0`）；A 机 host_keys.csv 整表 0x0D=0、停流时段 0x51=0。注：A 机以被控端观察器口径全程复验 Host 档，未做 A 机当客户端的反向复验 |
| f | 键盘：画面内发送、失焦 0 字节、Host 档系统键按既有口径拦本地并转发远程 | **通过** | `f_keyboard.txt`：Client 档画面内 q1w2e3 主机逐键收到；Alt+Tab 后记事本 z9x8c7 主机 0 字节（`拒:前台` 8→14）；Host 档锁定 Alt+Tab/Win/Alt+F4 本地拦下（pid 5100 仍前台、进程存活、HUD 仍 locked）且转发主机 0x09/0x5B/0x73 各一对（与 0.6.4-出包 f3 口径一致） |
| g | 光标：Host 档 30 秒 0 闪现（录屏）；三档切换一致 | **通过** | `s1_host_fastmove_30s.txt` + `s1_after_core_segment.txt`（恢复 0 次）+ `s1_cursorinfo.csv`（标准箭头 0 次、31,022 行）+ 录屏 `s1_after_host_fastmove_fullscreen_30s.mp4`（255 sweeps / 540 帧）；`e_mode_switch_5cycles.txt` 三档各 5 次共 15 次一致 |
| h | 已知限制：复现记录齐全，Release 说明段落草稿已写 | **通过** | `logs\kk_known_limit_repro.txt` + `screens\k3_*`、`k4_*`（录屏、关键帧、放大图）；本 README 第五节 Release「已知限制」草稿 |
| i | 文档：README、总账第十一节追加、.gitignore 例外 | **通过** | 本文件；`docs\0.6-大版本总账.md` 第十一节追加 0.6.4-beta.2 段；`.gitignore` 追加 `!docs/0.6.4-beta.2-evidence/logs/*.log`（`logs\02_tc572_install.log` 入库） |

## 七、环境还原与提交

- FROSTIX 客户端：SunMoonLink 全部进程已结束（0 个）；`%APPDATA%\SunMoonLink\config.json` 已用 `backup\config.before.json` 覆盖还原（3,719 B，SHA256 `1240F6227304698D81CCDA6B1FAA328DFF6151DE8F1B40FE52E44FED607DB342`）；临时 node 服务（sml_srv_0642.js、sml_put_0642.js）已停，8971/8973 无监听。
- A 机：apps.json 已还原为 `backup\apps.json.after_restore`（149 B，SHA256 `0FE6BB2D…A11315`，与备份一致），两服务 Running，1 屏 2560x1440；host_key_observer 已停止（`host_keys.csv` 取回）；sunshine.conf / sunshine.exe 哈希未变；记事本窗口已拖回原位。
- TC572：安装版客户端已关闭；用户 VDD 未动。
- 仓库：安装包不入库（`dist/` 被忽略）；测试开关与诊断日志均未进包、未进 main；子模块 gitlink 仍 `f007641…`（工作区既有 dirty 未 stage）；单提交前缀 `0.6.4-beta.2-出包:`，含 package.json 两字段、本证据目录、总账第十一节追加、.gitignore 例外；禁 force，push origin main。

## 八、证据文件索引

- `logs\`：`01_package_audit.txt`（出包审计）、`a_FROSTIX_*`、`b_A_*`、`01_baseline_pre.txt`、`02_tc572_install.log`、`tc572_install-log_02_tc572_install.log.txt`、`03_post.txt`、`03_tc572_settings_vdd.txt`、`g_host_hotkeys.txt`、`h_smart_relative_hotkeys.txt`、`g_stop_host_locked.txt`、`g_stop_smart_relative.txt`、`host_keys.csv`（A 机按键观察原始记录）、`host_restore_verify.txt`、`f_keyboard.txt`、`e_mode_switch_5cycles.txt`、`s1_host_fastmove_30s.txt`、`s1_after_core_segment.txt`、`s1_cursorinfo.csv`、`s1_fastmove.txt`、`k1_client_drag_attempt.txt`、`kk_known_limit_repro.txt`
- `screens\`：`c_host_*`（6）、`d_smart_*`（6）、`e_host_* / e_smart_*`（6，停流前后与 4 s 后）、`tc572_settings_vdd.png`、`s1_after_host_fastmove_fullscreen_30s.mp4`、`k2_client_drag_hostwin.mp4`、`k3_client_drag_hostwin.mp4` + `k3_client_f57/f59/f65/f66*.png` + `k3_zoom_f59_pair.png / k3_zoom_f65_pair.png`、`k4_smart_drag_hostwin.mp4` + `k4_smart_f58/f60/f65/f66*.png` + `k4_zoom_f60_pair.png`
- `scripts\`：测试与取证脚本（snapshot / install / hotkey / mode / cursor / drag / phase_* 等）
- `backup\`：`config.before.json`、`apps.json.before / .modified / .after_restore`