# SunMoonLink 0.6-E 补验证据（0.6-B1 遗留两条：a2 首击点击计数、d2 360° 转身）

> 性质：**发布后补验**，只测不改产品代码。基线：仓库 `D:\dev\SunMoonLink`，分支 `main`，HEAD `d5c3f6d`（`d5c3f6dbe02dd578b27ad3f42b739d424d61d6d0`），子模块 `core/third_party/moonlight-common-c` 的 gitlink `f007641bd148a0d2f3b611178f4f606facb9156b`（工作区显示 `m` 属设计内状态，未提交）。`package.json` 未改（`version` 仍为 `0.6.3-beta.1`），未重出包，未动 tag 与 Release，未改主机程序与配置（未动 `apps.json`）。
> 日期：2026-12-29（UTC+8）。客户端：FROSTIX（RTX 4060，2560x1440 主屏）；被控端：A 机 PC-20260803HECV（Administrator 已提权，High Mandatory Level，0.6.3-beta.1 主机，屏幕 2560x1440）。
> **口径声明**：本卡 d2 采用**等效判据**（锁定态大位移连续性与累计误差），**不是 FPS 游戏内实跑**，不得写成「游戏内实测通过」。

## 一、前置事实（只读）

1. core 侧观测点（只读核对）：智能档决策行 `[输入][智能] decision=... reason=... fallback=... full=... cursorIn=... locked=... focused=... app=... clicked=...`（`core/src/sml_input.cpp` LogSmart/EvalSmart，约 899-975 行）；主机光标通道行 `[输入][主机光标]`（`UpdateHostCursorState`，约 785-854 行）。
2. 首击转发链路：画面内左键按下经 `EmitPageClick`（`sml_input.cpp` 约 866-872 行）转给页面，页面 `pointerdown` → `renderer.lock`。0.6-B1 已用客户端记账证明首击被吞、不向被控端多送一次点击；本卡用被控端侧独立计数（`WH_MOUSE_LL` 低级钩子）复核。
3. 被控端 A 机：PC-20260803HECV，Administrator 已提权，本期安装 0.6.3-beta.1 主机（`C:\Program Files\SunMoonLink\Sunshine.exe`，313,322,537 B，mtime 2026-12-29 13:29:00）。取证只用外部观测进程，未改主机程序、未改主机配置。
4. 0.6.3-beta.1 的实际鼠标语义（0.6.2-D1/D2 返工后）：`使用主控端鼠标`＝`mouseMode=client` 行为 `absolute-unlocked`；`使用被控端鼠标`＝`mouseMode=host` 行为 `absolute-locked`；`智能` 在桌面应用（`app=desktop`）默认 `decision=absolute reason=desktop_default_absolute`。0.6.2-D2 已撤掉 Esc 与 Z 的解锁职能、改为专用释放键 Ctrl+Alt+Enter，**Z 现在只是普通转发键，不存在 `Ctrl+Alt+Shift+Z` 锁定热键，也不存在 `decision=relative reason=locked_keep_relative`**。这一点直接决定 d2 的判定（见下）。

## 二、三态总账

