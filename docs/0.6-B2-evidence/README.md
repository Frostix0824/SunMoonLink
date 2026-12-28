# SunMoonLink 0.6-B2 手柄全量对齐官方 — 证据总账（三态）

基线：`D:\dev\SunMoonLink`，分支 `main`，基线提交 `0a426c144286791f98ec1fbeeba4cf006e5f6c19`（`v0.5.0-beta.1-8-g0a426c1`，B1 第 7 步）。
开工前已只读核对 `docs/0.6-A-evidence/01-官方输入清单.md` 第 1 项与 `04-智能档与手柄落地.md` 第 5 项以及官方 `gamepad.cpp` / `gamepad.h`；官方四开关口径、MAX_GAMEPADS=16、SDL 2.32.75（sdl2-compat → SDL3）、37 个手柄符号、虚拟手柄与 SDL 音频共存结论均按 A 卡取证执行。
本卡未改协议层（`Limelight.h` 与 `moonlight-common-c` 子模块零改动，5 个未提交音频文件全程未碰）、未改主机/Sunshine 配置/ViGEm 驱动、未碰视频/音频/B1 键鼠、未加官方没有的手柄开关。
本机 FROSTIX 无物理手柄：虚拟手柄（`SML_GP_TEST=1` 的 `gpvirt`）只用于采集、注入链路、多手柄、四开关与守卫取证，不能替代实体手柄验收；实体能力项一律记 **未验证**。

## 提交清单（前缀 0.6-B2:，单提交后已推 origin/main）

1. `597770e950fb281f669305fd1f3cb6c9b298c0d5` 第1步 手柄采集段（SDL_GameController 采集 + 官方映射库 + 虚拟测试通道）
2. `65a12810cd7bdd9165913b2728a132f1796e9b3e` 第2步 虚拟手柄注入链路（A 机 ViGEm 出现虚拟控制器并响应按键）
3. `d6d0e2d36b38a1d5ad90a82513a57e28037203c0` 第3步 多手柄与热插拔（最多 16，0/1 号分槽，拔出重插恢复）
4. `435a1d46aa0ac1a2da506837ed6a2bfdc5b4d0dc` 第4步 官方四个手柄开关（multiController / swapFaceButtons / backgroundGamepad / gamepadMouse）
5. `63b4b4d3b38e4b0b90822992551d8ef88aac25b6` 第5步 震动与感知能力（五个回传回调 + 能力位 + 未验证清单）
6. `435eceee39bf555047e2208e0e15e531996d64f1` 第6步 界面手柄项改真（实时已识别手柄列表 + 四个官方开关）
7. 第7步 配置与守卫（本 README 所在提交；含 `render:gptest` 测试专用 `gp_pause` 通道与三态零注入取证）

## 验收逐项（a~j，三态）

