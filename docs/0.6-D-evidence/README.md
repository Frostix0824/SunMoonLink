# SunMoonLink 0.6-D 实体手柄补验 — 证据总账

日期：2026-12-28；仓库 `D:\dev\SunMoonLink`，分支 `main`，基线 `5d4082425bbf3feb01f312846a4331fac214dfd6`（tag `v0.6.0-beta.1` 指向它）。
固定机对：控制端 FROSTIX（RTX 4060，192.0.2.2，本机）；被控端 A 机 PC-20260803HECV（RX 5700，192.0.2.22 / 198.51.100.178），既有串流配置。

本卡**只测不改**：不改产品代码、不改版本号、不重出包、不动 tag；不改 A 机与 Sunshine 配置；不安装/卸载/更换 ViGEm / GeniTech 驱动（只做停用与还原）；不碰键鼠（B1 已定稿）、不碰视频音频；B2 虚拟手柄链路取证原样保留；子模块 `core/third_party/moonlight-common-c` 的 5 个未提交音频文件未触碰。
提交：`0.6-D:` 前缀单提交（只含 `docs/0.6-D-evidence/` 与 `docs/0.6-输入与外设.md`），提交后立即推 `origin/main`；完整 commit SHA 见交付回执（哈希无法自写入被提交文件本身）。

**本卡不宣称**：扳机震动 / 陀螺仪 / 加速度 / 触摸板 / 电池可用（本机这支手柄硬件根本不支持，按硬件不支持记，不是没测，也不记通过）；不宣称手感达标（震动强度是否合适由用户本人确认）。

## 一、前置事实核对（只读，全部符合）

| 项 | 核对结果 | 证据 |
|---|---|---|
| 1 实体手柄 | FROSTIX 识别为「支持 Windows 的 XBOX 360 手柄」`USB\VID_413D&PID_2104&MI_00\7&511762&0&0000`，XnaComposite，Status=OK，XInput 槽 0 | `logs/device_list_before_isolation.txt` |
| 2 虚拟手柄设备 | `GeniTech Virtual Gamepad Device`（`ROOT\GENITECH_VIRTUAL_GAMEPAD_DEVICE\0000`）与 `Nefarius Virtual Gamepad Emulation Bus`（`ROOT\SYSTEM\0001`）均在线；已停用 GeniTech，测试后已还原 | `logs/device_list_before_isolation.txt`、`logs/device_list_after_isolation.txt`、`logs/device_list_after_restore.txt`、`logs/isolation_attempts.txt` |
| 3 本机手柄硬件上限 | 双马达（左重/右强）；SDL 探测 `rumbleTriggers=0 accel=0 gyro=0 touchpads=0 power=-1`；core `caps=0x43`（`0x01 ANALOG_TRIGGERS + 0x02 RUMBLE + 0x40 BATTERY_STATE 恒置位`，无 `0x04 TRIGGER_RUMBLE`、无 `0x08 TOUCHPAD`、无 `0x10/0x20 ACCEL/GYRO`） | `logs/step0_sdl_devices_list.txt`、`logs/step1_core_physical_pad_recognized.log` |
| 4 被控端 | A 机 PC-20260803HECV（RX 5700），既有串流配置，未改主机与 Sunshine 配置 | `logs/step2_host_info_after_tests.txt` |
| 5 B2 虚拟手柄证据 | `docs/0.6-B2-evidence/` 原样未动 | 本提交未改该目录 |

## 二、测试过程与结论（对应验收 a–g）

### a 隔离虚拟手柄（通过）