| 项 | 内容 | 结论 | 关键读数 | 证据 |
|---|---|---|---|---|
| a | 计数脚本可复跑 | **通过** | 脚本自检：12 s 窗口注入 3 次本地左键 → 记到 3 对 `LDOWN/LUP`（flags=0x1）；`host_cursor_trace.ps1` 110 s 采到 11,000 样本（间隔 10 ms，最大采样间隔 11 ms） | `scripts/mouse_click_counter.ps1`、`scripts/host_cursor_trace.ps1`、`logs/script_selftest_clicks.csv`、`logs/script_selftest_clicks.out`、`logs/a_host_env.txt` |
| b | a2 首击（失焦客户端画面内点一下，主机计数应为 0） | **通过** | 客户端失焦（记事本为前台），真实点击画面内 (1280,763)，客户端进入捕获/锁定；主机独立计数 **0**（`# END seq=0 elapsed_ms=85004`）；客户端日志 `按键 0 / 原始 down 5 / 拒:前台 5` | `logs/a2_first_click.csv`、`logs/a2_first_click.out`、`logs/a2_first_click_core_excerpt.txt`、`screens/a2_first_click_before.png`、`screens/a2_first_click_after.png` |
| c | a2 连点（画面有焦点，画面内连点 5 次，主机计数应为 5） | **通过** | 主机独立计数 **5 次左键按下 + 5 次抬起**，落点均为 (1282,721)，时间 14:48:34.127–14:48:36.373（间隔约 0.53–0.55 s）；客户端 `按键 5 / 原始 down 10 / 拒:前台 5` | `logs/a2_5click.csv`、`logs/a2_5click.out`、`logs/a2_5click_core_excerpt.txt`、`screens/a2_5click_after.png` |
| d | d2 大位移（卡面：使用主控端鼠标→智能→Ctrl+Alt+Shift+Z 锁定，`decision=relative reason=locked_keep_relative`，1080x1920 画面内来回 10 次） | **未验证（卡面前提不成立）** | 按卡操作后实测：client 档 `absolute-unlocked`、智能档 `decision=absolute reason=desktop_default_absolute`、Ctrl+Alt+Shift+Z 被当普通按键转发（键盘转发 2→10 次），**没有出现锁定、也没有相对模式**；实际主机屏幕为 2560x1440、画面区 1200x672（非 1080x1920） | `logs/d2_mode_switch_core_excerpt.txt`、`logs/client_core_input_lines.txt`、`screens/d2_smart_after_ctrl_alt_shift_z.png` |
| d-旁证 | 唯一可达锁定态（host 档 `absolute-locked`）下的大位移采样（**旁证，不计入 d 判据通过**） | 旁证数据完整 | 20 段单程（10 个来回，1↔2552）；最大回弹 **0 px**（>2 px 回弹 0 次）；非单调样本 0；最大单样本步进 20 px；y 恒为 721；x 范围 1..2552（屏宽 2560，不越界）；端点停顿 50–250 ms；全程 VSTAT `err=0 lost=0`、无冻结，核心 `错误 0` | `logs/d2_host_trace.csv`、`logs/d2_host_trace_stats.txt`、`logs/d2_supplement_sweep_commands.txt`、`logs/d2_host_lock_core_excerpt.txt`、`logs/d2_sweep_core_summary.txt`、`logs/d2_sweep_vstat.txt`、`screens/d2_supplement_locked_mid_sweep.png` |
| e | 三态写入本 README 并更新 `docs/0.6-大版本总账.md` | **通过** | 本文件；总账第四节对应条目已按实测改写并注明判据口径；文末追加「十、发布后补验（晚于 v0.6.3-beta.1）」 | 本文件、`docs/0.6-大版本总账.md` |

## 三、逐项说明

### a. 计数脚本可复跑（通过）

- 取证脚本（随证据目录入库，不进产品源码树/打包链）：
  - `scripts/mouse_click_counter.ps1`：`Add-Type` 写 `WH_MOUSE_LL` 低级鼠标钩子，只记录左键按下/抬起与时间戳，CSV 列 `seq,timestamp,elapsed_ms,event,x,y,flags`，支持 `-OutFile`、`-DurationSec`、`-ReadyFile`（固定时长或 Ctrl+C 结束）。`flags=0x1` 为本地注入事件，`0x0` 为远端/硬件路径事件。
  - `scripts/host_cursor_trace.ps1`：`GetCursorPos` 轮询（默认 10 ms），CSV 列 `elapsed_ms,timestamp,x,y`，支持 `-DurationSec`、`-IntervalMs`、`-ChangeOnly`、`-ReadyFile`。
  - `scripts/input_client.ps1`（真实 OS 指针输入 `SendInput`：`-MoveTo/-Steps/-IntervalMs/-Click/-ClickCount/-ClickIntervalMs`）、`scripts/send_keys.ps1`（`keybd_event` 带扫描码）、`scripts/shot.ps1`（系统级抓屏）、`scripts/cdp.js`、`scripts/ui_click.js`（CDP 取证辅助）。
