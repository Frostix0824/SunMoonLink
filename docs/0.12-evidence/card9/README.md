# SunMoonLink 老包 v0.12 · 卡 9/11 证据报告

- 日期：2027-01-01（本地时间 UTC+8）
- FROSTIX：`client:582478:1800352198573940`，安装版 `C:\Program Files\SunMoonLink\SunMoonLink.exe`（0.12.0-beta.1）
- A 机：PC-20260803HECV `client:582478:3568332815790153`
- 源码 HEAD：`c8b3fdd`（0.12-7），全程未改代码、未重打包、未改版本号

## 结论摘要

1. **任务 A**：100% / 125% / 150% / 175% 四档全部**无黑边**；前三档与卡 3 源码态一致，175% 档临时开 NVIDIA DSR 把桌面抬到 3840×2160 后实测客户区 **2100×1400**（比卡面期望 2100×1392 高 8px，原因是 4K 桌面工作区高 2112，窗口不再被原 2560×1440 桌面的工作区高 1392 钳制），左右、上下均无黑边，也不存在屏幕物理尺寸不足。
2. **任务 B**：P1 按卡面端口清单阻断后**活动串流未断**（不计真断网）；P2 补入活动会话实际使用的 UDP 47998–48000、TCP 48010 后达成真断网。P2 于 20:42:27.770 阻断，20:42:51.137 出现中央提示「网络连接中断，正在重连（第 1/5 次）」，画面黑约 83.1 s；防火墙规则由预先登记的计划任务于 20:43:57.036 到点自删（实际 20:43:58.014–20:43:59.040 删完，rules 4→0、防火墙三档回 False），客户端自动重连成功（attempt=4）并出画面，未发现“卡死不重连 / 提示缺失 / 恢复后不出画面”缺陷。
3. **任务 C**：本任务确实开了 DSR（2.25x 旧版缩放），测完已关闭；NVIDIA App「DSR - 因数」显示「关」，桌面与 Windows 设置均回到 **2560×1440@180**，无 3840×2160 模式残留；副屏缩放保持/恢复为 150%。
4. **收尾**：A 机阻断规则与计划任务均已清理（0 条 / 0 个），防火墙回原始全 False，ping 与端口监听正常；FROSTIX 客户端 `opts.scale` 已还原 100，重启安装版并成功重建对 A 会话；包大小 223,191,684 B、SHA256 `E9AD2FB50B5EF7FDC2B1BC783AD31EAC6946505813E8AB5A5012300D3C684622` 与卡面一致。

---

## 一、任务 A：安装版四档窗口复测

测试条件：安装版 0.12.0-beta.1，串流 A 机物理屏 2560×1440@60（tab1）；FROSTIX 主屏 `\\.\DISPLAY1` H27T22S 原桌面 2560×1440@180（工作区 2560×1392）；**每档 Windows 主屏显示缩放固定 100%**（175% 档切到 4K 后 Windows 曾自动给主屏设 150%，已在测量前改回 100%，`GetDpiForSystem=96`）；档位通过 `%APPDATA%\SunMoonLink\config.json` 的 `opts.scale` 切换后重启安装版客户端。表中尺寸均为物理像素；外框含不可见缩放边框（左/右/下各 8px，上 0）。

| 系统缩放档位（opts.scale） | Win32 外框（另记） | Win32 GetClientRect 客户区 | 渲染层实际尺寸（inner CSS / dpr / 物理） | 界面三段高度（CSS / 物理） | 画面区实际像素（rect） | 黑边（物理 px / 方向 / 是否屏幕物理不足） |
|---|---|---|---|---|---|---|
| 100% | 1216×808 @ (672,296)，客户区原点 (680,296) | 1200×800 | 1200×800 / 1.0 / 1200×800 | 40+40+45 = 125 / 40+40+45 = 125 | x0 y125 **1200×675** | 无（0×0）；非物理不足 |
| 125% | 1516×1008 @ (522,196)，客户区原点 (530,196) | 1500×1000 | 1200×800 / 1.25 / 1500×1000 | 40+40+45 = 125 / 50+50+56.25 = 156.25 | x0 y156 **1500×844** | 无（0×0）；非物理不足 |
| 150% | 1816×1208 @ (372,96)，客户区原点 (380,96) | 1800×1200 | 1200×800 / 1.5 / 1800×1200 | 40+40+44.5 = 124.5 / 60+60+66.75 = 186.75 | x0 y187 **1800×1013** | 无（0×0）；非物理不足 |
| 175%（DSR 3840×2160） | 2116×1408 @ (862,356)，客户区原点 (870,356) | 2100×1400 | 1200×800 / 1.75 / 2100×1400 | 40+40+45 = 125 / 70+70+78.75 = 218.75 | x0 y219 **2100×1181** | 无（0×0）；非物理不足 |

