# SunMoonLink 0.6-F 补验证据（0.6-B1-d3 智能档 non_desktop 三分支 + 0.6-B1-d2 相对态大位移）

> 性质：**发布后补验**，只测不改产品代码。基线：仓库 `D:\dev\SunMoonLink`，分支 `main`，HEAD `964e4a4c4dc5788bb193d080a02a53a1e7304fce`（0.6-E 之后），子模块 `core/third_party/moonlight-common-c` gitlink `f007641bd148a0d2f3b611178f4f606facb9156b`（工作区显示 `m` 属设计内状态，未提交）。`package.json` 未改（`version` 仍 `0.6.3-beta.1` / buildVersion `0.6.3.1`），未重出包，未动 tag 与 Release；未改产品代码、未改主机程序与驱动。
> 日期：2026-12-29（UTC+8）。客户端：FROSTIX（RTX 4060，主屏 2560x1440 + 副屏 1707x1067）；被控端：A 机 PC-20260803HECV（192.168.31.178，0.6.3-beta.1 主机，单屏 2560x1440）。
> **口径声明**：本次 d2 是**锁定 relative 态下的大位移等效判据**（主机光标轨迹与客户端相对模式累计像素对照），**不是 FPS 游戏内实测**，不得写成「游戏内实测通过」。相对态下主机不画光标、客户端隐藏本机箭头属设计，取证依据为日志与主机侧坐标采样，不因画面中看不到箭头判缺陷。

## 一、前置事实（只读核对）

1. `appKind` 由客户端 core 判：读主机应用列表，名字等于 `desktop` 或含「桌面」→ `desktop`，否则 `non_desktop`；找不到桌面名条目时取列表第一项；打印行 `使用 appid=N appKind=desktop|non_desktop|unknown（智能档 S6）`（`core/src/smcore_main.cpp` 3688-3724）。
2. 智能档 `non_desktop` 三分支（`core/src/sml_input.cpp` 917-930）：
   - `full` 且 `focused` 且 `cursorIn` → `decision=relative` / `reason=non_desktop_fullscreen_relative`；
   - `full` 但 `focused` 或 `cursorIn` 为假 → `decision=absolute` / `reason=non_desktop_fullscreen_not_ready_absolute`；
   - 非 `full` → `decision=absolute` / `reason=non_desktop_windowed_absolute`。
3. `full`＝客户端显示模式为全屏；`focused`＝客户端窗口激活；`cursorIn`＝光标在画面区内。三者均在客户端侧可控，本卡只把 `appKind` 改为 `non_desktop`（临时改主机 `apps.json` 桌面条目 `name`）。
4. 相对态现行入口只有智能档求值为相对一条（`core/src/sml_input.cpp` 731-740、1111-1114）。0.6.2-D2 已撤掉 `Z` 键与 `Esc` 的锁定/解锁职能，本卡全程未用 `Ctrl+Alt+Shift+Z` 或 `Esc` 造锁定，相对态由 `non_desktop` 条件自然产生。
5. 客户端相对记账行：`[输入] 相对模式 锁定=%s | 包 %lld | 累计 %lld,%lld px | 单包最大 %lld px | 丢弃余量 %d px`（`core/src/sml_input.cpp` 约 1863）。d2 用该行「累计 X,Y px」当发送侧读数。
6. 智能档日志只在 `relative` 与 `reason` 发生变化时打印（LogSmart 去重），因此 4b 的两种条件分别通过「Alt+Tab 失焦」和「窗口模式→全屏」两次状态变化各取得一条独立日志行。

## 二、三态总账