- A 机提权：`Administrator`，`Mandatory Label\High Mandatory Level`，Windows 11 专业工作站版 10.0.22631，pwsh 7.6.4，主屏 2560x1440；详见 `logs/a_host_env.txt`（含各脚本 SHA256）。
- 启动命令（A 机，PowerShell 7，`$pwsh=(Get-Command pwsh).Source`）：
  - `pwsh -NoProfile -File C:\SML-0.6E\scripts\mouse_click_counter.ps1 -OutFile C:\SML-0.6E\logs\<name>.csv -DurationSec 85 -ReadyFile C:\SML-0.6E\logs\<name>.ready`（实测用隐藏 `Start-Process` 启动并重定向 stdout/stderr；`-DurationSec 0` 可一直跑到 Ctrl+C）。
  - `pwsh -NoProfile -File C:\SML-0.6E\scripts\host_cursor_trace.ps1 -OutFile C:\SML-0.6E\logs\d2_host_trace.csv -DurationSec 110 -IntervalMs 10 -ReadyFile C:\SML-0.6E\logs\d2_host_trace.ready`
- 输出样例：`logs/script_selftest_clicks.csv`（3 对 `LDOWN/LUP`，落点 (1000,1100)，`flags=0x1`，`# END seq=6 elapsed_ms=12003`）；`logs/a2_first_click.csv`（`# END seq=0 elapsed_ms=85004`）；`logs/a2_5click.csv`（5 对 `LDOWN/LUP`，`flags=0x0`，`# END seq=10 elapsed_ms=95003`）；`logs/d2_host_trace.csv`（11,000 行，`# END samples=11000 written=11000 elapsed_ms=110000`）。
- 可复跑性：同一条启动命令先后跑出 12 s 自检、85 s 首击窗口、95 s 连点窗口、110 s 轨迹采样，均正常结束并落盘；期间环境切换（FROSTIX↔A 机约 20–25 s/程）不影响窗口存活（脚本放 `C:\SML-0.6E\scripts`，备份 `D:\SML-0.6E\scripts`）。

### b. a2 首击（通过）

- 现场布置：客户端窗口 (680,293) 1200x806，画面区屏幕坐标 (680,427)-(1880,1099)；先把记事本移到左上角并设为前台，再最小化豆包主窗，确认 SunMoonLink 窗口露出且未聚焦（`screens/a2_first_click_before.png`：记事本在前台，SunMoonLink 在后；点击落点 (1280,763) 在画面区内、记事本下方）。
- 计数窗口：A 机 14:46:45.6–14:48:10.6（A 机时钟）启动 `mouse_click_counter.ps1 -DurationSec 85`（pid 10664），`ReadyFile` 就绪后切到 FROSTIX。
- 操作：FROSTIX 14:47:12.348 用 `input_client.ps1 -MoveTo '1280,763' -Steps 1 -Click -ClickCount 1` 发一次真实左键点击。
- 主机侧读数：`logs/a2_first_click.csv` 只有表头，`# END seq=0 elapsed_ms=85004`；`logs/a2_first_click.out`：`HOOK_REMOVED events=0`。**主机计数 0**（符合期望）。
- 客户端核心日志（`logs/a2_first_click_core_excerpt.txt`，行号为 `%APPDATA%\SunMoonLink\logs\core-tab1-20261229.log` 行号）：
  - `2173: [ 315.489] I input: 进入捕获 原因=被控端档进入即捕获 行为=absolute-locked ...`
  - `2175: [ 315.513] I input: 进入锁定 裁剪=680,427 1200x672 ... 1280,763`
  - `2181: [ 315.700] I [输入] 绝对模式 | ... | 按键 0 / 滚轮 0 | 错误 0 | 原始 down 5 / up 5 / 补释放 1 | 拒:前台 5 / 界外 1 | 键盘 2 ...`
  - 该 5 秒窗口客户端把原始按下全部记在 `拒:前台`（按键转发为 0）；主机独立计数同样为 0，两者一致证明首击未向被控端发送点击。
