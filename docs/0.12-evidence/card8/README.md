# SunMoonLink 老包 · v0.12 · 卡 8/10 · 主线补测（分辨率下发 / （最高x）/ 四条帧率规则）

- 仓库与源码：`D:\dev\SunMoonLink`，HEAD `c8b3fdd`（0.12-7），本次未改任何源码、未重打包。
- 安装包：`dist\SunMoonLink-Setup-0.12.0-beta.1.exe`，223,191,684 B，SHA256 `E9AD2FB50B5EF7FDC2B1BC783AD31EAC6946505813E8AB5A5012300D3C684622`（开工复核与收尾复核一致）。
- 三台主机 exe：311,932,678 B，SHA256 `6BE62EB9440250032E809F50978C017260A69F4E5F840D40943D7EB33F98FD12`（收尾逐台复核，见第六节）。
- 设备与角色：
  - 控制端：FROSTIX（`client:582478:1800352198573940`），客户端 `SunMoonLink.exe --remote-debugging-port=9333`，本机主屏 H27T22S 2560×1440@180，另有第二块屏 2560×1600@240。
  - 被控端 A 机：PC-20260803HECV，设备 `dev_1798704562356_1`，host `192.168.31.178`，屏 H27T22C `\\.\DISPLAY1` `{5a4ae058-e393-5593-8f46-7d02e0010631}` 2560×1440，max_fps 180。
  - 被控端 I 机：TC572，设备 `dev_1798704437590_1`，host `10.126.126.21`，屏 24B1XH2 `\\.\DISPLAY2` `{4de9e747-0d22-52c2-97ed-f20f7e9326c8}` 1920×1080，max_fps 100，可用刷新率档 50/59/60/75/100。
- 时钟说明：三台机器时钟有数秒偏差（TC572 约落后 FROSTIX 7.7 s、A 机约落后 9 s）。文中 `t0iso` 为 FROSTIX 侧 UTC 时间（+8 即本地时间），主机日志与本机 modewatch 为各自机器本地时钟，按事件顺序对应。

---

## 一、任务 A：找屏（已完成，结论：环境无两档最高不同的屏）

对 A 机、TC572、FROSTIX 的每一块屏各跑了一次 `GET /display-modes`（共 4 块屏），按「宽×高」分组取该宽高下的最高刷新率。

| 机器 | 屏 | 宽高组数 | 每个宽高的最高刷新率 | 选定的两档 | 控制端是谁 | 是否开 DSR/VSR |
|---|---|---|---|---|---|---|
| A 机 PC-20260803HECV | H27T22C `\\.\DISPLAY1`（主屏）`{5a4ae058-e393-5593-8f46-7d02e0010631}` | 24 | 24 组**全部 180** | 无（不存在两档最高不同） | FROSTIX | 未开（始终关闭） |
| TC572 | 24B1XH2 `\\.\DISPLAY2`（主屏）`{4de9e747-0d22-52c2-97ed-f20f7e9326c8}` | 19 | 19 组**全部 100** | 无 | FROSTIX | 未开（始终关闭） |
| FROSTIX | H27T22S `\\.\DISPLAY1`（主屏）`{3081e562-6e76-5a81-8922-a8eb5dc90f50}` | 25 | 25 组**全部 180** | 无 | 本身为控制端 | 未开（始终关闭） |
| FROSTIX | 第二块屏 `\\.\DISPLAY2` `{01b1941b-215c-5aee-9e2f-195a315c6fa6}`（friendly_name 未上报；当前 2560×1600@240） | 26 | 26 组**全部 240** | 无 | 本身为控制端 | 未开（始终关闭） |

- 全量原始返回：`logs\A_self_display_modes_H27T22C.txt`（151 个模式）、`logs\TC572_display_modes_24B1XH2.txt`（98 个模式）、`logs\A_to_FROSTIX_display1_modes.txt`（147 个）、`logs\A_to_FROSTIX_display2_modes.txt`（148 个）；屏清单 `logs\A_self_displays.txt`、`logs\A_to_FROSTIX_displays.txt`、`logs\D_TC572_final_displays_100Hz.txt`。
- 每组宽高的最高刷新率全表：`logs\A_findings_summary.txt`（每块屏「每个宽高=最高值」逐项列出）。
- **结论**：三台机器全部 4 块屏都满足「每个宽高的最高刷新率全都一样」，不存在「同一块屏上两个宽高的最高刷新率不同」的组合。按卡二.5：回交「环境无两档最高不同的屏」，验收 3（任务 C）账上记 **「未验证（环境无此屏）」**，三台全量统计即取证。
- **卡内线索与实测不符（如实记录）**：卡里写「FROSTIX 的 DISPLAY2 有 2560×1440（最高 180）与 2560×1600（最高 240）」。实测该屏（`{01b1941b…}`）26 个宽高**全部是 240**：2560×1440 最高是 **240**（不是 180），2560×1600 最高是 240。因此连这块屏也不能作为两档不同的落点。
- DSR/VSR：因任务 A 已判定无落点，任务 C 不做抬桌面测试，控制端 FROSTIX **全程未开启 DSR/VSR**，两块屏保持原生桌面（2560×1440@180、2560×1600@240），`/display-modes` 里也没有 3840×2160 档。