| 项 | 结论 | 证据 |
|---|---|---|
| a 采集：0 个手柄 + 虚拟手柄各一次，型号来自映射库 | **通过**（实体手柄采集未验证） | 无手柄：界面显示「无 / 未检测到手柄…」（`screens/b2_ui_gamepad_panel.png`）；虚拟手柄：core `GP add slot=0 idx=0 name="Xbox 360 Controller" ... mapping="ff0003f05e0400008e02000000007601,Xbox 360 Controller,..."`（`logs/step1_core_gp_init.log`、`logs/step7_config_guard_zero_inject.txt`），界面显示 `#1 Xbox 360 Controller (VID 0x045e / PID 0x028e)`（`screens/b2_ui_gamepad_one_pad.png`、`logs/step6_ui_verify.txt`）。型号与映射来自官方 `core/resources/SDL_GameControllerDB/gamecontrollerdb.txt`，不是写死字符串。 |
| b 注入链路：虚拟手柄 → 发报 → A 机 ViGEm → 主机虚拟控制器响应 | **通过（虚拟手柄，仅链路取证）** | A 机 joy.cpl 出现 Xbox 360 虚拟控制器（`screens/b2_host_vigem_controller.png`）；虚拟 A 按下主机 XInput 读到 `buttons=0x1000`（A 键），松开回 `0x0000`；证据 `logs/step2_core_virtual_injection.log`、`logs/b2_host_injection_evidence.txt`。文档明确标注虚拟手柄，不代表实物能力。 |
| c 多手柄：两个虚拟手柄分别落主机 1/2 号、互不串键 | **通过（虚拟手柄）** | 两虚拟手柄同时接入后分别落主机 `idx=0`/`idx=1`；槽 0 按 A 时主机 0 号 `buttons=0x1000`、1 号 `0x0000`，槽 1 按 A 时反向验证，互不串键。证据 `logs/step3_core_multi_hotplug.log`、`logs/b2_host_multi_hotplug.txt`。 |
| d 热插拔：串流中拔出重插恢复，不重连 | **通过（虚拟手柄）** | 拔出 1 号手柄后主机 `idx=1 rc=1167`、`idx=0` 保持在线；重插后 `idx=1` 恢复并响应按键；全程同一 smcore 进程未重连。证据 `logs/step3_core_multi_hotplug.log`、`logs/b2_host_multi_hotplug.txt`。 |
| e 官方四个手柄开关：各一条语义变化证据 | **通过（虚拟手柄/主机可观测）** | `swapFaceButtons` 开时按 A 主机收到 B（XInput `0x2000`）；`multiController=false` 时两虚拟手柄合并到主机 0 号（`0x3000`）；`backgroundGamepad` 实时写 SDL hint 0→1→0；`gamepadMouse` 长按 Start 后推摇杆产生 `GP mouse move dx=62.01`，关闭后不再激活。证据 `logs/step4_core_switches.log`、`logs/b2_host_switches.txt`。 |
| f 震动、扳机震动 | **未验证** | 回调已实现并注册（`logs/step5_caps_callbacks.log`：`rumble/rumbleTriggers/setMotionEventState/setControllerLED/setAdaptiveTriggers`），但无实体手柄，缺带马达与扳机马达的手柄 + 主机侧触发才能验；详见 `05-感知能力与未验证清单.md`。虚拟 Xbox 360 能力位 `caps=0x41`（模拟扳机 + 电池位），无马达。 |
| g 陀螺仪、触摸板、电池 | **未验证** | 能力位探测与事件上报代码已实现（`sml_gamepad.cpp`），无实体手柄缺 PS4/PS5/Switch 等带 IMU/触摸板/电池的手柄才能验；**A 机触控板另因 Windows 版本限制**（Sunshine 日志 `Touchpad input requires Windows 11 CreateSyntheticPointerDevice2 support`）单独记未验证。详见 `05-感知能力与未验证清单.md`。 |
| h 不串味：手柄不进键鼠通道、键鼠不受手柄影响 | **通过（虚拟手柄）** | 虚拟手柄按键/轴测试期间 core 日志只有 `GP tx ...`（`LiSendController*`），无键鼠注入记录；`gamepadMouse` 关闭时摇杆不再产生任何鼠标事件（第4步日志）；手柄线程与 `sml_input.cpp` 独立，未改动 B1 键鼠路径。证据 `logs/step7_config_guard_zero_inject.txt`、`logs/step4_core_switches.log`。 |
| i 仅观看 / 暂停 / 断流：主机零手柄输入 | **通过**（暂停用测试钩子强制 `g_paused`，真实暂停共用同一标志） | 仅观看：`ipc watch -> 仅观看（一个输入包都不发）`，按虚拟 A 前后 `GP tx` 计数无增长、主机 `idx=0 buttons=0x0000`；暂停：`ipc TEST gp_pause -> 1` 后按虚拟 A 无 `GP tx`、主机 `0x0000`，`gp_pause 0` 后恢复 `GP tx buttons=0x1000`；断流：unmount 后 core `ipc quit -> 收尾` + `GP thread stop`，主机两路 XInput 均 `rc=1167`。证据 `logs/step7_config_guard_zero_inject.txt`。 |
| j 界面：手柄节不再有假开关，剩几个写几个 | **通过，剩 0 个** | 手柄类型/震动反馈/摇杆死区三个假控件与「未接入」占位已移除；「已识别手柄」为 core 实时列表；四个官方开关与配置落盘一致（`logs/step6_ui_verify.txt`、`screens/b2_ui_gamepad_one_pad.png`）。历史键 `pad/deadzone/rumble`（含 `mouseSpeed`）经界面保存后原样保留（`logs/step7_config_guard_zero_inject.txt`）。 |

## 配置与守卫（第7步）

- 历史键守卫：注入 `opts.pad="legacy-pad-sentinel"`、`opts.deadzone=42`、`opts.mouseSpeed=77`、`tg.rumble=false`，经设置→手柄面板保存后，`config.get()` 与磁盘 JSON 均原样保留；新行为只写 `tg.multiController/swapFaceButtons/backgroundGamepad/gamepadMouse`。测试后已用原始备份还原用户 `config.json`。
- 测试专用钩子：`render:gptest` 的 `gp_pause` 命令仅在 `SML_GP_TEST=1` 时生效（正常环境拒绝），只用于复跑暂停态零注入；正常暂停与它共用 core `g_paused` 检查。
- 未验证项与缺失条件：实体震动/扳机震动/陀螺仪/触摸板/电池/LED/自适应扳机均需对应实体手柄（建议至少一支带双马达与扳机马达的 Xbox 布局手柄 + 一支带 IMU/触摸板/自适应扳机的 DualSense）；A 机触控板注入需 Windows 11 主机。手感（震动强度、扳机行程）由用户试玩决定，本卡不宣称达标。

## 证据目录清单

```
docs/0.6-B2-evidence/
├── README.md
├── 05-感知能力与未验证清单.md
├── logs/
│   ├── step1_core_gp_init.log
│   ├── step2_core_virtual_injection.log
│   ├── b2_host_injection_evidence.txt
│   ├── step3_core_multi_hotplug.log
│   ├── b2_host_multi_hotplug.txt
│   ├── step4_core_switches.log
│   ├── b2_host_switches.txt
│   ├── step5_caps_callbacks.log
│   ├── step6_ui_verify.txt
│   └── step7_config_guard_zero_inject.txt
└── screens/
    ├── b2_host_vigem_controller.png
    ├── b2_ui_gamepad_panel.png
    └── b2_ui_gamepad_one_pad.png
```

## 交回结论

- B2 七步已完成并推送；C 卡可以开。
- 手柄还剩实体项未验证：震动/扳机震动、陀螺仪与加速度、触摸板（含 A 机 Windows 版本限制）、电池、RGB LED、DualSense 自适应扳机及手感；需要对应实体手柄（含马达/IMU/触摸板/电池/DualSense）和 Windows 11 主机才能验。