- 截图：`screens/a2_first_click_before.png`（失焦前状态）、`screens/a2_first_click_after.png`（点击后客户端窗口已在前台并显示串流画面）。
- 说明：此前 14:45:25 有一次无效尝试（豆包窗口覆盖在客户端上方，点击落在豆包上，客户端日志 `原始 down 1 / 拒:前台 1`，主机计数 0 但属无效布置），已作废；上表为排除遮挡后的正式测试。两台机器时钟存在约 12–13 s 偏差，读数按事件对应而非时间戳对齐。

### c. a2 连点（通过）

- 前提：首击已使客户端窗口激活并进入 host 档锁定；发连点前确认前台窗口为 SunMoonLink（`fg=10031852 title=SunMoonLink`，光标 (1280,763)，左右键 `GetAsyncKeyState=0`）。
- 计数窗口：A 机 14:48:16–14:49:51 启动 `mouse_click_counter.ps1 -DurationSec 95`（pid 6064）。
- 操作：FROSTIX 14:48:47.652–14:48:50.246 用 `input_client.ps1 -MoveTo '1280,763' -Steps 1 -Click -ClickCount 5 -ClickIntervalMs 500` 连点 5 次。
- 主机侧读数（`logs/a2_5click.csv`）：5 条 `LDOWN` + 5 条 `LUP`，共 10 条事件，落点均为 (1282,721)，时间 14:48:34.127–14:48:36.373（相邻 LDOWN 间隔 547/547/547/547 ms）；`HOOK_REMOVED events=10`。**主机计数 5**（符合期望）。
- 客户端核心日志（`logs/a2_5click_core_excerpt.txt`）：
  - `2798: [ 410.702] ... 按键 3 / 滚轮 0 ... 原始 down 8 / up 8 ... 拒:前台 5 / 界外 1`
  - `2832: [ 415.700] ... 按键 5 / 滚轮 0 ... 原始 down 10 / up 10 ... 拒:前台 5 / 界外 1`
  - `2862: [ 420.700] ... 按键 5 / 滚轮 0 ... 原始 down 10 / up 10 ... 拒:前台 5 / 界外 1`
  - `2788: [ 409.149] I input: 已发一次绝对位置对齐 1282,721`。连点后 `按键` 由 0→5，`拒:前台` 保持 5 不变，与主机 5 次完全对上。
- 截图：`screens/a2_5click_after.png`（客户端窗口显示被控端画面；被控端桌面画面出现点击后的窗口变化，旁证点击已到达主机桌面；主机程序与配置未改）。

### d. d2 大位移（未验证：卡面前提不成立；附 host 档锁定旁证）

**按卡流程实跑与观测**：

1. 切「使用主控端鼠标」：`logs/d2_mode_switch_core_excerpt.txt`
   - `4247: [ 630.297] I [输入][模式] mouseMode=client 行为=absolute-unlocked（切换即生效，不重连）`
   - `4246: 退出锁定（切到使用主控端鼠标档（绝对不锁））`
2. 切「智能」档：
   - `4308: [ 638.641] I [输入][模式] mouseMode=smart 行为=absolute-unlocked（切换即生效，不重连）`
   - `4309: [输入][智能] decision=absolute mapping=absolute-unlocked reason=desktop_default_absolute fallback=0 full=0 rect=2,0,1195,672 cursorIn=0 locked=0 focused=1 app=desktop clicked=0`