逐档核对结果（客户端 core / app 日志与探针一致）：

- **100%**：core `ipc rect -> 0,125 1200x675`；`画幅映射: 缓冲 1200x675 视频 2560x1440 -> 矩形 0,0 1200x675（等比系数 0.4688）`；app `ui-scale` startup content=1200x800 zoom=1。无黑边。
- **125%**：core `ipc rect -> 0,156 1500x844`；`画幅映射: 缓冲 1500x844 视频 2560x1440 -> 矩形 0,0 1500x844（等比系数 0.5859）`；app `ui-scale` startup content=1500x1000 zoom=1.25。无黑边。
- **150%**：core `ipc rect -> 0,187 1800x1013`；`画幅映射: 缓冲 1800x1013 视频 2560x1440 -> 矩形 0,0 1800x1013（等比系数 0.7031）`；app `ui-scale` startup content=1800x1200 zoom=1.5。无黑边。
- **175%（DSR）**：DSR 把主屏抬到 3840×2160、Windows 主屏缩放 100% 后，工作区 3840×2112；core `ipc rect -> 0,219 2100x1181`；`画幅映射: 缓冲 2100x1181 视频 2560x1440 -> 矩形 0,0 2100x1181（等比系数 0.8201）`；app `ui-scale` startup content=2100x1400 zoom=1.75。无黑边。
  - 与卡面期望的差异如实说明：卡面写期望客户区 2100×1392，那是原 2560×1440 桌面工作区高 1392 钳制下的数值（卡 3 在该桌面高度下得到 2100×1392 且因工作区高不足出现左右 7/8 物理 px 黑边）。本卡用 DSR 把桌面抬到 3840×2160 后工作区高 2112，窗口高度不再被 1392 钳制，实测为 **2100×1400**（高度 +8px），左右与上下均无黑边；未改窗口尺寸去迁就界面。

证据：

- 每档客户端截图：`screens/tier100_session.png`、`tier125_session.png`、`tier150_session.png`、`tier175_session.png`
- 渲染层探针：`logs/tier100_probe.json`、`tier125_probe.json`、`tier150_probe.json`、`tier175_probe.json`
- Win32 外框/客户区：`logs/tier100_win.json`、`tier125_win.json`、`tier150_win.json`、`tier175_win.json`
- 原始日志位置：`%APPDATA%\SunMoonLink\logs\core-tab1-20270101.log`（`ipc rect` / `画幅映射`）、`app-20270101.log`（`ui-scale`）；100% 档摘录 `logs/tier100_core_lines.txt`

---

## 二、任务 B：真断网（A 机 Windows 防火墙 + 90 秒自动删除）

### B.1 方式与 P1 口径修正

- 断网只在 A 机（PC-20260803HECV）用 Windows 防火墙完成，不拔网线、不禁网卡。A 机原防火墙三档均为 False，测试时临时开启并在自删恢复时还原回全 False。
- **P1（20:39:02.050 应用，20:40:32.382–20:40:33.390 自删恢复）**：按卡面端口清单阻断 `47984-47989` + EasyTier 使用的 `11010-11011 / 15999 / 53789`，TCP/UDP × 入/出共 4 条规则。结果：FROSTIX 20:39:03–20:41:22 连续 76 行 poll 始终 `ready=true`、`fFps 22.6–22.8`、`fShown` 持续推进、`prompt=null`、`sessions=1`，**活动串流没有被断掉**。A 机主机 core 日志显示该活动会话实际走 **UDP 47998–48000 媒体/控制 + TCP 48010 RTSP**，不在卡面清单内。因此 **P1 不算真断网**，只作为“卡面端口清单不足”的如实记录；P1 首次脚本尝试还因 `New-NetFirewallRule` 的 `LocalPort` 逗号串语法校验失败（rules=0），已当场恢复防火墙并在 `events.log` 记 `ABORT_P1_SETUP`，随后才跑的正式 P1。
- **P2 / P2b（达成真断网）**：仍用同一 Windows 防火墙方式，在卡面清单之外补入实际媒体/RTSP 端口 `47998-48000`、`48010`。P2 的 4 条规则（`SML-CARD9-CUT-P2-{TCP,UDP}-{IN,OUT}`，TCP/UDP 各入/出）：
  - TCP：`47984-47989 47998-48000 48010 11010-11011 15999 53789`
  - UDP：`47984-47989 47998-48000 48010 11010-11011 53789`