---

## 二、任务 B：验收 2 后半（会话内按宽高显式下发 1920×1080）— 已完成

操作：FROSTIX 客户端起 A 机会话（tab1，2560×1440，画质浮层初始为「分辨率 沿用设置（跟随被控端）/ 帧率 沿用设置（60 帧）/ 码率 沿用设置（自动）」），在会话画质浮层（置顶菜单窗 `index.html?menu=1`）的 `select[data-qpref="res"]` 选 `1920x1080` 并派发 change。

三条读数：

1. **会话 ready 读数**：`ready=true`，`w=1920`，`h=1080`，`fps=60`（`logs\B_after_status.json`；`logs\B_poll.jsonl`：改动触发 t0=1798803677774，宽度/高度/fps 在 at=1798803682239 出现，ready=true at=1798803682615，约 4.84 s；改动前该会话是 2560×1440、浮层「跟随被控端 / 60 帧 / 自动」，见 `logs\B_before_status.json`）。
2. **mount 参数里的 --width/--height**（`logs\B_applog_new.txt`，客户端日志 `app-20270101.log`）：
   `QUALITY apply key=tab1 type=res old=跟随被控端 new=1920×1080 source=overlay priority=res:device,fps:settings:60 帧,bps:settings:自动 via=remount`
   `render:mount 拉起 key=tab1 pid=15276 args=--host 192.168.31.178 --pin **** --child-of 0x8901A8 --slot-rect 0,0,2560,1440 --seconds 0 --width 1920 --height 1080 --fps 60 --display-id {5a4ae058-e393-5593-8f46-7d02e0010631} --bitrate 10000 --codec-order av1,hevc,h264 …`
   `QUALITY apply … result=ok old_pid=26104 new_pid=15276 elapsed_ms=3146`（旧进程 26104 → 新进程 15276）。
3. **被控端「设置→系统→显示→高级显示」截图**（会话画面内）：`screens\B_acceptance2_controlled_advanced_display_1920x1080_60Hz.png`（缩略副本 `logs\B_session_1920x1080_small.jpg`，同一张全屏副本 `screens\B_session_1920x1080_full.png`）。截图里被控端显示：显示器 24B1XH2；桌面分辨率 **1920 × 1080**；有源信号分辨率 1920 × 1080；刷新频率(Hz) **60.000 Hz**；选择刷新率下拉 **60.000 Hz**；画质浮层：分辨率 1920×1080、帧率 沿用设置（60 帧）、码率 沿用设置（自动）、HDR 关、色彩采样 4:2:0。

佐证（A 机主机日志，`logs\B_hostlog_tail_fpsrule.txt`）：
`[FPS-RULE] device={5a4ae058-e393-5593-8f46-7d02e0010631} requested=60 current=180 max=180 rule=2_above_current_within_max mode_change=1 effective_fps=60` → `Desktop resolution [1920x1080] … Display refresh rate [60Hz], Requested frame rate [60fps]`。说明：改分辨率时主机跳过规则①/④的与 current 比较，直接按 max 判分支（requested 60 ≤ max 180 → 走②分支 `mode_change=1`，把显示切到 1920×1080 下的 60Hz 档）；`rule` 名称与 `current=180` 按主机日志原样引用。
会话结束：A 机主机先 `Changing back the display modes to:` 还原，随后 `/displays` 回到 `2560×1440 refresh 180 max_fps 180`（`logs\B_after_session_displays.txt`）。会话进行中 A 机 `GET /displays` 返回 count=0（F2 已知缺陷，本版不修，仅记录，未拿它当读数借口）。

补充说明（基线偏差）：卡里说开工前 A 机设备偏好是 res 1920×1080 / fps 30 / bps 5 Mbps；实测复位前是 **res 沿用设置 / fps 自选「30 帧」/ bps 自选「5 Mbps」**（`logs\00_config_before_reset.json`），已按卡复位为全「沿用设置」（`logs\01_config_after_reset.json`）。任务 B 把 A 的 res 改成自选 1920×1080（fps、bps 保持沿用设置），即 `logs\B_after_status.json` 的 `pref.res=own/1920x1080`。收尾已再复位一次（见第六节）。