3. 发送 `Ctrl+Alt+Shift+Z`（`send_keys.ps1`，真实键盘事件）：
   - `4356: [ 645.701] ... 键盘 10 | ...`；`4357: [ 645.701] I [输入] 键盘 | 转发 10 次 | ... 最后 VK 0x11 mods=0x00`（由 2 次增至 10 次：Ctrl/Alt/Shift/Z 四键按下+抬起各 1 次全部按普通键转发）。
   - 未出现任何锁定/退出锁定日志，`[输入][智能]` 仍为 `decision=absolute`，全日志检索不到 `decision=relative` 或 `reason=locked_keep_relative`（唯一一条 `[输入][智能]` 见 `logs/client_core_input_lines.txt`）。
4. 画面规格不符：卡面写「1080x1920 画面内」，实测被控端屏幕为 **2560x1440**，客户端窗口 1200x806、画面区 1200x672（`rect=2,0,1195,672`）；无 1080x1920 画布可测。
5. 结论：**未验证**——卡面要求的「智能档 + Ctrl+Alt+Shift+Z 显式锁定 + `decision=relative reason=locked_keep_relative`」在 0.6.3-beta.1 上不存在（0.6.2-D2 已撤 Z 键职能并改专用释放键 Ctrl+Alt+Enter；0.6.2-D1 已把三档语义改为 client=absolute-unlocked / host=absolute-locked / smart 桌面默认绝对）。按卡「任一项不达标：只记录现象与日志，不改代码，收尾报回」执行，未改任何代码。截图：`screens/d2_smart_after_ctrl_alt_shift_z.png`。

**旁证（host 档 `absolute-locked`，唯一可达锁定态；不作为 d2 判据通过，也不是 FPS 游戏内实跑）**：

- 切回「使用被控端鼠标」档后锁定建立：`logs/d2_host_lock_core_excerpt.txt`
  - `4676: [ 695.987] I [输入][模式] mouseMode=host 行为=absolute-locked（切换即生效，不重连）`
  - `4679: [ 696.006] I input: 进入锁定 裁剪=680,427 1200x672 ... 1280,763`
- A 机 14:53:13.5–14:55:03.5 运行 `host_cursor_trace.ps1 -DurationSec 110 -IntervalMs 10`（11,000 样本，`# END samples=11000 written=11000 elapsed_ms=110000`）。
- FROSTIX 在锁定态下以 `input_client.ps1 -MoveTo` 在画面区内做 20 段横向单程扫动（从 x=682 到 x=1878 再返回，每次 240 步，10 个来回，命令与回显见 `logs/d2_supplement_sweep_commands.txt`，14:53:43.9–14:55:01.4）。
- 轨迹统计（`logs/d2_host_trace_stats.txt`，基于 `logs/d2_host_trace.csv` 的 elapsed_ms 18104–94145 区间）：
  - 检测到 **20 段单程**（右 10 段 / 左 10 段，正好 10 个来回），每段均从 1 到 2552 或从 2552 到 1，净跨度 2551 px，未丢步；
  - 最大回弹 **0 px**（相对行进方向当前极值的最大回退，阈值 >2 px 为 0 次）；非单调样本 0；
  - 最大单样本步进 20 px；y 恒为 721（全程锁定在水平线上）；x 范围 1..2552，处于 2560x1440 屏幕有效范围 0..2559 内，**不越界**；转折点停顿 50–250 ms（每段 50–90 ms，中途截图那次 250 ms），最终停在 x=1 并保持约 15.9 s；
  - 采样最大间隔 11 ms。