- 自删机制：阻断前在 A 机预先登记计划任务 `SML-CARD9-AUTO-DELETE`（+90 s 主任务，到点执行 `restore.ps1` 删除规则并恢复防火墙为原状态）及 `SML-CARD9-AUTO-DELETE-BACKUP`（+135 s 备份）。计划任务以 `PC-20260803HECV$` 系统账户运行，无需人工到机器前恢复；事后两个任务也已注销。

### B.2 P2 真断网三段读数

**P2 主测时间线（A 机/FROSTIX 本地时间，UTC+8）**

| 阶段 | 时刻 / 耗时 | 读数与事件 |
|---|---|---|
| 断前 | 20:42:25.412 起；亮度基线 20:42:27.927 | FROSTIX 正在串 A 且已出画面：`ready=true`、`fFps 22.8`、`fShown 229`、`sessions=1`、`prompt=null`；画面亮度 `mean 34.09 / dark 0% / center 40.30`。截图 `screens/B_01_before_session.png`、`screens/B_02_before_p2.png` |
| 触发阻断 | 目标 20:42:27.035；**实际应用 20:42:27.770** | 4 条规则生效，防火墙临时 Domain/Private/Public=True（见 `events.log` 20:42:27.792–20:42:28.085） |
| 断中：重连启动 | 20:42:49.990（日志 UTC 12:42:49.990Z） | 客户端主日志 `[WARN] 自动重连启动 key=tab1 reason=peer-lost`；20:42:50.046 FROSTIX 进入 `reconnecting` |
| 断中：**状态提示首次出现** | **20:42:51.137**，距阻断应用 **23.37 s** | 中央提示文案原文：**「网络连接中断，正在重连（第 1/5 次）」**；`ready=false`，`fShown 227`，`fFps 22.7` |
| 断中：重试计数推进 | 第 2/5 次 20:43:26.371；第 3/5 次 20:43:42.502；第 4/5 次 20:44:03.485 | 文案随尝试次数更新为「网络连接中断，正在重连（第 2/5 次）」「…第 3/5 次」「…第 4/5 次」；无独立弹窗反复弹出堆叠，是同一中央提示持续显示并更新计数 |
| 断中：画面变黑 | 首次黑采样 **20:42:51.252**；持续到 **20:44:14.343** 首次恢复正常 | 黑屏画面区 `mean 1.55 / dark 99.1% / center 19.22`（20:42:51.252）→ 最后黑采样 `mean 1.65 / dark 99.1%`（20:44:14.087）；**画面区黑约 83.1 s**（20:42:51.252→20:44:14.343，250 ms 采样间隔，黑区间约 82.8–83.1 s） |
| 恢复：规则到点自删 | 计划删除时刻 **20:43:57.036**；A 机 RESTORE start **20:43:58.014**；RESTORE done **20:43:59.040** | 自删事件：`rulesBefore=4` → `rulesAfter=0`、`firewall=Domain=False,Private=False,Public=False`；备份任务 20:44:42.945–20:44:43.681 再跑时 `rulesBefore=0` 无害（全程见 `logs/taskB_A_events.log`） |
| 恢复：自动重连并出画面 | 20:44:14.343 首次非黑画面 / 20:44:14.621 提示「已恢复」/ 20:44:14.529（日志 UTC 12:44:14.529Z）自动重连成功 | 画面 `mean 34.63 / dark 0% / center 46.12` 恢复正常；`ready=true`、`fFps 23`、`fShown 230`、`sessions=1`、`dead=[]`、`prompt=null`（20:45:44.728 poll）；提示「已恢复」显示约 3.35 s（20:44:14.621→20:44:17.969 清除）；无残留黑屏、无标签异常。截图 `screens/B_03_after_recover_p2.png`（20:46:48） |
| 从自删到第一帧耗时 | 见右列三个口径 | ① 计划删除时刻 20:43:57.036 → 自动重连成功 20:44:14.529 = **17.49 s**；② 实际删除完成 20:43:59.040 → 首次非黑画面 20:44:14.343 = **15.30 s**（→ 日志成功 20:44:14.529 = 15.49 s）；③ RESTORE start 20:43:58.014 → 首次非黑画面 = **16.33 s** |

**P2 客户端日志对应行（`app-20270101.log` 原样，UTC；+8 h 即本地时间）**

