# 0.6.4-出包：升版 0.6.4-beta.1、出安装包与三台安装验收证据

- 日期：2026-12-29（UTC+8）
- 仓库/分支：`D:\dev\SunMoonLink` / `main`；基线 `d4dbf9d5a22e9aac74855f68c0d27f0831ab6a1f`；子模块 `core/third_party/moonlight-common-c` gitlink `f007641bd148a0d2f3b611178f4f606facb9156b`（未动，子模块内 7 个 vendor dirty 文件未提交、未入库）
- 本卡包含三张修复卡：0.6.4-A（非前台键盘转发、释放热键两态提示、键盘补松）、0.6.4-D（失焦键盘双发、点击画面取回前台）、0.6.4-B（画面内本机光标去抖、默认档改智能、鼠标三档按钮顺序对调）
- 本卡只出包与安装验收：不建 tag、不建 Release、不改 0.6.3 的 tag/Release/安装包、不改主机程序、不动 0.6.4-A/B/D 证据原文
- 0.6.3 已知限制仍适用：外部安装的虚拟显示驱动本版不接管，设置页显示「外部安装，虚拟屏模式不支持」

## 一、版本与出包

### 1. 版本字段（`package.json`）

```
-  "version": "0.6.3-beta.1",        +  "version": "0.6.4-beta.1",
-    "buildVersion": "0.6.3.1",       +    "buildVersion": "0.6.4.1",
```

`git diff -- package.json` 仅以上两行（UTF-8 无 BOM）；未改其它字段。

### 2. 完整 dist 链

`npm run dist`（链：apply-vendor-patches → build-vdd-assistant → verify-host → electron-builder --dir → verify-host --check-packaged → build-vdd-assistant --check-packed → electron-builder --win nsis）一次跑通，构建日志 `dist\0.6.4-beta.1-build.log`（EXITCODE=0，未入库）。

### 3. 安装包与对照（`dist\`）

| 包 | 大小（B） | mtime | SHA256 |
|---|---|---|---|
| **本次** `SunMoonLink-Setup-0.6.4-beta.1.exe` | 222,970,089 | 2026-12-29 18:20:51 | `A25B4B194AE0B997C4F4FECB8F9E3503309A704344C92B057EC594BAED42A908` |
| 本次 blockmap | 234,038 | 18:20:57 | `C61DF65FC8360C716FE5E9A9424A5585DEA211C2886D35C8B538035F7D55E6B7` |
| 0.6.3 包（未动） `SunMoonLink-Setup-0.6.3-beta.1.exe` | 222,967,634 | 13:29:03 | `49E5C57F3E597309207DD766769C9DE93FFBD3BC5AD4653E9A26C4DE6B7EACE1` |

- 安装器 FileVersion=`0.6.4.1`，ProductVersion=`0.6.4-beta.1`。
- 安装包未入库（`dist/` 被忽略）；三台安装用同一 SHA256 副本（`A25B4B19…2A908`，TC572 安装日志内置校验行一致）。

### 4. 包内核对（`dist\win-unpacked`）

| 文件 | 大小（B） | SHA256 | 备注 |
|---|---|---|---|
| `SunMoonLink.exe` | 250,531,328 | `D006EDA2FD84068538AF3AF27107C1D61E74F5B5A10BC1849AF4CF91580D6278` | FileVersion 0.6.4.1 / ProductVersion 0.6.4.0 |
| `resources\core\smcore.exe` | 1,367,040 | `055B7228C92392F4903DC6CE0CBE1F4024A3CD085FB3FA6A93882BCA1E3CD3BC` | **与 0.6.4-B dev 构建记录一致** |
| `resources\vdd-assistant\VddAssistant.exe` | 87,040 | `F6BE99B6244F7F221470D627CDCD86B62227EEF033187BB2BCC70150E0136487` | 存在且大小合理 |
| `resources\app.asar` | 1,074,242 | `7A6D5DEA80DE8270ED1ACAF6EC5DC75A98427BB25686EE616FD13E772A028DA7` | 内 `version=0.6.4-beta.1`（build 段不出现在 asar 内） |
| `resources\host-setup.ps1` | 51,633 | `21F6D1E879DE2468C8777118873A4A2E82D89FCC5E147DD2943743C524BAB489` | |
| `resources\host-teardown.ps1` | 39,941 | `AD18A7E820F78A039D4A4FC9F2461005CEBBC78856FB274DDAFC2BE56016533A` | |
| `resources\sunshine\sunshine.exe`（主机） | 313,322,537 | `549B886E…`（未改，沿用 0.6.3） | |