---

## 三、任务 C：验收 3（（最高x）随分辨率重算）— **未验证（环境无此屏）**

- 未验证原因：任务 A 已实测三台机器 4 块屏「每个宽高的最高刷新率全都一样」（A 机 H27T22C 24 组全 180；TC572 24B1XH2 19 组全 100；FROSTIX H27T22S 25 组全 180；FROSTIX 第二屏 26 组全 240）。不存在「同一被控端同一块屏上两个宽高的最高刷新率不同」的组合，因此无法在同一块屏上通过切分辨率读到两个不同的 `(最高x)`。
- 按卡二.5 与四.3：不凑数、不换屏硬编、不把没测到的写成通过；本项账上记 **「未验证（环境无此屏）」**，三台全量统计作为取证；数字一律按环境实际模式取值。
- 环境实际模式取值说明：本次实际能读到 `(最高x)` 的地方，数值都是该屏唯一的最高值，例如 TC572 上所有帧率选项文本均为「…（最高 100）」（`logs\D_I_menu_baseline.json`、`logs\trials\*\poll.jsonl` 里各轮 trigger 的 opts）；不是卡里举例的 60/240。
- 因此本卡无法给出「改前 (最高x)、改后 (最高x)、时间戳」三样重算证据，不伪造。

---

## 四、任务 D：验收 4（四条帧率规则逐条实测）— 全部在 TC572 上完成

### 4.1 为什么选 TC572 做被测机

- FROSTIX 本机主屏 180 Hz 使客户端把「240 帧」置灰（`fpsOver: f > 主窗所在屏刷新率`，S.hz=180），客户端最高只能选到 180 帧；而 FROSTIX 自己屏 max=180，没有「选的 > 该宽高最高」的档位。
- A 机 H27T22C max=180，同样没有可选 >180 的帧率档 → 规则③无处落点。
- TC572 的 24B1XH2 max=100，FROSTIX 客户端可选 120/144/165/180 帧（均 >100 且 ≤180），规则③可落点；规则②（当前 < 选的 ≤ 最高）在 TC572 模式表 {50,59,60,75,100} 与客户端帧率档 {30,60,90,120,144,165,180} 的交集里唯一可行是 **基线 50 → 选 60 帧**（80/90 不在屏模式表里，未用）。

### 4.2 读数与判定方法（本卡硬要求）

- **被控端刷新率**：会话画面里打开 TC572 的「设置 → 系统 → 屏幕 → 高级显示设置」窗口（`C:\sml_card8\ui2.ps1 place` 放在 (40,40) 1280×1000，窗口停在此页不关），每轮试验末尾 FROSTIX 全屏截图 `screens\D_<Id>.png`（缩略 `logs\D_<Id>_small.jpg`），直接读「桌面分辨率」「刷新频率(Hz)」「刷新率」。例：`logs\tc572_placed.png`（100.087 Hz）、`logs\tc572_at50.png`（50.000 Hz）。
- **交叉核对**：① 会话结束后立刻 FROSTIX → `node hostget.js 10.126.126.21 '/displays'` 的 `current_mode`（`logs\D_phaseA_after_end_displays.txt`、`logs\D_phaseB_after_end_displays.txt`、`logs\D_TC572_final_displays_100Hz.txt`）；② TC572 本机 `modewatch.ps1` 每 300 ms 调 Win32 `EnumDisplaySettings` 记录当前显示模式到 `logs\modewatch.csv`（2233 行），变化行抽成 `logs\modewatch_transitions.csv`。会话中 GET /displays 返回 count=0（F2），故会话中各轮以「会话画面内被控端截图 + modewatch」为准，会话结束再用 /displays 交叉核对。
- **主机规则判定**：TC572 主机日志 `C:\Program Files\SunMoonLink\config\sunshine.log` 的 `[FPS-RULE]`/`Desktop resolution` 行，摘录 `logs\phaseA_hostlog.txt`（阶段 A，基线 100 Hz，19:46:51~19:53:15）、`logs\phaseB_hostlog.txt`（阶段 B，基线 50 Hz，19:53:41~19:59:59）。
- **黑屏判定（200 ms 连续截屏法）**：FROSTIX 会话全屏 2560×1440，`scripts\cap.ps1` 每 200 ms `CopyFromScreen` 截取区域 (0,60)-(2560,1380)（去掉顶部 60 px 状态条区域），`LockBits` 采样 step=6 计算亮度统计：`mean_luma`、`frac_lt8/16/24/32`、`frac_ge48`，写入每轮的 `logs\trials\<Id>\cap.csv`。**判黑阈值：`mean_luma < 12`**（实测正常画面 mean≈26.0、frac_lt16≈0.59；黑屏帧 mean≈0.9~1.0、frac_lt16≈0.97，区分明显；TC572 设置页为深色主题，故把设置窗还原为左侧 1280×1000 窗口，右侧露蓝色壁纸，使正常画面 mean 回到 26）。每轮采 65 帧（13000 ms，200 ms 一帧）。黑屏次数 = 连续黑帧组成的段数（相邻黑帧间隔 >350 ms 算新一段）。
- 每轮流程（`scripts\trial.ps1`）：开始截屏 → 1.8 s 后在画质浮层对 `select[data-qpref="fps"]` 设值并派发 change（`poll_status.js --ms 13000 --at 1500` 同步 100 ms 轮询 client status，捕获 ready width/height/fps，记录 `trigger.js`、`menu_before/after.json`、`status_after.json`、`poll.jsonl`）→ 截图读数。