```
[2027-01-01T12:42:49.990Z] [WARN] 自动重连启动 key=tab1 reason=peer-lost
[2027-01-01T12:42:50.993Z] [INFO] AUDIOCH dev=dev_1798704562356_1 action=close owner=tab1 spk=0 sessions=0
[2027-01-01T12:42:50.995Z] [INFO] render:stop key=tab1 reason=reconnect stopReason=reconnect pid=29060
[2027-01-01T12:42:51.114Z] [INFO] [SMLCancel] skip host=192.168.31.178 why=stop:reconnect count=1
[2027-01-01T12:42:57.003Z] [INFO] render:mount 退出 key=tab1 code=null signal=SIGTERM
[2027-01-01T12:43:00.047Z] [INFO] [SMLCancel] sent host=192.168.31.178 why=reconnect result=fail
[2027-01-01T12:43:09.695Z] [INFO] [SMLCancel] sent host=192.168.31.178 why=reconnect-retry result=fail
[2027-01-01T12:43:16.299Z] [INFO] [SMLBusy] settle key=tab1 state=unknown release-failed cancelRetry=1 freed=false waited_ms=6604
[2027-01-01T12:43:24.302Z] [WARN] [FOLLOW] mount(tab1) 失败 code=ETIMEDOUT 读取被控端显示器列表失败：连不上被控端（ETIMEDOUT：peer timeout）
[2027-01-01T12:43:37.350Z] [WARN] [FOLLOW] mount(tab1) 失败 code=ETIMEDOUT 读取被控端显示器列表失败：连不上被控端（ETIMEDOUT：peer timeout）
[2027-01-01T12:43:53.403Z] [WARN] [FOLLOW] mount(tab1) 失败 code=ETIMEDOUT 读取被控端显示器列表失败：连不上被控端（ETIMEDOUT：peer timeout）
[2027-01-01T12:44:13.500Z] [INFO] [FOLLOW] mount(tab1) FOLLOW source=/displays is_primary=true display=\\.\DISPLAY1 device_id={5a4ae058-e393-5593-8f46-7d02e0010631} mode=2560x1440@180 max_fps=180 needRes=true needFps=false
[2027-01-01T12:44:13.524Z] [INFO] AUDIOCH dev=dev_1798704562356_1 action=open owner=tab1 spk=1 sessions=1
[2027-01-01T12:44:13.525Z] [INFO] render:mount 拉起 key=tab1 pid=5376 ...
[2027-01-01T12:44:14.528Z] [INFO] CAPS refresh fp=48a1471ab4e0e865af373fa9a0cddc2766b052ae7976de395e5bd77a2ddf6ba1 codecModes=0x301 -> 0x301 key=tab1
[2027-01-01T12:44:14.529Z] [INFO] 自动重连成功 key=tab1 attempt=4
[2027-01-01T12:44:14.529Z] [INFO] [SMLDead] cleared key=tab1 attempt=4
```

**P2b 补拍复跑（只用于补清晰截图，主读数仍用 P2）**：20:47:30.954 应用阻断（同 4 条 P2 规则），20:49:00.202 主任务到点自删（A 机实际 RESTORE 20:49:01.179–20:49:02.208，`rulesBefore=4 → rulesAfter=0`、防火墙全 False）；FROSTIX 侧 12:49:17.172/17.196 FOLLOW OK、render:mount 拉起，12:49:18.200（本地 20:49:18.200）`自动重连成功 key=tab1 attempt=4`、`[SMLDead] cleared key=tab1 attempt=4`。逐秒整窗抓帧 `logs/p2b_frames/`（156 帧）选出三张：

- `screens/B_04_cut_prompt_attempt1.jpg`（f030，20:48:02.005）：画面中央「网络连接中断，正在重连（第 1/5 次）」，标签显示「重连中」
- `screens/B_05_cut_prompt_attempt4.jpg`（f100，20:49:12.575）：画面中央「网络连接中断，正在重连（第 4/5 次）」
- `screens/B_06_recovered_prompt.jpg`（f107，20:49:19.618）：画面中央「已恢复」，背景为 A 桌面画面

**缺陷候选**：无。P2 与 P2b 均自动恢复、自动重连成功并出画面，未出现“卡死不重连”“提示缺失”“恢复后不出画面”；重试到第 4 次才成功是因为 90 s 阻断期间前三次 `ETIMEDOUT`，状态提示全程可见，属预期重试节奏，不作为产品缺陷。P1 端口清单不足属于卡面测试范围问题，已如实记录并修正于 P2。