- 隔离前（13:46:10）：PnP 里有实体手柄（XnaComposite `VID_413D&PID_2104` + HID game controller）、`GeniTech Virtual Gamepad Device`（Status=OK）、`Nefarius Virtual Gamepad Emulation Bus`（Status=OK，总线驱动 ViGEmBus Running）；XInput 仅 `idx=0 rc=0`，`idx=1..3 rc=1167`。
- 停用 GeniTech（成功）：`Disable-PnpDevice -InstanceId 'ROOT\GENITECH_VIRTUAL_GAMEPAD_DEVICE\0000' -Confirm:$false` → Status=Error / Problem=`CM_PROB_DISABLED`（ErrCode 22）/ Children=0；`pnputil /disable-device` 幂等确认 “Device disabled successfully.”。
- ViGEmBus 总线（`ROOT\SYSTEM\0001`）：`Disable-PnpDevice` 常规故障、`pnputil` 报 pending reboot / not supported、`sc stop ViGEmBus` 报 1052；**未改动**，Children=0、无任何子设备，它只是总线本身不是手柄，不会向 SDL/系统暴露手柄。真正会枚举成虚拟手柄的 GeniTech 已停用。
- 隔离后（13:47:25）：GeniTech Status=Error / `CM_PROB_DISABLED`；ViGEmBus Status=OK Children=0 未变；实体手柄仍 OK；XInput 仅 `idx=0 rc=0`。
- SDL 复核（13:50:33，见 `step0_sdl_devices_list.txt`）：`NumJoysticks=3`，但 3 条全部是同一支实体手柄的不同接口——`#0 XInput Controller #1`（VID 0x413d / PID 0x2104，isGameController=1）与 `#1/#2 Controller (XBOX 360 For Windows)`（同 VID/PID，isGameController=0 的 HID 接口）；**列表里没有任何虚拟手柄**（无 0x045e / 0x028e 设备）。隔离后系统里只剩这一支实体手柄。
- 测试后还原（14:41:37，见 `device_list_after_restore.txt`）：`Enable-PnpDevice -InstanceId 'ROOT\GENITECH_VIRTUAL_GAMEPAD_DEVICE\0000' -Confirm:$false` → GeniTech 回到 Status=OK / `CM_PROB_NONE` / Children=0；ViGEmBus 未动（OK / Children=0）；XInput 仍仅 `idx=0 rc=0`（实体手柄）。

### b 实体手柄识别与采集（通过）

- SDL 只读探针（与 core 同一套 SDL2/SDL3，sdl2-compat 2.32.75）：设备 `#0 joystick="XInput Controller #1" vid=0x413d pid=0x2104 isGameController=1 type=2 rumble=1 rumbleTriggers=0 accel=0 gyro=0 touchpads=0 power=-1`；`#1/#2` 同 VID/PID 的 HID 接口，非 GameController。
- core 日志（dev Electron，`SML_RENDER_AUTOMOUNT=1 SML_STREAM_HOST=198.51.100.178 SML_DEV=1`，未设 `SML_GP_TEST`，不走虚拟手柄通道）：`GP init ... joysticks=3 ... virtualModel=""`；`GP add slot=0 idx=0 name="XInput Controller" vid=0x413d pid=0x2104 type=1 buttons=0xf7ff caps=0x43 power=-1`；`PADS {"count":1,"items":[{"slot":0,"name":"XInput Controller","type":1,"caps":67,"vid":16701,"pid":8452}]}`。VID 16701=0x413d，PID 8452=0x2104。
- 界面（串流视图 → 外设 → 手柄）：已识别手柄仅 `#1 XInput Controller (VID 0x413d / PID 0x2104)`，无虚拟手柄条目；截图 `screens/d_ui_gamepad_stream_menu_crop.png`（裁剪）与 `screens/d_ui_gamepad_stream_menu.jpg`（2560×1440 原图压缩存档），文字版 `logs/step1_ui_gamepad_menu.txt`。
- 过程记录（不影响结论，如实留档）：14:09:15 左右这支手柄从 `USB\VID_413D&PID_2104` 重新枚举成 `USB\VID_413D&PID_2106`（仅 HIDClass 厂商自定义 HID，XInput 四槽全 1167，SDL NumJoysticks=0），core `GP remove slot=0` → `PADS count=0`；用户重新插拔/切回 XInput 后恢复 2104，最终稳定在 `GP add slot=0` / `PADS count=1`。A 机 sunshine.log 记录 controller arrival 14:27:51、14:29:08、14:29:21（最后一条稳定）。摘录见 `logs/step1b_core_pad_mode_drop_recovery_excerpt.log`。