### 4.3 四条规则对照表（每行均含 选值 / 对方当前刷新率 / 该宽高最高 / 实测后被控端刷新率 / 黑屏次数 / 重复）

> 「实测后被控端刷新率」= 该轮结束时会话画面里被控端「高级显示设置」截图读数（Windows 对 100Hz 档显示为 100.087 Hz）；「黑屏次数」= 200 ms 采样里 mean_luma<12 的连续段数（括号内为该段黑帧数/总帧数、持续时长）。数字均按环境实际模式取值（100 / 50 / 60 等，不是 60/240）。

**规则①（选的 ≤ 对方当前 → 被控端刷新率读数不变、前后完全一致）**

| 试验 | 选值 | 对方当前刷新率 | 该宽高最高 | 实测后被控端刷新率 | 黑屏次数 | 会话 ready fps / 主机判定 |
|---|---|---|---|---|---|---|
| A2_rule1_60fps（阶段A，基线100） | 60 帧 | 100（100.087 Hz） | 100 | **100.087 Hz（不变）** | 1 段（24/65 帧，约 4.8 s） | ready fps=60；`requested=60 current=100 max=100 rule=1_at_or_below_current mode_change=0 effective_fps=60` |
| A4_rule1_90fps（阶段A，基线100） | 90 帧 | 100（100.087 Hz） | 100 | **100.087 Hz（不变）** | 1 段（24/65 帧，约 4.8 s） | ready fps=90；`requested=90 current=100 max=100 rule=1_at_or_below_current mode_change=0 effective_fps=90` |
| B6_rule1_30fps_at50（阶段B，基线50） | 30 帧 | 50（50.000 Hz） | 100 | **50.000 Hz（不变）** | 1 段（30/65 帧，约 6.0 s） | ready fps=30；`requested=30 current=50 max=100 rule=1_at_or_below_current mode_change=0 effective_fps=30` |
| B8_rule1_30fps_at50（阶段B，基线50） | 30 帧 | 50（50.000 Hz） | 100 | **50.000 Hz（不变）** | 1 段（29/65 帧，约 5.8 s） | ready fps=30；同上 rule=1 |
| B10_rule1_30fps_at50（阶段B，基线50） | 30 帧 | 50（50.000 Hz） | 100 | **50.000 Hz（不变）** | 1 段（30/65 帧，约 6.0 s） | ready fps=30；同上 rule=1 |

- 重复次数：**5 次干净重复**（A2、A4、B6、B8、B10；A 基线 100 两次 + B 基线 50 三次），均满足「被控端刷新率前后完全一致」。
- **但「画面全程不黑、黑屏次数 0」按实测不成立**：每轮都出现 **1 段黑屏**（黑底 + 中央提示框 + 画质浮层仍可见，见 `logs\D_PILOT_frames\f016_t3201.jpg`、`f030_t6001.jpg` 示例），持续约 4.8 s（100Hz 基线）或约 5.8–6.0 s（50Hz 基线），这是客户端每次改档 `QUALITY apply … via=remount` 重挂会话的过渡画面，与选值无关；**重挂过渡段之外额外黑帧 0 次**（ready 之后到 13 s 结束无任何 mean<12 的帧）。modewatch 显示阶段 A 全程 1920x1080@100 无任何变化；阶段 B 的 B6/B8/B10 期间 modewatch 也无变化（50 保持）。