| 项 | 内容 | 结论 | 关键读数 | 证据 |
|---|---|---|---|---|
| a | 对照（改动前 desktop） | **通过** | `可用应用: id=1191261554 桌面`；`使用 appid=1191261554 appKind=desktop（智能档 S6）`；`decision=absolute ... reason=desktop_default_absolute fallback=0 ... app=desktop` | `logs/a_control_desktop_core_full.log`、`logs/a_control_desktop_excerpt.txt` |
| b | 改名生效（appKind=non_desktop） | **通过** | `id=1305821115 SMLND`；`使用 appid=1305821115 appKind=non_desktop（智能档 S6）`；`apps.json` 仅 `name` 一字字段由 `桌面` 改为 `SMLND`，其余字节全同（149 B→148 B，diff 见 `logs/apps_json_rename.diff`），桌面条目可正常启动 | `logs/non_desktop_session_core_full.log` 26-28 行、`logs/apps_json_rename.diff`、`backup/apps.json.before`、`backup/apps.json.modified` |
| c | 4a 全屏相对态 | **通过** | `decision=relative mapping=relative-locked reason=non_desktop_fullscreen_relative fallback=0 full=1 rect=0,0,2560,1440 cursorIn=1 focused=1 app=non_desktop`；进入捕获/锁定 2560x1440、本机光标隐藏 | `logs/non_desktop_session_core_full.log` 409-414 行、`screens/02_4a_fullscreen_relative.png` |
| d | d2 相对态大位移（等效判据） | **通过** | 10 段边界往返（5 个来回）每段：主机位移 2559 px / 客户端累计 2560 px，**比值均为 0.999609**（0.98–1.02 内）；最大回弹 **0 px**（>2 px 回弹 0 次）；非单调样本 **0**；x 范围 0..2559（屏宽 2560）不越界；无丢步（每段包数 +160、每段恰 2560 px）；VSTAT 全程 `err=0 lost=0`、无冻结 | `logs/d2_host_trace.csv`、`logs/d2_host_trace.out`、`logs/d2_host_trace_stats.txt`、`logs/d2_sweep_commands.txt`、`screens/02_4a_fullscreen_relative.png` |
| e | 4b 全屏未就绪回落绝对 | **通过** | 失焦：`reason=non_desktop_fullscreen_not_ready_absolute fallback=0 full=1 ... focused=0`；光标出画面：`reason=non_desktop_fullscreen_not_ready_absolute fallback=0 full=1 ... cursorIn=0 focused=1`，各一条 | `logs/non_desktop_session_core_full.log` 1831 行、2219 行；`screens/03_4b_blur_fullscreen.png`、`screens/04_4b_cursor_out.png`、`screens/06_4b_fullscreen_cursor_out.png` |
| f | 4c 窗口模式回落绝对 | **通过** | `decision=absolute mapping=absolute-unlocked reason=non_desktop_windowed_absolute fallback=0 full=0 rect=0,65,1200,675 cursorIn=0 focused=1 app=non_desktop` | `logs/non_desktop_session_core_full.log` 2143 行、`screens/05_4c_windowed.png` |
| g | 还原干净 | **通过** | `apps.json` 还原后 SHA256 与备份一致（`0FE6BB2D…A11315`）；两服务 Running；桌面屏数 1 屏 2560x1440 不变；复连 `appKind=desktop`、`reason=desktop_default_absolute`；客户端配置还原 SHA256 与备份一致、无残留进程 | `logs/host_restore_verify.txt`、`logs/g_after_restore_desktop_core_full.log`、`logs/g_after_restore_excerpt.txt`、`logs/client_config_restore_verify.json`、`backup/apps.json.after_restore`、`screens/07_g_restored_desktop.png` |
| h | 文档 | **通过** | 本 README；`docs/0.6-大版本总账.md` 第四节第 2、3 条改写，第十节追加 0.6-F 段落并同步未验证余量说明 | 本文件、`docs/0.6-大版本总账.md` |

## 三、逐项说明

### a. 对照（改动前，desktop）

- 主机 `apps.json` 原始路径 `C:\Program Files\SunMoonLink\config\apps.json`，149 B，SHA256 `0FE6BB2DC40F3F070B7AD5D855F505403717F744712F4C1BC133FE9150A11315`；仅一条 apps 条目 `{"image-path":"desktop.png","name":"桌面"}`，另含 `default-apps-seen:["big-screen"]`、`env:""`；无 BOM、无末尾换行。备份为 `backup/apps.json.before`（SHA256 同上）。
- 改动前主机状态（`logs/host_baseline.txt`）：`SunshineService` Running（Auto，`tools\sunshinesvc.exe`）、`SMLVddAssistant` Running（Auto，`tools\vdd-assistant\VddAssistant.exe --service`）；屏幕 `\\.\DISPLAY1 2560x1440 primary=True`（1 屏）。
- 客户端（FROSTIX）以 `dist\win-unpacked\SunMoonLink.exe`（0.6.3-beta.1 / 0.6.3.1）启动，智能档、窗口模式连接 A 机。客户端核心日志（`logs/a_control_desktop_core_full.log`，行号为 `%APPDATA%\SunMoonLink\logs\core-tab1-20261229.log` 行号，摘录 `logs/a_control_desktop_excerpt.txt`）：
  - `26:   可用应用:`
  - `27:     id=1191261554 桌面`
  - `28:   使用 appid=1191261554 appKind=desktop（智能档 S6）`
  - `172: [输入][智能] decision=absolute mapping=absolute-unlocked reason=desktop_default_absolute fallback=0 full=0 rect=28,0,1143,643 cursorIn=1 locked=0 focused=1 app=desktop clicked=0`