### c 实体手柄真实输入到 A 机主机侧（通过，落 0 号控制器）

- A 机主机侧：`a_host_xinput_viewer.ps1` 只读监视 XInput 槽 0（Sunshine 用 ViGEm 虚拟 Xbox 360 控制器接住客户端的 0 号手柄），抓取窗口 14:30:15.422–14:35:15.440；实体按键由用户本人逐项按下，主机侧记录到 `1578` 条状态变化（pkt `1879 → 9401`），自动抓 24 张分段截图。
- 主机侧 XInput 槽 0 观测（详见 `logs/step2_host_xinput_summary.txt`，源日志 `logs/step2_host_xinput_input_run.log`）：
  - 按键全部出现：A（0x1000，首次 14:30:21.316）、B（0x2000，14:30:20.863）、X（0x4000，14:30:20.656）、Y（0x8000，14:30:20.689）、LB（0x0100，14:30:20.221）、RB（0x0200，14:30:20.096）、START（0x0010，14:31:45.533）、BACK（0x0020，14:31:46.293）、LS（0x0040，14:31:58.782）、RS（0x0080，14:30:24.124）。
  - D-pad 四向全部出现：UP（0x0001，14:32:11.855）、DOWN（0x0002，14:32:12.509）、LEFT（0x0004，14:32:13.477）、RIGHT（0x0008，14:32:14.291）。
  - 扳机：LT `0..255`、RT `0..255`；左右摇杆：LX `-32768..32767`、LY `-32767..32767`、RX `-32768..32767`、RY `-32767..32767`。
  - 截图 24 张（`screens/host_input_*.png`）：`btn_A/B/X/Y/LB/RB/START/BACK/LS/RS` 10 张、`dpad_UP/DOWN/LEFT/RIGHT` 4 张、`lstick_UP/DOWN/LEFT/RIGHT` 4 张、`rstick_UP/DOWN/LEFT/RIGHT` 4 张、`trigger_LT/RT` 2 张。
- 同期客户端 core 日志（同一抓取窗口，摘录 `logs/step2_client_gp_tx_excerpt.log`，共 736 条 `GP tx slot=0 idx=0 mask=0x1`）：按键位全部命中（A、B、X、Y、LB、RB、START、BACK、LS、RS、D-pad UP/DOWN/LEFT/RIGHT），lt/rt `0..255`，ls/rs 达 ±32768/32767；两端在相同时间窗口内对得上。
- A 机主机快照（14:39:51，`logs/step2_host_info_after_tests.txt`）：ViGEm 虚拟 Xbox 360 手柄 `USB\VID_045E&PID_028E\01` Status=OK，XInput `idx=0 rc=0 pkt=10489`，`idx=1..3 rc=1167`；`sunshine.log` 最后一条 arrival 14:29:21 `controllerNumber=0 type=1 capabilities=67 supportedButtons=0xf7ff slot=free -> allocate`、`Gamepad 0 will be Xbox 360 controller (auto-selected by client-reported type)`。即实体手柄真实输入落在主机 **0 号控制器**。

### d 双马达震动（通过；震感是否合适留用户本人确认）

- 第一轮触发（`a_host_rumble.ps1`，14:36:10 起，前置 25s 让用户握稳手柄）：对 A 机 XInput 槽 0 的 ViGEm 虚拟 Xbox 360 依次 `XInputSetState`，每阶段 `rc=0`、持续约 3s、阶段间停 1s：
  - L-ONLY（low=65535, high=0）14:36:35.632–14:36:38.629（3002ms）
  - R-ONLY（low=0, high=65535）14:36:39.635–14:36:42.752（3117ms）
  - BOTH（low=65535, high=65535）14:36:43.756–14:36:46.000（2244ms）
  - 日志 `logs/step2_rumble_host_run1.log`。