**规则②（选的 > 对方当前、且 ≤ 该宽高最高 → 被控端刷新率变成所选值，宽高不变）**

| 试验 | 选值 | 对方当前刷新率 | 该宽高最高 | 实测后被控端刷新率 | 黑屏次数 | 会话 ready fps / 主机判定 |
|---|---|---|---|---|---|---|
| B1_rule2_60fps（阶段B，手动基线50） | 60 帧 | 50（50.000 Hz，物理手切，`tc572_at50.png`） | 100 | **60.000 Hz（=所选值，分辨率仍 1920×1080）** | 1 段（31/65 帧，约 6.2 s） | ready fps=60；`requested=60 current=50 max=100 rule=2_above_current_within_max mode_change=1 effective_fps=60`；`Desktop refresh rate [60Hz]`；modewatch 19:54:21.504 → 60 |
| B7_rule2_60fps_clean（手动先切回50） | 60 帧 | 50（50.000 Hz） | 100 | **60.000 Hz（=所选值）** | 1 段（31/65 帧，约 6.2 s） | ready fps=60；`requested=60 current=50 max=100 rule=2… mode_change=1 effective_fps=60`；modewatch 19:57:47.249 → 60 |
| B9_rule2_60fps_clean（手动先切回50） | 60 帧 | 50（50.000 Hz） | 100 | **60.000 Hz（=所选值）** | 1 段（31/65 帧，约 6.2 s） | ready fps=60；同上 rule=2；modewatch 19:58:48.946 → 60 |

- 重复次数：**3 次干净重复**（B1、B7、B9，进入触发前物理刷新率都是手动设的 50 Hz，由 modewatch 的独立变化行佐证）。截图见 `screens\D_B1_rule2_60fps.png`、`D_B7_rule2_60fps_clean.png`、`D_B9_rule2_60fps_clean.png`。
- 补充（不计入干净重复）：B3、B5 也命中 `rule=2_above_current_within_max mode_change=1 effective_fps=60`、截图为 60.000 Hz（黑 1 段 32/65≈6.4 s、31/65≈6.2 s）；但进入前物理刷新率是上一轮②留在 60 Hz 的残留，重挂时主机先 `Changing back the display modes to:` 还原到基线 50（modewatch 19:54:51.048、19:55:30.540 → 50）再按②切回 60，故只作补充存证、不算干净重复。
- 说明：②会把显示模式推向所选值；会话结束时主机把显示模式还原到会话开始时的基线（关闭 tab3 后 modewatch `/displays` 均回到 50，见 `logs\D_phaseB_after_end_displays.txt`）。

**规则③（选的 > 该宽高最高 → 被控端仍为该宽高最高值，客户端显示所选值且 (最高x) 正确；两端对照）**

| 试验 | 选值 | 对方当前刷新率 | 该宽高最高 | 实测后被控端刷新率 | 黑屏次数 | 客户端读数（对照） / 主机判定 |
|---|---|---|---|---|---|---|
| A6_rule3_120fps（阶段A，基线100） | 120 帧 | 100（100.087 Hz） | 100 | **100.087 Hz（=该宽高最高档 100Hz，不是 120）**；宽高 1920×1080 不变 | 1 段（24/65 帧，约 4.8 s） | 菜单浮层「**120 帧（最高 100）**」，status_after fps=**120**（所选值），pref fps=own/120 帧；主机 `requested=120 current=100 max=100 rule=3_above_display_max mode_change=0 effective_fps=100`，`Desktop refresh rate [100.087Hz], Requested frame rate [100fps]` |
| A7_rule3_144fps | 144 帧 | 100（100.087 Hz） | 100 | **100.087 Hz（最高档，不是 144）** | 1 段（24/65 帧，约 4.8 s） | 浮层「**144 帧（最高 100）**」，status fps=**144**；主机 `requested=144 current=100 max=100 rule=3_above_display_max mode_change=0 effective_fps=100`，Desktop refresh 100.087Hz / Requested 100fps |
| A8_rule3_180fps | 180 帧 | 100（100.087 Hz） | 100 | **100.087 Hz（最高档，不是 180）** | 1 段（23/65 帧，约 4.6 s） | 浮层「**180 帧（最高 100）**」，status fps=**180**；主机 `requested=180 … rule=3_above_display_max mode_change=0 effective_fps=100`，Desktop refresh 100.087Hz / Requested 100fps |