- 客户端侧日志（`logs/d2_sweep_core_summary.txt`）：`错误 0`、`采样 93/s`、`位置 63/s`、`累计绝对发送` 从 87 增至 4885；端点读数 `落点 2552,721`（`光标=1878,763`）与 `落点 1,721`（`光标=682,763`），与主机轨迹端点 2552 / 1 完全一致；`[输入] 相对模式 锁定=是 | 包 0 | 累计 0,0 px` 说明该锁定态走的是**绝对**模式（不是相对模式，也与 d2 卡面要求的 relative 不同）。
- 同会话 VSTAT（`logs/d2_sweep_vstat.txt`，9 条）：`err=0 lost=0`，`解码=显示`（无丢帧），帧率约 58.7–59.6 fps，无冻结。
- 以上旁证仅说明现行 `host/absolute-locked` 锁定态下大位移轨迹连续、无 >2 px 回弹、边界停住不越界、10 个来回无丢步、VSTAT 无冻结；**不改变 d2 的「未验证（卡面前提不成立）」结论**。

## 四、取证方式与偏差说明

- 真实 OS 输入：客户端点击用 `SendInput` 绝对移动 + 左右键按下/抬起（`input_client.ps1`），组合键用 `keybd_event` 带扫描码（`send_keys.ps1`）；A 机计数用系统低级鼠标钩子 `WH_MOUSE_LL`，轨迹用 `GetCursorPos` 10 ms 轮询，均为外部只读观测。
- 档位切换：串流窗口把菜单放到独立置顶菜单窗，CDP 坐标点击无法命中该独立窗；实际用渲染进程既有状态与保存路径完成切换（`S.opts.mouseMode=...` 后触发页面点击保存，主进程随即发 `ipc mouse -> ...` 到 core），日志与真实菜单切换走的是同一条 core 输入链路。原始菜单点击曾用 `ui_click.js` 操作，详见过程记录。
- 环境切换：FROSTIX 与 A 机通过环境切换操作，单程约 20–25 s；计数/采样窗口按覆盖切换时长设置（85/95/110 s）。
- 未改产品代码、未改 `package.json`、未打包、未覆盖 `dist\SunMoonLink-Setup-0.6.3-beta.1.exe`、未动 tag 与 Release、未改 `docs\0.6.3-总账.md` 与 `docs\0.6-输入与外设.md` 原文；未改 A 机主机程序与配置。
- 测试后已还原：关闭本次测试启动的 SunMoonLink 实例；`%APPDATA%\SunMoonLink\config.json` 按测试前备份 `config.before-0.6E.json` 还原（SHA256 一致；`mouseMode` 仍为 `使用被控端鼠标`，显示模式/快捷键/锁定状态同原）；关闭记事本；豆包主窗已恢复显示。

## 五、证据目录文件清单

- `README.md`（本文件）
- `scripts/mouse_click_counter.ps1`、`scripts/host_cursor_trace.ps1`、`scripts/input_client.ps1`、`scripts/send_keys.ps1`、`scripts/shot.ps1`、`scripts/cdp.js`、`scripts/ui_click.js`
- `logs/a_host_env.txt`
- `logs/script_selftest_clicks.csv`、`logs/script_selftest_clicks.out`
- `logs/a2_first_click.csv`、`logs/a2_first_click.out`、`logs/a2_first_click_core_excerpt.txt`
- `logs/a2_5click.csv`、`logs/a2_5click.out`、`logs/a2_5click_core_excerpt.txt`
- `logs/d2_mode_switch_core_excerpt.txt`、`logs/d2_host_lock_core_excerpt.txt`、`logs/d2_sweep_core_summary.txt`、`logs/d2_sweep_vstat.txt`
- `logs/d2_host_trace.csv`、`logs/d2_host_trace.out`、`logs/d2_host_trace_stats.txt`、`logs/d2_supplement_sweep_commands.txt`
- `logs/client_core_input_lines.txt`（客户端当次会话日志中 `[输入]`/`ipc`/`VSTAT` 类行摘录，含行号）
- `screens/a2_first_click_before.png`、`screens/a2_first_click_after.png`、`screens/a2_5click_after.png`、`screens/d2_smart_after_ctrl_alt_shift_z.png`、`screens/d2_supplement_locked_mid_sweep.png`