- 第二轮可视化取证（`a_host_rumble_visual.ps1`，14:38:25 起）：阶段窗显示当前 low/high 值并每阶段自动截图，`logs/step2_rumble_host_visual.log`；截图 `screens/rumble_0_leadin.png`、`rumble_1_L_only.png`（窗显 low=65535 high=0）、`rumble_2_R_only.png`（窗显 low=0 high=65535）、`rumble_3_both.png`、`rumble_4_stop_done.png`。
- 客户端 core 回传记录（`logs/step2_rumble_client_core_excerpt.log`，两轮共 12 行 `GP rumble controller=0`）：第一轮 L18141 `low=65280 high=0` → L18158 `0/0` → L18167 `low=0 high=65280` → L18187 `0/0` → L18194 `low=65280 high=65280` → L18211 `0/0`；第二轮 L18888–L18958 同序。主机 65535 经协议 16 位量化为 65280（0xFF00），0 仍为 0。
- 结论：**左重（low/低频）与右强（high/高频）分别单独可观测，两个马达不是一起动**，双开时两者同时为 65280。**「震感是否合适」由用户本人握柄确认，本证据只证明左右马达分别响应，不宣称手感达标**。

### e 文档改判（完成）

`docs/0.6-输入与外设.md`：
- 头部声明改为不宣称手柄实体能力「全部」可用，明确不宣称扳机震动/陀螺仪/触摸板/电池可用、不宣称手感达标。
- 「0.6 三态总账」：B2-a 改判通过并写明实体手柄证据；B2-f 拆为 B2-f1 双马达震动（通过）与 B2-f2 扳机震动（本机手柄硬件不支持，不适用，不计入三态）；B2-g 同步拆为 B2-g1 本机手柄的陀螺仪/触摸板/电池（本机手柄硬件不支持，不适用）与 B2-g2 带对应硬件的实体手柄能力验收（未验证，还缺设备）；总账统计同步改为 36 条（A 6 + B1 18 + B2 12）：通过 30、未通过 0、未验证 4，另 2 条硬件不支持不适用。
- 新增「0.6-D 实体手柄补验记录」小节（只测不改边界、测试对象、三条结论三态、硬件不支持四项、证据目录、提交说明）。
- 「已知限制」第 1 条拆成「已验通过 / 本机手柄硬件不支持（不是没测，也不记未验证）/ 还缺设备（尚未验证）」三块；第 2 条 A 机触控板 Windows 版本限制保留。

### f 版本与包（通过，待提交后复核）

- `package.json`：`version = 0.6.0-beta.1`、`build.buildVersion = 0.6.0.1`，未改。
- `dist/SunMoonLink-Setup-0.6.0-beta.1.exe` 未重出（文件大小与 SHA256 与 0.6-C 收口记录一致）；旧包 0.5.0-beta.1 仍在。
- tag `v0.6.0-beta.1` 仍指向基线提交 `5d4082425bbf3feb01f312846a4331fac214dfd6`，未移动、未新建 tag。

### g 仓库（通过，待提交后复核）

- 提交只含 `docs/0.6-D-evidence/` 与 `docs/0.6-输入与外设.md`；无产品代码改动。
- 子模块 `core/third_party/moonlight-common-c` 的 5 个未提交音频文件（`AudioStream.c`、`Connection.c`、`RtpAudioQueue.c`、`RtpAudioQueue.h`、`RtspConnection.c`）与原状一致、未触碰、未提交；父仓在提交后干净（仅子模块脏为既有基线状态）。

## 三、本机手柄硬件不支持四项（不记未验证，也不记通过）