文本检索（包内/asar）：旧文案「外部安装，卸载不会删除」**0 命中**；新文案「外部安装，虚拟屏模式不支持」1 命中；`SML_CURSOR_MODE_FAIL` / `SML_TEST_CURSOR_MODE_FAIL` 0 命中；旧版本号 `0.6.3-beta.1` / `0.6.3.1` 0 命中。

## 二、三台覆盖安装（`/S` 静默覆盖，安装前/后日志见 `logs\`）

### 1. FROSTIX（自家 VDD，主机/被控端）

日志：`logs\a_FROSTIX_pre.txt`、`logs\a_FROSTIX_post.txt`、`logs\a_FROSTIX_install.txt`。

| 项 | 安装前 | 安装后 |
|---|---|---|
| 退出码 | — | **0**（安装器本体约 45s，18:23:43–48；外层 Start-Process -Wait 因等待自动拉起的客户端显示 314.8s，已结束自动拉起 pid 20580） |
| 版本 | `0.6.3.1 / 0.6.3.0` | **`0.6.4.1 / 0.6.4.0`** |
| 服务 | SMLVddAssistant Running/Automatic；SunshineService Running/Automatic | 同左（均 Running） |
| 桌面屏数 | 2（DISPLAY1 2560x1440 主屏 + DISPLAY2 1707x1067 @-2560） | **2，不变**（同上） |
| VDD 记录 | Stage=installed，InfName=MttVDD.inf，PublishedName=oem83.inf，InstalledAt=14:21:26，MonitorInstanceIds `…1&33320f0&3f&UID256` | Stage=installed，oem83.inf，InstalledAt=**18:23:43**，MonitorInstanceIds `…1&33320f0&40&UID256` |
| 程序文件哈希 | VddAssistant `9185FE…`、app.asar `D2052D…`、smcore `939FB5…` | 全部更新为新包（`F6BE99…`、`7A6D5D…`、`055B72…`） |

### 2. A 机 PC-20260803HECV（自家 VDD，被控端）

日志：`logs\b_A_pre.txt`、`logs\b_A_post.txt`、`logs\b_A_install.txt`。

| 项 | 安装前 | 安装后 |
|---|---|---|
| 退出码 | — | **0**（elapsed 21.9s，18:29:27 起；自动拉起客户端已由测试关闭） |
| 版本 | `0.6.3.1 / 0.6.3.0` | **`0.6.4.1 / 0.6.4.0`** |
| 服务 | SMLVddAssistant Running；SunshineService Running | 同左（均 Running） |
| 桌面屏数 | 1（DISPLAY1 2560x1440 主屏） | **1，不变** |
| VDD 记录 | Stage=installed，InfName=MttVDD.inf，PublishedName=oem7.inf，InstalledAt=13:48:05，MonitorInstanceIds `…1&33320f0&2e&UID256` | Stage=installed，oem7.inf，InstalledAt=**18:29:27**，MonitorInstanceIds `…1&33320f0&2f&UID256` |
| 程序文件哈希 | smcore `939FB5…` 等 | smcore `055B72…`、VddAssistant `F6BE99…`、app.asar `7A6D5D…`、teardown `AD18A7…` |
| 配置 | `apps.json` 149 B `0FE6BB2DC40F3F070B7AD5D855F505403717F744712F4C1BC133FE9150A11315` | 未改（仍 149 B、哈希一致） |

### 3. TC572（用户自装 MikeTheTech VDD，外部安装场景）