- 结论：改动前 `appKind=desktop` 与 `desktop_default_absolute` 日志齐备（通过）。

### b. 改名生效（仅改 `name` 一个字段）

- 操作：把主机 `apps.json` 桌面条目 `"name": "桌面"` 改为 `"name": "SMLND"`，其余字段一字不动，UTF-8 无 BOM 写回（149 B→148 B，字节差异仅位于原名字段，其余全同）。修改后文件存档 `backup/apps.json.modified`，SHA256 `B20383EFFE50FF37FAE0840787AD791E1BE80BAE16484A0D83F80FEA5F95EC78`。
- 差异（`logs/apps_json_rename.diff`）：

```diff
--- a/apps.json
+++ b/apps.json
@@ -2,7 +2,7 @@
   "apps": [
     {
       "image-path": "desktop.png",
-      "name": "桌面"
+      "name": "SMLND"
     }
   ],
   "default-apps-seen": [
```

- 重启主机两服务后（`logs/host_after_rename_restart.txt`，15:18:35）：`SunshineService` Running、`SMLVddAssistant` Running；屏仍 `\\.\DISPLAY1 2560x1440 primary=True`（1 屏）。
- 客户端重新连接成功（桌面条目可正常启动，非改名失败）。`logs/non_desktop_session_core_full.log`：
  - `26:   可用应用:`
  - `27:     id=1305821115 SMLND`
  - `28:   使用 appid=1305821115 appKind=non_desktop（智能档 S6）`
- 窗口模式下已出现 `non_desktop_windowed_absolute`（见 f）。
- 结论：改名生效、`appKind=non_desktop` 日志齐备、仅改 `name` 一个字段（通过）。

### c. 4a 全屏相对态（通过）

- 客户端 `Ctrl+Alt+F` 切全屏（显示模式＝无边框全屏），保持窗口激活、鼠标停在画面内。`logs/non_desktop_session_core_full.log`：
  - `409: [输入][智能] decision=relative mapping=relative-locked reason=non_desktop_fullscreen_relative fallback=0 full=1 rect=0,0,2560,1440 cursorIn=1 locked=0 focused=1 app=non_desktop clicked=0`
  - `410: [  35.919] I input: 进入捕获 原因=智能档相对态 行为=relative-locked 光标回中=是`
  - `413: [  35.938] I input: 进入锁定 裁剪=0,0 2560x1440 光标回中=是 1280,720（按档位决定本机光标可见性）`
  - `414: [  35.938] I input: 画面内本机光标 隐藏（档位=smart 显示本机箭头=0 智能相对=1 已释放=0 降级=0 能力位=1 激活=1 暂停=0 浮层=0 画面内=1 锁定=1）`
- 截图：`screens/02_4a_fullscreen_relative.png`（全屏串流画面；按第 5 条前置事实，相对态客户端隐藏本机箭头、主机停画光标，画面内看不到箭头属设计）。
- 分辨率按 A 机实际桌面记录：2560x1440（非旧卡 1080x1920）。

### d. d2 相对态大位移（通过，等效判据）

- 同一会话、锁定 `relative` 态下进行。
- 采样/发送方式：
  - A 机运行 `scripts/host_cursor_trace.ps1`（10 ms 间隔 `GetCursorPos` 轮询，StopFile 正常收尾）：`logs/d2_host_trace.csv` 共 12,904 样本，`# END samples=12904 written=12904 elapsed_ms=129037`（原始 stdout 见 `logs/d2_host_trace.out`），期间覆盖 15:20:xx–15:22:3x。
  - FROSTIX 用 `scripts/input_client.ps1 -RelDx ±16 -RelCount 160 -RelIntervalMs 8`（raw input 相对位移，每段 ±16×160＝±2560 px）单方向推动；先做 1 次设防左推（-20×200＝-4000 px，把主机光标推到最左边界 x=0，**不计入 10 段**），再做 5 个来回共 10 段边界往返（FROSTIX 本机光标被夹在画面内，raw 增量不受影响）。
  - 每段结束后读取客户端 `[输入] 相对模式 … 累计 X,Y px` 行，命令与日志行见 `logs/d2_sweep_commands.txt`。