| 能力 | 本机实测 | 原因 |
|---|---|---|
| 扳机震动 | SDL `rumbleTriggers=0`；core `caps=0x43` 无 `LI_CCAP_TRIGGER_RUMBLE(0x04)` 位 | 手柄没有扳机马达 |
| 陀螺仪 / 加速度 | SDL `accel=0 gyro=0`；core caps 无 `0x10/0x20` | 手柄没有 IMU |
| 触摸板 | SDL `touchpads=0`；core caps 无 `0x08 TOUCHPAD` | 手柄没有触摸板 |
| 电池 | SDL `power=-1`；core caps 的 `0x40` 是 SDL≥2.24 代码恒置位而非真实电池 | 有线连接不报电池 |

要验收这些能力仍缺对应实体手柄（带扳机马达的手柄；带 IMU/触摸板/电池的 DualSense / PS4 / Switch 类手柄；带 RGB LED 手柄；DualSense 自适应扳机需 DualSense 实物；A 机触控板注入另受 Windows 版本限制，Sunshine 日志要求 Windows 11 `CreateSyntheticPointerDevice2`）。

## 四、复跑方法（只读、不装不改）

1. 设备快照：`pwsh -NoProfile -File scripts\frostix_devices.ps1 -Tag before|after|restored`（输出 PnP 相关设备 + ViGEm/GeniTech 驱动 + XInput 0–3 槽）。
2. 隔离（仅在需要复跑时做，结束后必须还原）：
   - 停用 GeniTech：`Disable-PnpDevice -InstanceId 'ROOT\GENITECH_VIRTUAL_GAMEPAD_DEVICE\0000' -Confirm:$false`
   - 还原 GeniTech：`Enable-PnpDevice -InstanceId 'ROOT\GENITECH_VIRTUAL_GAMEPAD_DEVICE\0000' -Confirm:$false`
   - ViGEmBus 总线不要动（系统也拒绝停用；它本身不是手柄）。