**任务 B 证据文件**

- 断前/断中/恢复截图：`screens/B_01_before_session.png`、`B_02_before_p2.png`、`B_03_after_recover_p2.png`、`B_04_cut_prompt_attempt1.jpg`、`B_05_cut_prompt_attempt4.jpg`、`B_06_recovered_prompt.jpg`
- 轮询与亮度：`logs/p2_poll.jsonl`（116 行，含状态提示逐次变化）、`logs/p2_luma.csv`（784 行，250 ms 采样）、`logs/_lumaafter.csv`
- P2 自动截图目录：`logs/p2_shots/`；P2b 逐帧：`logs/p2b_frames/f000..f155.jpg` + `frames.csv`
- A 机事件日志与基线：`logs/taskB_A_events.log`、`logs/taskB_A_baseline.json`
- P1 证据（未断流记录）：`logs/p1_poll.jsonl`、`logs/p1b_poll.jsonl`、`logs/p1_shots/`、`logs/p1b_shots/`

### B.3 A 机收尾（证据与实测）

- `SML-CARD9-AUTO-DELETE` 与 `SML-CARD9-AUTO-DELETE-BACKUP` 两个计划任务已注销，`tasksLeft=0`。
- 防火墙中 `SML-CARD9-*` 规则 0 条；Domain/Private/Public 三档均回原始 False。
- `ping FROSTIX` 2/2 成功、0% loss；监听端口恢复：11010 TCP/UDP、11011 UDP、15999、47984/47989/47990/48010。
- EasyTier 进程 pid 4520 仍存活，11010/11011/15999 正常；阻断期间其临时 UDP 端口 53789 在恢复后自行重绑为 59145（EasyTier 自身行为，连通性正常，规则删除后无残留影响）。
- FROSTIX 侧最终收尾已重建到 A 的会话（见第四节），截图 `screens/D_01_final_session_rebuilt.png`。

---

## 三、任务 C：DSR 处置（确实开过并已关闭）

1. **开启**：NVIDIA App → 图形 → 全局设置 → DSR - 因数 → 展开「旧版缩放」勾选 2.25x → 应用；设置行显示「因数 2.25x；平滑度 33%」。`disp.ps1 enum` 出现 `3840x2160 : 59,60,75,120,144,165,180`（`logs/dsr_on_modes.txt`，当时 `CURRENT 2560x1440@180`，`TOTAL 316`）。桌面截图 `logs/dsr_on_nvapp_desktop.png`。
2. **175% 档测量**：把主屏切到 3840×2160。切换后 Windows 自动把主屏缩放设为 150%（首次测到 dpr 2.625、inner 1200×795、物理 3150×2087，口径不对，已废弃）；随后在 Windows 设置里选中主显示器（设置中编号“显示器 2”）确认 3840×2160，并把主屏缩放改为 100%（设置页提示“某些应用在关闭并重新打开后才会响应缩放更改”，`GetDpiForSystem=96`），重启安装版客户端后重测，得到第 1 节表中的权威读数（inner 1200×800、dpr 1.75、物理 2100×1400，无黑边）。
3. **关闭**：NVIDIA App → 全局设置重新打开 DSR 对话框（滚到已勾选的旧版 2.25x）取消勾选 → 应用；设置行显示「DSR - 因数 **关**」。证据截图：`screens/C_01_nvapp_dsr_off.png`（整屏）与裁剪放大图 `screens/C_01_nvapp_dsr_off_crop.png`（清晰显示「DSR - 因数 关」）。
4. **桌面还原**：关闭 DSR 后桌面自动落到 2560×1440@59，再用 `disp.ps1 set '\\.\DISPLAY1' 2560 1440 180` 切回 **2560×1440@180**。最终 `disp.ps1 enum`：`CURRENT \\.\DISPLAY1: 2560x1440@180`，`TOTAL 379`，不再包含 `3840x2160`；见 `logs/dsr_off_modes.txt`、`logs/display_final_enum.txt`。
5. **Windows 设置证据截图**：`screens/C_02_desktop_2560x1440_180.png`（整屏）与裁剪图 `screens/C_02_desktop_2560x1440_180_crop.png`，显示「系统 > 屏幕 > 高级显示器设置」选中「显示器 2: H27T22S」，桌面模式 **2560 × 1440，180 Hz**，刷新率 180 Hz。
6. **副屏还原**：测试过程中副屏 `\\.\DISPLAY2` 缩放一度被误点到 100%，已恢复 150%；最终 `Screen.AllScreens` 为 DISPLAY1 2560×1440（工作区 2560×1392）、DISPLAY2 逻辑 1707×1067（工作区 1707×1019），见 `logs/final_win.json`。
7. 结论：**DSR 开过并已关闭**（本任务不属于“DSR 未开”的情形）；当前主屏 2560×1440@180、主屏 Windows 缩放 100%、DSR 关。