日志：`logs\01_baseline_pre.txt`、`logs\02_tc572_install.log`、`logs\tc572_install-log_02_tc572_install.log.txt`、`logs\03_tc572_settings_vdd.txt`；截图 `screens\tc572_settings_vdd.png`（52,620 B）。

| 项 | 安装前 | 安装后 |
|---|---|---|
| 退出码 | — | **0**（提权安装 elapsed 25.7s，18:31:40；自动拉起客户端已结束） |
| 版本 | `0.6.3.1 / 0.6.3.0` | 卸载注册表 **SunMoonLink 0.6.4-beta.1 / InstallLocation C:\Program Files\SunMoonLink**；文件 `0.6.4.1 / 0.6.4.0` |
| 服务 | SMLVddAssistant Running；SunshineService Running | 同左（均 Running） |
| 桌面屏数 | 2（DISPLAY1 1920x1080 主屏 + DISPLAY28 1463x823 @-2560） | **2，不变**（同上） |
| 用户自装 VDD 设备 | `ROOT\DISPLAY\0003` Started，MikeTheTech，`oem73.inf` | 仍 Started，MikeTheTech，`oem73.inf`（未动其启停/配置） |
| VDD 记录键 | external 最小 5 字段：DeviceInstanceId=ROOT\DISPLAY\0003、Schema=1、Source=external、Stage=external、InstalledAt=14:17:46 | **仍为 external 最小 5 字段**，仅 InstalledAt 刷新为 **18:31:40**；无 PublishedName/AddedCertThumbs/SettingsCreated |
| `sunshine.conf` output_name | 0 行 | 未改（0 行） |
| 安装日志关键行 | — | `pre-existing VDD detected (user-installed), registering only: instance=ROOT\DISPLAY\0003 provider=MikeTheTech ...`、`外部安装，不归本程序管理，卸载只删登记不删设备`、`external minimal record written: ... source=external`、`keep existing config: apps.json / sunshine.conf`；assistant.log `外部安装的虚拟显示器（instance=ROOT\DISPLAY\0003），本程序不接管` |

**TC572 安装版设置页核对**（`SunMoonLink.exe --remote-debugging-port=9333` → 设置 → 本机虚拟屏）：

- 正文含「外部安装，虚拟屏模式不支持」= **true**；旧文案「外部安装，卸载不会删除」= **false**；说明段「这台电脑已装有第三方虚拟显示器，本程序不接管它的启停、分辨率和摆位。扩展虚拟屏需要本程序自带的虚拟显示驱动；卸载本程序不会删除你自己的驱动和设置。」= **true**；坏文案正则 `/装坏了|请跑修复|无法读取/` = **false**；
- 页面副标题「这台电脑当被控端时的虚拟屏驱动来源，只读 · 本页不修改任何设置」，页面无任何修复/开关按钮（只读）；
- 截图 `screens\tc572_settings_vdd.png`，CDP 输出 `logs\03_tc572_settings_vdd.txt`。

## 三、验收 a–i 逐条（三态）