3. SDL 枚举：编译 `scripts\sdl_list_probe.c`（与 core 同一套 SDL2/SDL3，`C:\dev\moonlight-qt-deps\lib\x64` 下带 SDL2.dll/SDL3.dll 运行）得到 `NumJoysticks` 与每个索引的名称/GUID/VID/PID/能力位；结果样例见 `logs/step0_sdl_devices_list.txt`。
4. 串流到 A 机后看客户端 core 日志中 `GP add`/`PADS` 行确认实体手柄落槽 0（样例 `logs/step1_core_physical_pad_recognized.log`）。
5. A 机主机侧输入取证：把 `scripts\a_host_xinput_viewer.ps1` 拷到 A 机运行 `pwsh -NoProfile -File .\a_host_xinput_viewer.ps1 -OutDir <目录> -Seconds 300`（本次抓取窗口 14:30:15–14:35:15，共 300 秒），由实体手柄逐项按键、推左右摇杆与扳机、按 D-pad；产出 `host_xinput_log.txt` + `screens\`。
6. A 机双马达震动取证：`pwsh -NoProfile -File .\a_host_rumble.ps1`（输入日志）或 `pwsh -NoProfile -File .\a_host_rumble_visual.ps1 -OutDir <目录>`（带窗显与分段截图）；随后查客户端 core 的 `GP rumble controller=0 low=.. high=..` 行。
7. A 机快照：`pwsh -NoProfile -File .\a_host_info.ps1 -OutFile <txt>`。

本次实测为人工配合：所有按键、摇杆、扳机、D-pad 与震动握持由用户本人在 FROSTIX 前完成；脚本只读监听（viewer/info）或只在 A 机对 ViGEm 虚拟手柄注入主机侧震动（rumble，用于让 Sunshine 回传震动请求给客户端）。

## 五、证据目录清单

```
docs/0.6-D-evidence/
├── README.md                                   （本文件）
├── logs/
│   ├── device_list_before_isolation.txt        （隔离前 PnP + 驱动 + XInput 快照）
│   ├── device_list_after_isolation.txt         （隔离后快照：仅 GeniTech 停用）
│   ├── device_list_after_restore.txt           （测试后还原快照：GeniTech 回到 OK）
│   ├── isolation_attempts.txt                  （停用/还原命令、ViGEmBus 拒绝原因、结论）
│   ├── step0_sdl_devices_list.txt              （隔离后 SDL 枚举：3 条全是实体手柄接口，无虚拟手柄）
│   ├── step1_core_physical_pad_recognized.log  （core 识别实体手柄 GP add slot=0 / PADS count=1 摘录）
│   ├── step1_ui_gamepad_menu.txt               （界面手柄菜单文字 + 截图说明）
│   ├── step1b_core_pad_mode_drop_recovery_excerpt.log （中途掉出 XInput 模式并恢复的过程摘录）
│   ├── step2_host_xinput_input_run.log         （A 机主机 XInput 槽 0 监视原始日志，1578 条状态变化）
│   ├── step2_host_xinput_summary.txt           （由上一行统计生成的按键/轴/首现时间/截图对照汇总）
│   ├── step2_client_gp_tx_excerpt.log          （同一窗口客户端 core 736 条 GP tx 摘录）
│   ├── step2_host_info_after_tests.txt         （A 机测试后快照：ViGEm 虚拟 Xbox 360 在槽 0、sunshine.log）
│   ├── step2_rumble_host_run1.log              （第一轮 A 机 XInputSetState 震动阶段日志）
│   ├── step2_rumble_host_visual.log            （第二轮可视化震动阶段日志）
│   └── step2_rumble_client_core_excerpt.log    （客户端 core 12 行 GP rumble 回传摘录）
├── screens/
│   ├── d_ui_gamepad_stream_menu_crop.png       （界面「外设→手柄」菜单裁剪：仅 #1 XInput Controller 0x413d/0x2104）
│   ├── d_ui_gamepad_stream_menu.jpg            （同一张 2560×1440 抓屏，JPEG 压缩存档）
│   ├── host_input_btn_{A,B,X,Y,LB,RB,START,BACK,LS,RS}.png
│   ├── host_input_dpad_{UP,DOWN,LEFT,RIGHT}.png
│   ├── host_input_lstick_{UP,DOWN,LEFT,RIGHT}.png
│   ├── host_input_rstick_{UP,DOWN,LEFT,RIGHT}.png
│   ├── host_input_trigger_{LT,RT}.png
│   ├── rumble_0_leadin.png
│   ├── rumble_1_L_only.png                     （窗显 low=65535 high=0）
│   ├── rumble_2_R_only.png                     （窗显 low=0 high=65535）
│   ├── rumble_3_both.png                       （窗显 low=65535 high=65535）
│   └── rumble_4_stop_done.png
└── scripts/
    ├── frostix_devices.ps1                     （FROSTIX 设备/XInput 只读快照）
    ├── sdl_list_probe.c                        （SDL 只读枚举探针）
    ├── a_host_xinput_viewer.ps1                （A 机 XInput 槽 0 只读监视窗 + 变化日志 + 自动截图）
    ├── a_host_info.ps1                         （A 机只读快照）
    ├── a_host_rumble.ps1                       （A 机对槽 0 分阶段 XInputSetState 震动触发）
    └── a_host_rumble_visual.ps1                （同上，带窗显与每阶段截图）