- 客户端发送侧读数（`logs/d2_sweep_commands.txt`；`logs/non_desktop_session_core_full.log` 行 872 起）：
  - 设防后基线：`[输入] 相对模式 锁定=是 | 包 200 | 累计 -4000,0 px | 单包最大 20 px | 丢弃余量 0 px`
  - 10 段每段包数 +160，累计 X 在 `-1440` 与 `-4000` 之间交替（每段恰差 2560 px），包数 200→1799；单包最大 20/32 px；丢弃余量全程 0 px。
- 主机轨迹统计（`logs/d2_host_trace_stats.txt`，由 `scripts/host_trace_stats.ps1` 对 `logs/d2_host_trace.csv` 计算）：
  - 检测到 11 段移动：段 1（轨迹索引）为设防左推 2339→0（不计分）；段 2–11 为 10 个计分段，方向 R/L 交替，端点 0↔2559，每段净跨度 2559 px、移动采样 153–157 个、无整段丢步；
  - `max_bounce_px=0`、`bounce_gt_2px_count=0`（最大回弹 0 px，无大于 2 px 回弹）；
  - `non_monotonic_samples_total=0`（无非单调）；
  - `bounds_ok=yes (x in 0..2559)`（到边界停住不越界；屏幕宽 2560，有效 x 0..2559）；
  - y 恒为 874（全程锁定在同一水平线）；`max_single_step_px=40`；`max_sample_gap_ms=12`。

**10 段往返比值表**（客户端每段累计增量 2560 px；主机每段位移 2559 px）：

| 计分段 | 主机轨迹段 | 方向 | 主机起点 x | 主机终点 x | 主机位移 px | 客户端起点累计 X | 客户端终点累计 X | 客户端增量 px | 比值（主机/客户端） | 段内最大回弹 px | 非单调样本 | 是否越界 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | 2 | R | 0 | 2559 | 2559 | -4000 | -1440 | 2560 | 0.999609 | 0 | 0 | 否 |
| 2 | 3 | L | 2559 | 0 | 2559 | -1440 | -4000 | 2560 | 0.999609 | 0 | 0 | 否 |
| 3 | 4 | R | 0 | 2559 | 2559 | -4000 | -1440 | 2560 | 0.999609 | 0 | 0 | 否 |
| 4 | 5 | L | 2559 | 0 | 2559 | -1440 | -4000 | 2560 | 0.999609 | 0 | 0 | 否 |
| 5 | 6 | R | 0 | 2559 | 2559 | -4000 | -1440 | 2560 | 0.999609 | 0 | 0 | 否 |
| 6 | 7 | L | 2559 | 0 | 2559 | -1440 | -4000 | 2560 | 0.999609 | 0 | 0 | 否 |
| 7 | 8 | R | 0 | 2559 | 2559 | -4000 | -1440 | 2560 | 0.999609 | 0 | 0 | 否 |
| 8 | 9 | L | 2559 | 0 | 2559 | -1440 | -4000 | 2560 | 0.999609 | 0 | 0 | 否 |
| 9 | 10 | R | 0 | 2559 | 2559 | -4000 | -1440 | 2560 | 0.999609 | 0 | 0 | 否 |
| 10 | 11 | L | 2559 | 0 | 2559 | -1440 | -4000 | 2560 | 0.999609 | 0 | 0 | 否 |

- 判据核对：10 段比值全部为 2559/2560＝**0.999609**，落在 0.98～1.02；最大回弹 **0 px**（≤2 px）；非单调 **0**；x 全程在 0..2559 内、到 0 与 2559 停住不越界；每段包数 +160、累计像素 +2560，无整段丢步（通过）。差值 1 px 来自 2560 宽屏的像素坐标范围 0..2559。
- 帧率/冻结（`logs/non_desktop_session_core_full.log` 中 VSTAT 行）：全会话 32 条 VSTAT 全部 `err=0 lost=0`；帧率 25.8–40.7 fps（d2 段约 25.9–26.4 fps），无冻结；分辨率 2560x1440。按卡只要求无冻结，不要求帧率达 60。
- 验收合规：这是锁定 `relative` 态下的大位移等效判据，**不是 FPS 游戏内实测**。