---

## 四、收尾总确认

- **未改代码 / 未重打包 / 未改版本号**：全程未编辑源码、未重新打包、未提升版本号；`git -C D:\dev\SunMoonLink status --short` 仅见 `docs/0.12-evidence/card*/` 未跟踪证据目录（含本卡 `card9/`）及未触碰的 `core/third_party/moonlight-common-c` 子模块既有 dirty 标记，无受版本控制的代码/版本文件改动；HEAD 仍 `c8b3fdd`。
- **安装包哈希未变**：`D:\dev\SunMoonLink\dist\SunMoonLink-Setup-0.12.0-beta.1.exe`，大小 **223,191,684 B**，SHA256 **E9AD2FB50B5EF7FDC2B1BC783AD31EAC6946505813E8AB5A5012300D3C684622**，与卡面一致。测试用的 `C:\Program Files\SunMoonLink` 安装版 0.12.0-beta.1 未重装、未替换。
- **FROSTIX 客户端收尾**：停掉 175% 实例后，把 `%APPDATA%\SunMoonLink\config.json` 的 `opts.scale` 从 175 还原为 **100**（JSON 合法，`opts.scale=100`），重启安装版 `SunMoonLink.exe` 并重新对 A 建立会话；收尾探针 `logs/final_probe.json` 显示 `remote=true`、`tab=1`、`session.ready=true`、`fps=60`、渲染层 1200×800 dpr1 物理 1200×800、rect `0,125 1200×675`；`logs/final_win.json` 显示客户区 1200×800、外框 1216×808；截图 `screens/D_01_final_session_rebuilt.png` 显示 A 机桌面正常出画。
- **最终桌面状态**：主屏 H27T22S 2560×1440@180（Windows 缩放 100%），副屏逻辑 1707×1067（150%），NVIDIA DSR 关；无遗留卡 9 采集进程（poll/luma/frames 均已结束）。
- **A 机最终状态**：规则 0 条、计划任务 0 个、防火墙 Domain/Private/Public 全 False、ping FROSTIX 2/2 通、服务与端口正常、EasyTier pid 4520 存活且与 FROSTIX 通信正常。

---

## 五、证据目录索引

- `README.md`（本文件）
- `screens/`：四档窗口截图 `tier100_session.png`、`tier125_session.png`、`tier150_session.png`、`tier175_session.png`；真断网 `B_01_before_session.png`、`B_02_before_p2.png`、`B_03_after_recover_p2.png`、`B_04_cut_prompt_attempt1.jpg`、`B_05_cut_prompt_attempt4.jpg`、`B_06_recovered_prompt.jpg`；DSR `C_01_nvapp_dsr_off.png`、`C_01_nvapp_dsr_off_crop.png`、`C_02_desktop_2560x1440_180.png`、`C_02_desktop_2560x1440_180_crop.png`；最终重建会话 `D_01_final_session_rebuilt.png`
- `logs/`：四档 `tier*_probe.json` / `tier*_win.json` / `tier100_core_lines.txt`；任务 B `p1_poll.jsonl`、`p1b_poll.jsonl`、`p2_poll.jsonl`、`p2_luma.csv`、`p2_shots/`、`p2b_frames/`、`taskB_before.jsonl`、`taskB_p2before.jsonl`、`taskB_A_events.log`、`taskB_A_baseline.json`、`_lumaafter.csv`；DSR `dsr_on_modes.txt`、`dsr_on_nvapp_desktop.png`、`dsr_off_modes.txt`、`display_final_enum.txt`；收尾 `final_probe.json`、`final_win.json`
- `scripts/`：本轮使用的探针/采集脚本（`win_metrics.ps1`、`probe_renderer.js`、`shot_client.ps1`、`snap_now.ps1`、`poll_cut.js`、`luma.ps1`、`frames.ps1`、`disp.ps1`、`hostget.js`、`f3lib.js`、`cdp_eval.js`、`expr_selA.js`、`expr_start_stream.js`、`expr_state.js`、`expr_sessdump.js`、`poll_status.js`、`analyze_os.ps1`）