```

## 六、验收自检（三态：通过 / 未通过 / 未验证，无“部分通过”）

| 验收项 | 结论 | 依据 |
|---|---|---|
| a 隔离：隔离前后设备列表齐全，隔离后只剩实体手柄一支 | 通过 | `logs/device_list_before_isolation.txt`、`logs/device_list_after_isolation.txt`、`logs/isolation_attempts.txt`、`logs/step0_sdl_devices_list.txt`；ViGEmBus 是无子设备的空总线且系统拒绝停用，未改动；GeniTech 已停用、测后还原（`logs/device_list_after_restore.txt`） |
| b 实体识别：SDL 设备名与 VID/PID 指向实体手柄，虚拟手柄不在列 | 通过 | `logs/step0_sdl_devices_list.txt`（`XInput Controller #1`，0x413d/0x2104，无虚拟手柄）、`logs/step1_core_physical_pad_recognized.log`、`logs/step1_ui_gamepad_menu.txt`、`screens/d_ui_gamepad_stream_menu_crop.png` |
| c 真实输入：按键、摇杆、扳机、D-pad 在 A 机主机侧均有响应，落 0 号控制器 | 通过 | `logs/step2_host_xinput_input_run.log`、`logs/step2_host_xinput_summary.txt`、`logs/step2_client_gp_tx_excerpt.log`、`logs/step2_host_info_after_tests.txt`、`screens/host_input_*.png`（24 张） |
| d 双马达：左重、右强分别可观测，两个马达不是一起动 | 通过（震感是否合适留用户本人确认） | `logs/step2_rumble_host_run1.log`、`logs/step2_rumble_host_visual.log`、`logs/step2_rumble_client_core_excerpt.log`、`screens/rumble_*.png`（5 张） |
| e 文档：B2 a 项与 f 项改判正确，已知限制拆写后不再把「硬件不支持」写成「没测」 | 通过 | `docs/0.6-输入与外设.md`（B2 表 a/f1/f2/g1/g2、0.6-D 补验记录、已知限制第 1 条、总账统计 36 条） |
| f 版本与包：`package.json` 仍 0.6.0-beta.1 / 0.6.0.1，dist 的 exe 未重出，tag 未移动 | 通过 | 提交后核对：`package.json` 两字段未变、`dist/SunMoonLink-Setup-0.6.0-beta.1.exe` SHA256 与 0.6-C 一致、`v0.6.0-beta.1` 仍指基线 `5d408242...` |
| g 仓库：工作区干净，子模块 5 个未提交音频文件未触碰 | 通过 | 单提交只含 `docs/0.6-D-evidence/` 与 `docs/0.6-输入与外设.md`；父仓无其他改动；子模块 5 文件 diff 与基线一致 |

## 七、交回：三条结论逐条三态

1. **实体手柄识别与采集（B2-a 补验）：通过** —— 停用虚拟手柄后 SDL 只列实体手柄，core 落槽 0 `PADS count=1`，界面显示 `#1 XInput Controller (VID 0x413d / PID 0x2104)`。
2. **实体手柄真实输入到 A 机主机侧：通过** —— 按键、左右摇杆、扳机、D-pad 全部在 A 机 XInput 槽 0（ViGEm 虚拟 Xbox 360 控制器，0 号）有响应，24 张主机侧截图 + 双端日志对应。
3. **双马达震动：通过（震感是否合适留用户本人确认）** —— 左重 low=65535/high=0、右强 low=0/high=65535、双开 65535/65535 两轮注入，客户端 12 行 `GP rumble controller=0` 按序回传 `65280/0 → 0/0 → 0/65280 → 0/0 → 65280/65280 → 0/0`，左右分别响应、不是一起动。

**本机手柄硬件不支持（不适用，不是没测也不是通过）**：扳机震动、陀螺仪/加速度、触摸板、电池。
**还缺设备（未验证）**：带扳机马达的手柄、带 IMU/触摸板/电池的实体手柄（DualSense/PS4/Switch 类）、带 RGB LED 手柄、DualSense 自适应扳机；A 机触控板注入还受 Windows 版本限制。
**一句话**：实体手柄这块对外能说到「识别、按键/摇杆/扳机/D-pad 真实输入、双马达震动左右分别响应」已经用实物验过；但扳机震动、陀螺仪、触摸板、电池是这支手柄硬件没有（不是没测），手感也要用户本人确认；0.6 的 Release 现在还不能发（B2-f2/g2 等还缺设备/未验证项，且本卡不重出包、不动 tag），差带扳机马达与带 IMU/触摸板/电池的实体手柄（以及 Windows 11 主机验 A 机触控板、用户本人确认手感）才完整。