### e. 4b 全屏未就绪回落绝对（通过）

- 情形①失焦：保持全屏，`Alt+Tab` 切走客户端窗口使其失焦。`logs/non_desktop_session_core_full.log`：
  - `1831: [输入][智能] decision=absolute mapping=absolute-unlocked reason=non_desktop_fullscreen_not_ready_absolute fallback=0 full=1 rect=0,0,2560,1440 cursorIn=1 locked=0 focused=0 app=non_desktop clicked=0`
  - 随行：`1833: 退出锁定（前台切换（失焦））丢弃余量 0 px`、`1834: 画面内本机光标 恢复（… 智能相对=0 … 激活=0 … 锁定=0）`、`补松 1 个键（失焦）`。
  - 截图：`screens/03_4b_blur_fullscreen.png`。
- 情形②光标出画面：客户端重新激活并把光标移出画面区（移到 FROSTIX 副屏坐标 -1520,333；主屏 2560x1440 之外）。`logs/non_desktop_session_core_full.log`：
  - `2219: [输入][智能] decision=absolute mapping=absolute-unlocked reason=non_desktop_fullscreen_not_ready_absolute fallback=0 full=1 rect=2,0,1195,672 cursorIn=0 locked=0 focused=1 app=non_desktop clicked=0`
  - 说明：LogSmart 去重，失焦期间光标移出不会重打 `focused=1` 的新行；经「切窗口模式→再切回全屏」制造状态变化后取得本行，`rect=2,0,1195,672` 为切换瞬间旧矩形快照，关键判据 `full=1 cursorIn=0 focused=1 fallback=0` 与光标实际位于屏外一致。截图：`screens/04_4b_cursor_out.png`、`screens/06_4b_fullscreen_cursor_out.png`。
- 结论：两种未就绪条件各取一条 `non_desktop_fullscreen_not_ready_absolute` 日志（通过）。

### f. 4c 窗口模式回落绝对（通过）

- 客户端切窗口模式（非全屏）。`logs/non_desktop_session_core_full.log`：
  - `2143: [输入][智能] decision=absolute mapping=absolute-unlocked reason=non_desktop_windowed_absolute fallback=0 full=0 rect=0,65,1200,675 cursorIn=0 locked=0 focused=1 app=non_desktop clicked=0`
- 截图：`screens/05_4c_windowed.png`（另 `screens/01_non_desktop_windowed.png` 为改名后首次窗口模式连接）。结论：通过。

### g. 还原干净（通过）

- 主机 `apps.json` 从 `backup/apps.json.before` 覆盖回 `C:\Program Files\SunMoonLink\config\apps.json`，回读存档 `backup/apps.json.after_restore`（149 B）。`logs/host_restore_verify.txt`（15:24:50）：
  - `sha256_before_backup=0FE6BB2DC40F3F070B7AD5D855F505403717F744712F4C1BC133FE9150A11315`
  - `sha256_after_restore=0FE6BB2DC40F3F070B7AD5D855F505403717F744712F4C1BC133FE9150A11315`
  - `match=True`
  - 重启 `SunshineService`、`SMLVddAssistant` 后两服务均 Running（pid 11600 / 7472；`sunshine` pid 5156、`sunshinesvc` pid 11600）；屏 `\\.\DISPLAY1 2560x1440 primary=True`（1 屏，与开工前一致）。
- 复连对照：`logs/g_after_restore_desktop_core_full.log`、摘录 `logs/g_after_restore_excerpt.txt`、截图 `screens/07_g_restored_desktop.png`：
  - `26:   可用应用:` / `27:     id=1191261554 桌面` / `28:   使用 appid=1191261554 appKind=desktop（智能档 S6）`
  - `172: [输入][智能] decision=absolute mapping=absolute-unlocked reason=desktop_default_absolute fallback=0 full=0 rect=28,0,1143,643 cursorIn=1 locked=0 focused=1 app=desktop clicked=0`
  - VSTAT `err=0 lost=0`、分辨率 2560x1440。