- 重复次数：**3 次**（A6、A7、A8），每次均满足：被控端停在 1920×1080@100Hz 档（不是所选值），客户端显示所选值（120/144/180）且「(最高 100)」正确。主机日志另有第二行 `[FPS-RULE] requested=120 display_max=100 rule=3_above_display_max mode_change=0 effective_fps=100`（编码器侧打印）仅作佐证。
- 交叉核对：阶段 A 会话结束后立刻 `/displays`：`current_mode {1920,1080,refresh_hz:100,max_fps:100}`（`logs\D_phaseA_after_end_displays.txt`）；modewatch 阶段 A 19:48:36~19:53:40 全程 1920x1080@100 无变化；会话结束主机日志 `Changing back the display modes to:` 后仍 100。

**规则④（跟随被控端 → 被控端刷新率零变化、前后完全一致）**

| 试验 | 选值 | 对方当前刷新率 | 该宽高最高 | 实测后被控端刷新率 | 黑屏次数 | 会话 ready fps / 主机判定 |
|---|---|---|---|---|---|---|
| A1_rule4_followhost（阶段A，30帧→跟随被控端） | 跟随被控端 | 100（100.087 Hz） | 100 | **100.087 Hz（不变）** | 1 段（24/65 帧，约 4.8 s） | 浮层「跟随被控端（最高 100）」，ready fps=100；`requested=100 current=100 max=100 rule=4_equal_current_follow_host mode_change=0 effective_fps=100` |
| A3_rule4_followhost（60帧→跟随被控端） | 跟随被控端 | 100（100.087 Hz） | 100 | **100.087 Hz（不变）** | 1 段（24/65 帧，约 4.8 s） | ready fps=100；同上 rule=4 |
| A5_rule4_followhost（90帧→跟随被控端） | 跟随被控端 | 100（100.087 Hz） | 100 | **100.087 Hz（不变）** | 1 段（24/65 帧，约 4.8 s） | ready fps=100；同上 rule=4 |
| A9_extra_rule4_followhost（180帧→跟随被控端，后关闭会话） | 跟随被控端 | 100（100.087 Hz） | 100 | **100.087 Hz（不变）** | 1 段（24/65 帧，约 4.8 s） | ready fps=100；主机 19:53:15.328 `requested=100 current=100 max=100 rule=4… mode_change=0 effective_fps=100` |

- 重复次数：**4 次**（A1、A3、A5、A9，均 ≥3）。被控端刷新率零变化、前后完全一致成立（modewatch 全程 100；主机 `mode_change=0`）。
- **但「黑屏次数 0」按实测不成立**：与①相同，每轮改档都触发一次 remount 重挂，出现 1 段约 4.8 s 的重挂黑屏过渡（24/65 帧）；重挂段之外额外黑帧 0 次。
- 补充：阶段 B 会话起始挂载（跟随被控端解析到 50）也有一次 ④：主机 19:54:01.733 `requested=50 current=50 max=100 rule=4_equal_current_follow_host mode_change=0 effective_fps=50`，会话 ready fps=50，`Desktop refresh rate [50Hz]`；不是改档试验，仅作 50Hz 下的 ④ 记录。

### 4.4 规则结论汇总（如实）

| 规则 | 被控端刷新率行为 | 黑屏（200 ms 连续截屏，mean<12） | 重复 | 本卡判读 |
|---|---|---|---|---|
| ① 选的 ≤ 当前 | 前后完全一致，被控端刷新率不变 ✓ | **每轮 1 段**（约 4.8–6.0 s，remount 过渡），段外 0 次 | 5 次 | 刷新率不变通过；「画面全程不黑/黑屏 0 次」**不通过**（1 段重挂过渡） |
| ② 当前 < 选的 ≤ 最高 | 变成所选值 60 Hz、宽高不变 ✓ | 每轮 1 段（约 6.2 s，remount 过渡） | 3 次 | 通过（黑屏如实记 1 段） |
| ③ 选的 > 最高 | 被控端仍为最高档 100 Hz（100.087 Hz），客户端显示所选值且「(最高 100)」正确 ✓ | 每轮 1 段（约 4.6–4.8 s） | 3 次 | 通过（黑屏如实记 1 段） |
| ④ 跟随被控端 | 前后完全一致、零变化 ✓ | **每轮 1 段**（约 4.8 s，remount 过渡），段外 0 次 | 4 次 | 刷新率零变化通过；「黑屏 0 次」**不通过**（1 段重挂过渡） |