| 项 | 状态 | 结论与读数 |
|---|---|---|
| a 版本 | **通过** | `package.json` version=`0.6.4-beta.1`、build.buildVersion=`0.6.4.1`，`git diff` 仅两行 |
| b 出包 | **通过** | 包 222,970,089 B，SHA256 `A25B4B19…2A908`；0.6.3 包仍在（222,967,634 B，`49E5C57F…B7EACE1` 未变） |
| c 包内 | **通过** | smcore `055B72…` = 0.6.4-B dev 构建记录；VddAssistant 87,040 B 在包内；旧文案 0 命中、测试注入开关 0 命中 |
| d 三台安装 | **通过** | 三台覆盖安装退出码均 0，双服务 Running，版本 `0.6.4-beta.1` / `0.6.4.1`，桌面屏数均不变；TC572 外部安装文案与记录状态仍正确（见第二节） |
| e 设置页 | **通过** | 全新配置默认选中「智能」且不写入 `mouseMode`；三档按钮顺序「智能 → 使用主控端鼠标 → 使用被控端鼠标」，逐一点击行为与标签一致；截图 `screens\e_settings_mouse_fresh.png` |
| f 键盘 | **通过** | Client 档画面内打字主机逐键收到；Alt+Tab 切记事本打字主机 0 条；Host 档锁定 Alt+Tab/Win/Alt+F4 主机全收到 |
| g 热键 | **未通过（新发现缺陷，未改代码）** | Client 档、智能档释放/恢复 HUD 均正确；**Host 档锁定中按 Ctrl+Alt+Enter 完全无响应**（两次干净重试均无 HUD、core 无日志），根因见第六节，交后续修复卡 |
| h 光标 | **通过（s1）+ 执行侧未复现（s2 矩阵，待用户侧复现）** | Host 档全屏 30 秒快速移动：恢复/隐藏事件 0 次、录屏无闪现；拖动矩阵 12/12 格执行侧仅见 1 个箭头、主机无 Local cursor mode 切换、客户端无拖动光标事件；按卡交用户按原始场景复现，结论记为「执行侧未复现，用户侧结果待补」 |
| i 文档 | **通过** | 本 README；总账「十一、0.6.4 发布后缺陷修复」末尾已追加本卡条目（前文未改）；`.gitignore` 增加 `!docs/0.6.4-evidence/logs/*.log` 例外；单提交 `0.6.4-出包:` 仅含 package.json 两字段、本证据目录、总账追加与 .gitignore 例外；安装包未入库 |

## 四、e 项：设置页（全新配置）

日志 `logs\e_button_click_check.txt`（脚本 `scripts\e_button_check.js`，实例 `SunMoonLink.exe --user-data-dir=%TEMP%\sml_fresh_064 --remote-debugging-port=9334`，测完已删除该目录）：

- 初始：UI=`["智能","使用主控端鼠标","使用被控端鼠标"]`，选中=`["智能"]`，`config.opts.mouseMode` 键不存在（未写入）；
- 点击「使用主控端鼠标」→ 选中该项，`config.opts.mouseMode="使用主控端鼠标"`；
- 点击「使用被控端鼠标」→ 选中该项，`config.opts.mouseMode="使用被控端鼠标"`；
- 点击「智能」→ 选中该项，`config.opts.mouseMode="智能"`；
- 三档说明顺序与标签一致（智能 / 使用主控端鼠标 / 使用被控端鼠标）；截图 `screens\e_settings_mouse_fresh.png`（56,170 B）。

## 五、f 项：键盘三态（安装版客户端 → A 机 192.168.31.178，hevc 2560x1440 桌面串流）

日志 `logs\f_keyboard.txt`；主机侧按键观察 `logs\host_keys_f.csv`（A 机 `C:\SML-0.6.4C\logs\host_keys_f.csv`，观察器运行至矩阵结束）。

- **f1 Client 档（使用主控端鼠标）画面内打字 = 通过**：聚焦后点击画面（1280,748）→ `hud mouse=1 keyboard=1 mode=client`；`type_chars.ps1 -Text 'q1w2e3'` → core `[输入] 键盘 | 转发 7 次 … 最后 VK 0x57`；主机观察收到 `0x51(Q)/0x31(1)/0x57(W)/0x32(2)/0x45(E)/0x33(3)` 各 DOWN+UP（injected=1）。
- **f2 Alt+Tab 切本地记事本打字 = 通过**：本地记事本（pid 4020）前台，`type 'z9x8c7' fgPid=4020`；主机观察中 `0x5A/0x39/0x58/0x38/0x43/0x37` **0 条（0 字节到达主机）**；Alt+Tab 时主机只收到 `0xA4(Alt)` down/up（Tab 留在本地）；`hud keyboard=false`。
- **f3 Host 档锁定系统键回归 = 通过**：点画面 → `hud locked=true keyboard=true mode=host hide=true`，`#lockHint`「鼠标已锁定 · 按 Ctrl+Alt+Enter 释放」，core `进入捕获 原因=被控端档进入即捕获`、`进入锁定 裁剪=680,427 1200x672`、`系统键捕获 生效（mode=2 disp=0 active=1 lock=1）`；`reg_keys.ps1 -Action alt_tab/win/alt_f4` → core 依次 `系统键捕获转发 vk=0x09 / 0x5B / 0x73` 各 DOWN/UP，仍保持 locked；主机观察收到 `0x09、0x5B、0x73` 各 DOWN/UP（injected=1，带 `0xA4`）；f2 时段无 0x09/0x5B/0x73 混入。