- 客户端还原：`%APPDATA%\SunMoonLink\config.json` 已按 `backup/config.before.json` 覆盖回（`mouseMode=使用被控端鼠标`、`dispMode=窗口`、鼠标档位/显示模式/快捷键同测试前）；关闭本次测试启动的 SunMoonLink 进程（无残留）；校验见 `logs/client_config_restore_verify.json`（SHA256 前后均 `10957F5332B60A7F55D9B4947B3C99F3444053FE43AEBE633047B61C4D7BB010`，`match=true`，`leftover=0`）。锁定状态随进程关闭释放，测试期间未使用 Ctrl+Alt+Shift+Z 或 Esc 制造锁定，配置中无锁定项残留。
- 前后对照：

| 检查项 | 开工前（`host_baseline.txt`） | 还原后（`host_restore_verify.txt`） | 一致 |
|---|---|---|---|
| `apps.json` SHA256 | `0FE6BB2D…A11315` | `0FE6BB2D…A11315` | 是 |
| `SunshineService` | Running | Running | 是 |
| `SMLVddAssistant` | Running | Running | 是 |
| 桌面屏数/分辨率 | 1 屏 2560x1440 | 1 屏 2560x1440 | 是 |
| 客户端 appKind / reason | desktop / desktop_default_absolute | desktop / desktop_default_absolute | 是 |

### h. 文档（通过）

- 本 README；`docs/0.6-大版本总账.md` 第四节第 2 条（d2）改为补验通过并注明相对态等效判据，第 3 条（d3）改为补验通过并列出 4a/4b/4c 三条 reason；第十节保留 0.6-E 原文并追加 0.6-F 段落，同步未验证余量说明（补掉 d2、d3 后余 g2、C1.5-l 两条）。

## 四、取证方式与边界说明

- 主机侧只读观测：`host_cursor_trace.ps1` 以 `GetCursorPos` 轮询采样，`host_trace_stats.ps1` 离线计算；未向主机注入脚本，未改主机程序与驱动。临时改动仅 `apps.json` 的 `name` 一个字段，已还原并校验 SHA256 一致。
- 客户端输入：`input_client.ps1` 用 `SendInput` 发 raw input 相对位移（`-RelDx`），`send_keys.ps1` 发组合键（`Ctrl+Alt+F`、`Alt+Tab`），`shot.ps1` 系统抓屏，`cdp.js` / `ui_click.js` 做设置页点击取证。
- 主机 Host `MouseSpeed=0`（无指针加速），默认灵敏度 1:1，因此客户端累计 2560 px 对应主机 2559 px 的比值以 0.999609 落地。
- 未打包、未覆盖 `dist\SunMoonLink-Setup-0.6.3-beta.1.exe`、未动 tag 与 Release、未改 `docs\0.6.3-总账.md` 与 `docs\0.6-输入与外设.md` 原文、未改 `package.json`。
- 0.6-F 提交只含 `docs\0.6-F-evidence\` 与 `docs\0.6-大版本总账.md`。

## 五、证据目录文件清单

- `README.md`（本文件）
- `backup/apps.json.before`（改动前，SHA256 `0FE6BB2D…A11315`）、`backup/apps.json.modified`（改名后，`B20383EF…F95EC78`）、`backup/apps.json.after_restore`（还原后，SHA256 与 before 一致）、`backup/config.before.json`（客户端设置备份）
- `logs/host_baseline.txt`、`logs/host_after_rename_restart.txt`、`logs/host_restore_verify.txt`
- `logs/apps_json_rename.diff`
- `logs/a_control_desktop_excerpt.txt`、`logs/a_control_desktop_core_full.log`
- `logs/non_desktop_session_core_full.log`、`logs/non_desktop_key_lines.txt`（关键行摘录）
- `logs/d2_sweep_commands.txt`、`logs/d2_host_trace.csv`、`logs/d2_host_trace.out`、`logs/d2_host_trace_stats.txt`
- `logs/g_after_restore_excerpt.txt`、`logs/g_after_restore_desktop_core_full.log`、`logs/client_config_restore_verify.json`
- `scripts/host_cursor_trace.ps1`、`scripts/host_trace_stats.ps1`、`scripts/input_client.ps1`、`scripts/send_keys.ps1`、`scripts/shot.ps1`、`scripts/cdp.js`、`scripts/ui_click.js`
- `screens/00_start.png`、`screens/01_non_desktop_windowed.png`、`screens/02_4a_fullscreen_relative.png`、`screens/03_4b_blur_fullscreen.png`、`screens/04_4b_cursor_out.png`、`screens/05_4c_windowed.png`、`screens/06_4b_fullscreen_cursor_out.png`、`screens/07_g_restored_desktop.png`