- 机制说明：本版客户端任何画质档位改动（分辨率/帧率/码率）都走 `QUALITY apply … via=remount`：旧串流进程退出 → 重挂 → 新进程起来并 ready，中间是黑底 + 中央提示框的过渡画面，因此「改档必然有 1 段黑屏过渡」，与四条规则的选值无关。①/④ 的「全程不黑、0 次」预期与实测不符，这里只如实记录，未修改代码、未把它写成通过。
- 每轮明细（含 触发前值/触发值/界面选项文本/ready fps/pref/黑帧数/起止/时长）见 `logs\D_trials_summary.csv`；每轮原始数据在 `logs\trials\<Id>\`（`trigger.js`、`menu_before.json`、`menu_after.json`、`poll.jsonl`、`status_after.json`、`cap.csv`、`cap.out`、`frames\`）。

---

## 五、已知缺陷记录（只记不修）

- F2：会话进行中 `GET /displays` 返回 `count=0`（A 会话任务 B 中实测；TC572 会话中同样以截图 + modewatch 代替）。本版不修，未拿它当读数借口。

---

## 六、收尾（三条全部完成）

1. **DSR/VSR**：全程未开启（任务 A 就已判定无落点、任务 C 不做），无需关闭。FROSTIX 两块屏保持原生 2560×1440@180（DISPLAY1）与 2560×1600@240（DISPLAY2），见 `logs\A_to_FROSTIX_displays.txt`。
2. **A 机设备偏好复位**：A（`dev_1798704562356_1`）的 res / fps / bps 全部复位为 **「沿用设置」**（res 不再自选 1920×1080，fps、bps 沿用设置）。做法：关闭客户端 → 改 `%APPDATA%\SunMoonLink\config.json` → 重启客户端 `SunMoonLink.exe --remote-debugging-port=9333`（客户端运行中改文件会被内存旧值覆盖回去，故必须重启）；重启后通过 CDP 读 `prefOf('dev_1798704562356_1')` 确认 `res: inherit / fps: inherit / bps: inherit`。快照：`logs\03_config_before_final_reset.json`（复位前：A res own 1920x1080、fps inherit、bps inherit）→ `logs\04_config_after_final_reset.json`（复位后全 inherit）。同时把 I（`dev_1798704437590_1`）被本轮测试留下的 `fps own 30 帧` 也复位为沿用设置（卡未要求，属清理测试残留）。
3. **TC572 显示恢复**：被任务 D 手动切到 50Hz 的 24B1XH2 已手动恢复为 **1920×1080@100Hz**（Windows 高级显示设置显示 100.087 Hz）：`logs\tc572_restored100.png`（同文件存 `screens\D_TC572_restored_100Hz.png`）；FROSTIX 侧 `/displays`：`current_mode {width:1920,height:1080,refresh_hz:100,max_fps:100}`（`logs\D_TC572_final_displays_100Hz.txt`）；modewatch 末行 20:00:21.853 `1920x1080@100`，随后已停（写 `C:\sml_card8\stopwatch.flag`，进程已退出）；TC572 上临时 HTTP 服务已停、A 机临时 `serve.js` 已停、FROSTIX 临时接收端已停。
4. **三台主机 exe / 服务 / 47984 收尾复核**：

| 机器 | exe 大小 | SHA256 | 服务 | 47984 监听（pid） |
|---|---|---|---|---|
| FROSTIX | 311,932,678 | 6BE62EB9440250032E809F50978C017260A69F4E5F840D40943D7EB33F98FD12 | SunshineService Running | 0.0.0.0:47984（27892） |
| A 机 PC-20260803HECV | 311,932,678 | 6BE62EB9440250032E809F50978C017260A69F4E5F840D40943D7EB33F98FD12 | SunshineService Running | 0.0.0.0:47984（1756） |
| TC572 | 311,932,678 | 6BE62EB9440250032E809F50978C017260A69F4E5F840D40943D7EB33F98FD12 | SunshineService Running | 0.0.0.0:47984（8160） |

- A 机 `/displays` 收尾为原生 `2560×1440 refresh 180 max_fps 180`（任务 B 的分辨率改动已随会话结束还原）。
- 安装包复核：223,191,684 B，SHA256 `E9AD2FB50B5EF7FDC2B1BC783AD31EAC6946505813E8AB5A5012300D3C684622`（与开工一致）。
- 源码状态：`git log -1` 仍为 `c8b3fdd`；`git status` 除既有子模块 `core/third_party/moonlight-common-c` 与 `docs\0.12-evidence\` 证据外无源码改动；未改代码、未重打包、未修 F2。

---

## 七、账上口径与确认

- 验收 2（会话内按宽高显式下发）：**通过**（任务 B，三条读数齐全）。
- 验收 3（（最高x）随分辨率重算）：**未验证（环境无此屏）**，记账并附三台全量统计；不是通过。
- 验收 4（四条帧率规则）：②、③ 通过（黑屏如实记 1 段/轮）；①、④ 的「被控端刷新率不变/零变化」通过，但卡面要求的「画面全程不黑、黑屏次数 0」按 200 ms 连续截屏实测**不通过**（每轮改档均有 1 段约 4.6–6.4 s 的客户端 remount 重挂黑屏过渡，段外 0 次），如实上报，未写成通过。
- 「全部显示器（一路覆盖全部屏）」：本卡未测、结论未采用该形态；账上仍为「不适用（产品无此形态）」。
- 本卡未改代码、未重打包、未修 F2 或其它缺陷；没有把没测到的项写成通过。

---

## 八、证据目录索引（`docs\0.12-evidence\card8\`）

- `README.md`：本文件。
- `screens\`：
  - 任务 B：`B_acceptance2_controlled_advanced_display_1920x1080_60Hz.png`（= `B_session_1920x1080_full.png`）。
  - 任务 D 阶段 A（TC572 基线 100）：`D_A1_rule4_followhost.png`、`D_A2_rule1_60fps.png`、`D_A3_rule4_followhost.png`、`D_A4_rule1_90fps.png`、`D_A5_rule4_followhost.png`、`D_A6_rule3_120fps.png`、`D_A7_rule3_144fps.png`、`D_A8_rule3_180fps.png`、`D_A9_extra_rule4_followhost.png`。
  - 任务 D 阶段 B（TC572 基线 50）：`D_B1_rule2_60fps.png`、`D_B2_rule1_30fps.png`、`D_B3_rule2_60fps.png`、`D_B4_rule1_30fps.png`、`D_B5_rule2_60fps.png`、`D_B6_rule1_30fps_at50.png`、`D_B7_rule2_60fps_clean.png`、`D_B8_rule1_30fps_at50.png`、`D_B9_rule2_60fps_clean.png`、`D_B10_rule1_30fps_at50.png`（每张均为 FROSTIX 全屏会话截图：画面左侧为被控端高级显示设置读数、顶部中央为画质浮层）。
  - 收尾：`D_TC572_restored_100Hz.png`。
- `logs\`：
  - 任务 A：`A_self_display_modes_H27T22C.txt`、`TC572_display_modes_24B1XH2.txt`、`A_to_FROSTIX_display1_modes.txt`、`A_to_FROSTIX_display2_modes.txt`、`A_self_displays.txt`、`A_to_FROSTIX_displays.txt`、`A_findings_summary.txt`。
  - 任务 B：`B_before_status.json`、`B_poll.jsonl`、`B_after_status.json`、`B_applog_new.txt`、`B_hostlog_tail_fpsrule.txt`、`B_after_session_displays.txt`、`B_session_1920x1080_small.jpg`、`00_config_before_reset.json`、`01_config_after_reset.json`、`02_menu_initial_session2560x1440.json`、`shot_fullscreen*.png/jpg`（任务B前 2560×1440 界面基线）。
  - 任务 D：`D_trials_summary.csv`、`trials\<Id>\*`（含 `frames\` 每轮 65 张 360 宽抽样帧）、`D_<Id>_small.jpg`、`D_PILOT*`（试点，未计表）、`D_I_menu_baseline.json`、`D_I_start_result.json`、`D_phaseB_start_result.json`、`D_phaseA_after_end_displays.txt`、`D_phaseB_baseline_displays.txt`、`D_phaseB_after_end_displays.txt`、`D_TC572_final_displays_100Hz.txt`、`phaseA_hostlog.txt`、`phaseB_hostlog.txt`、`modewatch.csv`、`modewatch_transitions.csv`、`tc572_placed.png`、`tc572_at50.png`、`tc572_restored100.png`、`D_PILOT_frames\f016_t3201.jpg`/`f030_t6001.jpg`（重挂黑屏帧示例）。
  - 收尾：`03_config_before_final_reset.json`、`04_config_after_final_reset.json`。
- `scripts\`：`f3lib.js`、`cdp_eval.js`、`poll_status.js`、`trial.ps1`、`cap.ps1`、`shrink.ps1`、`ui.ps1`、`hostget.js`、`disp.ps1`、`expr_*.js`、`close_tab3.js`、`recv_server.js`、`serve_dist.js` 等本次使用的取证/驱动脚本（不属产品代码，未合入源码）。

**一句话确认：本次只做了测试与取证，没改代码、没重打包，也没把未测项写成通过。**