## 六、g 项：热键三档（Ctrl+Alt+Enter 释放 / 再按恢复）

日志 `logs\g_hotkeys.txt`、core 原文摘录 `logs\g_hotkeys_core_excerpt.txt`。

- **Client 档（使用主控端鼠标）= 通过**：按第 1 次 → core `补松 2 个键（快捷键释放鼠标）`、`快捷键 Ctrl + Alt + Enter -> 强制释放鼠标（mouseMode=client…）`、`hud … released=1 mode=client`，`#lockHint`「鼠标已释放（使用主控端鼠标档）· 再按 Ctrl+Alt+Enter 或点击画面恢复」（class `lock-hint show`）；按第 2 次 → `已恢复鼠标（mouseMode=client…）`、`released=0`、`#lockHint`「鼠标已恢复（使用主控端鼠标档）」。
- **智能档 = 通过**：点画面后 `hud keyboard=1 mode=smart`；按第 1 次 → `补松 2 个键`、`强制释放鼠标（mouseMode=smart…）`、`released=1`、`#lockHint`「鼠标已释放（智能档）· 再按…」；按第 2 次 → `已恢复鼠标（mouseMode=smart…）`、`released=0`、`#lockHint`「鼠标已恢复（智能档）」。
- **Host 档（使用被控端鼠标，锁定中）= 未通过（新发现缺陷）**：两次干净重试（18:40:31 与 18:45:00，后者在 `fg_state` 确认 `fg=0xD0A26 pid=15336 proc=SunMoonLink`、`hud locked=true keyboard=true mode=host hide=true`、`#lockHint`「鼠标已锁定 · 按 Ctrl+Alt+Enter 释放」后 `send_keys.ps1 -Keys 'CTRL+ALT+ENTER'`），按第 1 次、第 2 次后 800/600ms 状态完全不变（`locked=true released=false hide=true`），core 日志无任何 `快捷键`/`补松`/`hud` 新行，HUD 无释放/恢复提示。
  - **根因（已定位，未改代码）**：Host 档锁定中 core 启用了 `CSK_ALWAYS` 系统键捕获（`系统键捕获 生效（mode=2 disp=0 active=1 lock=1）`）；`core/src/sml_input.cpp` 的 `LowLevelKeyboardProc` 中 `HotkeyMatchesVk(rel, vk)` 命中 Enter 后 `return 1` 把键吞掉，被吞的键不会更新异步键状态（`keymon.ps1` 实测注入期间监视进程只看到 CTRL、CTRL+ALT、CTRL、空，ENTER 从未出现；主机观察同一时段只见 `0xA2/0xA4`，无 `0x0D`）；而热键轮询 `Tick` 的热键块走 `MatchHotkey` → `AsyncKeyDown(VK_RETURN)`，永远为假，热键不触发。0.6.4-A 证据中 Host 档测试日志无「系统键捕获 生效」行（当时钩子未生效），所以未暴露；`git diff e04001c..HEAD -- core/src/sml_input.cpp` 显示 0.6.4-D/B 未改钩子与热键块。
  - **疑似影响**：同机制可能影响停流热键 `Ctrl+Alt+Shift+Q`（本轮未实测，待修复卡一并核对）。
  - **处理**：按卡“只出包验收、不改代码”，如实记未通过，交后续修复卡。

## 七、h 项 s1：Host 档 30 秒快速移动（去抖）

日志 `logs\s1_after_fastmove.txt`、`logs\s1_after_core_segment.txt`、`logs\s1_after_cursorinfo.csv`；录屏 `screens\s1_after_host_fastmove_fullscreen_30s.mp4`（123,836 B，1280x720 15fps draw_mouse=1）。

- 状态：Host 档、无边框全屏（rectcheck `ours=(0,0 2560x1440)`），`hud locked=true hide=true`；
- `fast_move.ps1 -DurationSec 30 -X0 10 -Y0 10 -X1 2550 -Y1 1425 -Steps 200`：`START … rows=10,718,1425,48,20,10,4 steps=200`，`END … sweeps=317`；
- `cursor_poll.ps1` 34s 采样 `s1_after_cursorinfo.csv` 21,750 行：`flags=1 hcur=0x40F15C3`（透明 blank）10,875 行、`flags=0 hcur=0` 10,873 行、标准箭头 `0x10005` 仅 1 行（进入全屏瞬态）；无恢复/闪现；
- core 日志 4133→4392 行段（`s1_after_core_segment.txt`）：`画面内本机光标 恢复` **0 次**、`隐藏` **0 次**，无任何光标/hud 事件；录屏无箭头闪现。

## 八、h 项 s2：拖动光标场景复测（12 格矩阵，本卡重点）

### 1. 方法与口径

- 每格脚本 `scripts\matrix_cell.ps1`：切档（`scripts\set_mode.js`，真实点击设置页鼠标档位按钮）→ 切显示模式（客户端全屏「无边框全屏」/「窗口」，窗口态 rectcheck `ours=(680,427 1200x672)`，全屏 `ours=(0,0 2560x1440)`）→ 置前客户端 → 主机窗口先统一摆在 `(120,150)-(1120,790)` → 客户端把指针移到目标起点（全屏 1:1 直接用主机坐标；窗口态映射为客户端坐标）→ ffmpeg ddagrab 录 8 秒 1280x720 15fps `draw_mouse=1` → 主机 `drag_window.ps1 -DurationMs 1800` 真实鼠标按住并拖动主机窗口标题栏约 2.1 秒（偶格 `(520,166)→(870,426)` 向右下 +350,+260，奇格 `(870,426)→(520,166)` 拖回，保证窗口归位）。
- 判定证据：① 录屏 `t=2.6s` 与 `t=3.4s`（拖动中）抽帧逐格肉眼数箭头（抽帧存 `screens\matrix_frames\`）；② 主机 `C:\Program Files\SunMoonLink\config\sunshine.log` 的 `Local cursor mode` 行（`logs\a_sunshine_local_cursor_lines.txt`）；③ 客户端 core 日志（`logs\matrix_core_segment.txt`，3074 行）；④ 每格状态与事件 `logs\matrix.txt`；⑤ 主机窗口拖动前后矩形复核（三窗最终均回到 `120,150..1120,790`，说明 12 格拖动全部真实生效）。
- 主机时钟比客户端慢约 14.3s：主机 `Local cursor mode enabled 18:46:48.887` 对应客户端首格（18:47:02）切到「使用主控端鼠标」时开启本地光标通道；此前的 `18:36:20 enabled / 18:39:56 disabled / 18:42:18 enabled / 18:44:47 disabled` 属 g/s1 阶段档位切换。

### 2. 12 格结果表

| # | 窗口类型 | 显示模式 | 档位 | 录屏（`screens\`） | 拖动中箭头数（t2.6 / t3.4） | 主机 sunshine.log Local cursor mode | 客户端日志（core） |
|---|---|---|---|---|---|---|---|
| 1 | 记事本 | 客户端全屏 | 使用主控端鼠标 | `m_np_full_client.mp4`（110,670 B） | **1 / 1** | 无新增（切档时 18:46:48.887 enabled） | 切档 `mouseMode=client` [703.688]；拖动无光标事件 |
| 2 | 记事本 | 客户端全屏 | 智能 | `m_np_full_smart.mp4`（93,965 B） | **1 / 1** | 无新增 | 切档 `mouseMode=smart` [737.149] 智能判定 `decision=absolute reason=desktop_default_absolute full=1`；拖动无光标事件 |
| 3 | 记事本 | 客户端窗口 | 使用主控端鼠标 | `m_np_win_client.mp4`（119,728 B） | **1 / 1** | 无新增 | 切档 `mouseMode=client` [759.168]；拖动无光标事件 |
| 4 | 记事本 | 客户端窗口 | 智能 | `m_np_win_smart.mp4`（117,488 B） | **1 / 1** | 无新增 | 切档 `mouseMode=smart` [778.493] 智能判定 `decision=absolute … full=0`；拖动无光标事件 |
| 5 | 资源管理器 | 客户端全屏 | 使用主控端鼠标 | `m_ex_full_client.mp4`（385,074 B） | **1 / 1** | 无新增 | 切档 `mouseMode=client` [839.286]；拖动无光标事件 |
| 6 | 资源管理器 | 客户端全屏 | 智能 | `m_ex_full_smart.mp4`（367,525 B） | **1 / 1** | 无新增 | 切档 `mouseMode=smart` [854.228] 智能判定 `decision=absolute … full=1`；拖动无光标事件 |
| 7 | 资源管理器 | 客户端窗口 | 使用主控端鼠标 | `m_ex_win_client.mp4`（235,973 B） | **1 / 1** | 无新增 | 切档 `mouseMode=client` [869.166]；拖动无光标事件 |
| 8 | 资源管理器 | 客户端窗口 | 智能 | `m_ex_win_smart.mp4`（233,410 B） | **1 / 1** | 无新增 | 切档 `mouseMode=smart` [884.143] 智能判定 `decision=absolute … full=0`；拖动无光标事件 |
| 9 | 浏览器（Edge） | 客户端全屏 | 使用主控端鼠标 | `m_edge_full_client.mp4`（209,627 B） | **1 / 1** | 无新增 | 切档 `mouseMode=client` [916.958]；拖动无光标事件 |
| 10 | 浏览器（Edge） | 客户端全屏 | 智能 | `m_edge_full_smart.mp4`（218,103 B） | **1 / 1** | 无新增 | 切档 `mouseMode=smart` [931.913] 智能判定 `decision=absolute … full=1`；拖动无光标事件 |
| 11 | 浏览器（Edge） | 客户端窗口 | 使用主控端鼠标 | `m_edge_win_client.mp4`（173,612 B） | **1 / 1** | 无新增 | 切档 `mouseMode=client` [946.885]；拖动无光标事件 |
| 12 | 浏览器（Edge） | 客户端窗口 | 智能 | `m_edge_win_smart.mp4`（167,087 B） | **1 / 1** | 无新增 | 切档 `mouseMode=smart` [961.840] 智能判定 `decision=absolute … full=0`；拖动无光标事件 |

### 3. 汇总读数

- **12/12 格执行侧拖动过程中画面均只有 1 个箭头**（两端 `t=2.6s`、`t=3.4s` 两帧一致），未见第二个箭头或主机重画光标；录屏中主机窗口均有真实位移。
- **主机 `sunshine.log`**：全量 `Local cursor mode` 行共 5 条（18:36:20.634 enabled、18:39:56.198 disabled、18:42:18.280 enabled、18:44:47.804 disabled、18:46:48.887 enabled）；18:46:48.887（= 矩阵第 1 格切档）之后到 18:51:40 复核，**0 条新增**，即 12 格拖动期间无任何 `Local cursor mode` 切换。
- **客户端 core 日志**（`matrix_core_segment.txt`）：12 次 `mouseMode=` 切换（每格一次，为切档本身）；仅第 1 格切到主控端档位时随切档出现 `本地光标已恢复`、`[输入][主机光标] 主控端鼠标档：已发本地光标通道开启请求（IDX_CURSOR 0x5509 mode=1…）`、`画面内本机光标 恢复（档位=client…）` 各 1 条；**拖动过程无任何 `画面内本机光标 恢复/隐藏`、光标通道或光标模式事件**；6 次智能档均判定 `decision=absolute mapping=absolute-unlocked reason=desktop_default_absolute`；Host 档 s1 之后无 `hide=1`。周期性的 `绝对模式 | 采样…光标=x,y` 是输入遥测统计行，不是光标状态事件。
- **结论**：执行侧 12 格全部未复现 2 个箭头。按任务卡第 6 步，结论记为「**执行侧未复现，用户侧结果待补**」：新安装包已产出（`D:\dev\SunMoonLink\dist\SunMoonLink-Setup-0.6.4-beta.1.exe`，SHA256 `A25B4B19…2A908`；临时分发链接 https://aka.doubaocdn.com/s/gd1BTVNCCT ），请枫思按原始场景复现并录屏，用户侧结果待补记到本文件。
- 按任务卡第 7 步：本卡未复现 2 个箭头，不涉及改代码；若用户侧复现，只记录现象与两端日志，交后续修复卡处理。

## 九、环境还原

- FROSTIX 客户端 `%APPDATA%\SunMoonLink\config.json` 已按备份整文件还原：3,734 B，SHA256 `EDF390098339C4AF638E0D115FE89673481B0302FA5AD4DA86FAEA37470ACD1F`（备份 `backup\config.before.json`）；全新配置实例临时目录 `%TEMP%\sml_fresh_064` 已删除。
- 测试进程：FROSTIX 的 SunMoonLink/smcore 进程、测试记事本 pid 4020、录屏/采样进程均已停止；TC572 安装版测试客户端已停止；A 机按键观察器已通过 `observer.stop` 停止（`pid 9120` 已退出）并把 CSV 归档到 FROSTIX 证据目录；A 机三项窗口（记事本/资源管理器/Edge）复核位于 `120,150..1120,790`。
- 主机：A 机 `apps.json` 未改（149 B，`0FE6BB2D…`）；三台主机 `sunshine.log` 仅只读查看，未改主机程序与配置；TC572 用户自装 VDD 的启停/配置未动。
- 0.6.3 包、tag、Release：未动（`SunMoonLink-Setup-0.6.3-beta.1.exe` 222,967,634 B，`49E5C57F…B7EACE1`）。
- 临时抽帧 `C:\Windows\Temp\m_frames_064\` 仅本机临时目录（关键帧已复制进 `screens\matrix_frames\`）；`dist\win-unpacked`、`dist\0.6.4-beta.1-build.log` 为本地构建产物（不入库）。

## 十、文件清单（`docs\0.6.4-evidence\`）

- `README.md`（本文件）
- `backup\config.before.json`
- `logs\`：`a_FROSTIX_pre.txt`、`a_FROSTIX_post.txt`、`a_FROSTIX_install.txt`；`b_A_pre.txt`、`b_A_post.txt`、`b_A_install.txt`；`01_baseline_pre.txt`、`02_tc572_install.log`、`tc572_install-log_02_tc572_install.log.txt`、`03_tc572_settings_vdd.txt`；`e_button_click_check.txt`；`f_keyboard.txt`、`host_keys_f.csv`；`g_hotkeys.txt`、`g_hotkeys_core_excerpt.txt`；`s1_after_fastmove.txt`、`s1_after_cursorinfo.csv`、`s1_after_core_segment.txt`；`matrix.txt`、`matrix_core_segment.txt`、`a_sunshine_local_cursor_lines.txt`
- `screens\`：`e_settings_mouse_fresh.png`、`tc572_settings_vdd.png`、`s1_after_host_fastmove_fullscreen_30s.mp4`、12 个 `m_*.mp4`、`matrix_frames\`（12 格 × t2.6 / t3.4 共 24 张抽帧 PNG）
- `scripts\`：`cdp.js`、`ui_click.js`、`e_button_check.js`、`start_stream.js`、`set_mode.js`、`matrix_cell.ps1`、`drag_window.ps1`、`input_client.ps1`、`focus_other.ps1`、`fg_state.ps1`、`type_chars.ps1`、`send_keys.ps1`、`reg_keys.ps1`、`keymon.ps1`、`fast_move.ps1`、`cursor_poll.ps1`、`shot.ps1`
- 远端原始工作目录：A 机 `C:\Users\Administrator\sml064\logs\`、`C:\SML-0.6.4C\logs\`；TC572 `C:\Users\L\sml064\{logs,screens,scripts}\`
