# 0.6.4-B 证据：两处光标闪现修复 + 默认鼠标档改智能、按钮顺序对调

- 基线：`D:\dev\SunMoonLink` 分支 `main` @ `fe25e3abc5165c84e7db1e083cb912a6ae1b04b8`（0.6.4-D 之后）。
- 子模块：`core/third_party/moonlight-common-c` gitlink 保持 `f007641bd148a0d2f3b611178f4f606facb9156b`；工作区既有 7 个未提交 vendor 改动未动、未入库。
- 范围：只改产品源码与 dev 构建；`package.json` 未改（仍 0.6.3-beta.1），未出包、未动 tag/Release、未改主机程序与配置、未改 0.6.3 已发布包与 0.6.4-A/0.6.4-D 证据原文。
- dev 构建（未入库）：`core/build/Release/smcore.exe` 1,367,040 B，2026/12/29 18:04:55，SHA256 `055B7228C92392F4903DC6CE0CBE1F4024A3CD085FB3FA6A93882BCA1E3CD3BC`。

## 一、前置事实核对

1. `core/src/sml_input.cpp` `Tick()` 原隐藏判定：`hideLocal = !ClientMouseSemantics() ||（Smart 且降级）`，`allowed = hideLocal && Active() && !paused && !chromeOver_ && overlay 可见 && inPic`，只在 `allowed` 变化时补发一次 `WM_SETCURSOR`，已核对。
2. `core/src/smcore_main.cpp` 画面窗 `WM_SETCURSOR` 每次收到都按 `g_hidePictureCursor` 设透明光标或标准箭头，本身完整，已核对。
3. `chromeOver_` 由主进程经 IPC `SetChromeOver` 设置，是工具条浮层的瞬时量，无滞后。
4. 「使用主控端鼠标」档（核心 `mode=client`）恒显示本机箭头，并靠 `0x5509 mode=1` 让主机停画光标；「使用被控端鼠标」档（核心 `mode=host`）隐藏本机箭头、由被控端画光标。
5. 0.6.4-D 的 `MouseCanAct()` 失焦语义（前台第三方应用且光标在其矩形内返回 false）保留，`hideLocal` 的 `inPic` 仍用它，修复未改这条语义（见 e 失焦实测）。

## 二、s1 复现与修复（Host 档全屏快速移动偶现本机箭头）

### 1. 修改前复现与定性（a）

- 场景：使用被控端鼠标档（核心 `mode=host`，只显示被控端箭头）全屏，Host 档锁定中 30 秒快速来回移动鼠标；`logs/s1_before_fastmove.txt`（`START 1798537468669 rows=48,718,1425,20,48,10 steps=200 delay=0` / `END 1798537498720 sweeps=341`），录屏 `screens/s1_before_host_fastmove_30s.mp4`、`screens/s1_before_host_fastmove_fullscreen_30s.mp4`。
- 恢复次数：`logs/s1_before_cursor_events.txt` 共 **30 行 = 15 次「恢复」+ 15 次「隐藏」**。
- 翻因字段：逐行比对所有字段，只有 `浮层=` 在 `1/0` 翻转，其余 `档位=host 显示本机箭头=0 智能相对=0 已释放=0 降级=0 能力位=1 激活=1 暂停=0 画面内=1 锁定=1` 全部恒定。例：
  ```
  [ 454.816] I input: 画面内本机光标 恢复（档位=host ... 浮层=1 画面内=1 锁定=1）
  [ 454.824] I input: 画面内本机光标 隐藏（档位=host ... 浮层=0 画面内=1 锁定=1）
  ```
- 定性：全屏时透明置顶 chromeWin 转发 pointermove / Chromium 重设系统光标为默认箭头（0x10005），与 overlay 设的透明光标打架；`hcur` 在标准箭头与透明之间抖动；同时快速划过悬浮球时 `chromeOver_` 瞬时翻真，直接触发 `allowed` 变化并补发 `WM_SETCURSOR` 恢复箭头。日志 15 次恢复均由 `浮层=1` 触发。

### 2. 修复内容

- `core/src/sml_input.cpp` / `.h`：
  - 新增常量 `kChromeOverDebounceMs = 180.0`、`kCursorReassertMs = 8.0`。
  - `Tick()` 隐藏判定对 `chromeOver_` 进入沿去抖：连续为真 ≥180ms 才置 `chromeOverDebounced_`，离开立即清；`allowed` 用 `chromeBlock = chromeOverDebounced_`；`OnMove` / `OnButtons` 仍用原始 `chromeOver_`，不影响 HUD / 点击命中。
  - `allowed` 为真且 overlay 存在时，每 ≥8ms 向 overlay 重发一次 `WM_SETCURSOR`，周期重设透明光标。
  - 日志行原有前缀与字段顺序保持不变，尾部追加 `去抖=%d`；`hud` 行新增 `hide=%d`（值为 `g_hidePictureCursor.load()`），且条件加 `hideNow != hudHide_`。
  - 新增成员 `chromeOverSinceMs_`、`chromeOverDebounced_`、`lastCursorReassertMs_`、`hudHide_`。
- `app/chrome.html`：追加 CSS 压制 `html.hidecur, html.hidecur body, html.hidecur body * { cursor:none !important; }`；`apply(s)` 中 `document.documentElement.classList.toggle('hidecur', !!s.hideCursor)`。
- `main/index.js`：hud 行解析正则改为 `/^hud mouse=(\d) keyboard=(\d)(?: released=(\d) mode=(client|host|smart))?(?: hide=(\d))?$/`；`sess.hud` 与 `pushRenderHud` 增加 `hide`。
- `app/index.html`：`hudSet` 接收 `hide`；`syncChrome` 按当前会话 `curS.hud.hide` 给 `chrome.html` 传 `hideCursor`。

> 迭代说明：仅做 core 去抖 + 周期重设时，`cursor_poll` 仍测到标准箭头被 Chromium 重设（arrow 平均 2.17ms、≥8ms 共 263 次、总箭头时间占比 78%）。因此追加 `hidecur` CSS 从渲染源头禁止 Chromium 把光标设回系统箭头，最终达到验收 b 的结果。

### 3. 修复后验收（b）

- 同场景全屏 Host 档 30 秒快速移动：`logs/s1_after_fastmove.txt`（`START 1798538727910 ... END 1798538757983 sweeps=315`），录屏 `screens/s1_after_host_fastmove_fullscreen_30s.mp4`（40s 2560x1440@60）。
- core 日志：`logs/s1_after_line_before.txt` 记录行 327；`logs/s1_after_core_segment.txt` 为修复后日志段 lines 328-539；`logs/s1_after_cursor_events.txt` 记录该段 `画面内本机光标` 匹配 **0 条**，即 `画面内本机光标 恢复` **0 次**。
- 本机光标采样：`logs/s1_after_cursorinfo.csv`（38s，21,091 数据行）：`hcur=0`（隐藏）10,544 行、透明 blank `0x21F1481` 10,546 行、标准箭头 `0x10005` 仅 1 次 9ms（进入全屏初始瞬态），无长时间箭头保持；录屏抽帧只见被控端 Notepad 的 I 形主机光标，无本机箭头闪现。

## 三、s2 定性与处理（使用被控端鼠标档拖被控端窗口时主机光标重现）

### 1. 定性（c，未复现）

- 修改前全屏 Client/被控端鼠标档（`mode=host`，隐藏本机箭头）在画面内按住被控端 Notepad 标题栏拖动：`logs/s2_before_drag.txt`（start 600,318 → end 1200,800，2116ms），录屏 `screens/s2_before_client_drag_hostwin.mp4`。
- 主机日志 `logs/s2_host_sunshine_cursor_lines.txt`（只读抓自 PC-20260803HECV `C:\Program Files\SunMoonLink\config\sunshine.log`）：拖动期间（17:48:38 enabled session 6 之后到 18:00:04 断开前）**没有任何新的** `Local cursor mode disabled/enabled` 行；客户端 core 日志无 `画面内本机光标` / 主机光标事件；`logs/s2_before_cursorinfo.csv` 全程 `hcur=0x10005` 无切换；录屏中只有单个本机箭头（+ Windows 标签拖拽幽灵图标），未出现主机重画光标或第二个箭头。
- 补充窗口态同档拖动：`logs/s2_window_drag.txt`（900,580→1150,780，2115ms）、`screens/s2_window_client_drag.mp4`、`logs/s2_window_cursorinfo.csv`，同样无 `Local cursor mode` 行、无第二箭头，且主机 Notepad 窗口实际被拖动（400,300→843,733）。
- 另查 TC572（I 机，Intel UHD 730）确认是另一台主机、其 `sunshine.log` 无任何 `Local cursor mode` 行；A 机不在当前环境列表。
- 结论：**按未复现收口**。没有证据表明是主机侧重画光标，因此不新增「重新索要 mode=1」协议动作；按任务卡「若只是本机箭头闪，按 s1 同一套去抖修复」，本机箭头闪由 s1 的 `hidecur` CSS + 去抖覆盖。

### 2. 修复后复测（d）

- 全屏被控端鼠标档，真实按住并拖动被控端 Notepad 标题栏（`scripts/drag_window.ps1 -From 1700,752 -To 1400,1000 -DurationMs 2200`，elapsed 2521ms），录制 10s 60fps：`screens/s2_after_client_drag_hostwin.mp4`；抽帧只见单个本机箭头。
- 主机侧确认拖动真实生效：`logs/s2_after_drag_host_rect.txt`，Notepad 窗口矩形 `843,733-2283,1486 → 543,981-1983,1734`（位移 -300,+248 与拖拽输入一致）。
- 主机日志：最新会话 18:12:23 连接（0.6.4-B 构建、被控端鼠标档）到 18:14:00 期间 `Local cursor mode enabled/disabled` 行 **0 条**（`logs/s2_host_sunshine_cursor_lines.txt`），主机保持默认画光标，未发生 mode 切换。
- 客户端日志：`logs/s2_after_drag.txt`（85 行）中 `画面内本机光标` / `主机光标` / `hud` 事件 **0 条**；`logs/s2_after_cursorinfo.csv` 全程单光标无第二箭头。

## 四、界面改动（默认档与按钮顺序）

- 默认鼠标档改为**智能**：代码层默认值原已为智能（`main/config.js` normalize 回退智能、`main/index.js` normalizeMouseModeLabel 回退智能、`app/index.html` `mouseModeCur` 回退智能、core 枚举 `Smart=0`，`DEFAULT_CONFIG` 无 `mouseMode` 键），本次未改默认代码，只实测确认全新配置默认选中智能（`screens/f_default_smart_fresh.png`、`logs/g_button_click_check.txt`）。
- 按钮顺序对调为：**智能 → 使用主控端鼠标 → 使用被控端鼠标**。
  - `app/index.html` `MOUSE_MODE_LIST` 改为 `['智能','使用主控端鼠标','使用被控端鼠标']`。
  - 设置页说明（约 2715 行）与串流菜单提示（约 3021 行）的三段文案顺序同步对调，标签、说明、辅助文字与行为一致。
- 已有 `config.json` 的 `mouseMode` 不被改写：启动新构建后仅 UI 记忆字段 `set` 由 `about` 变为 `mouse`，`opts.mouseMode` 始终为「使用被控端鼠标」（见 f 对照）；测后已整文件还原，最终 SHA256 与原件一致。

## 五、验收逐条三态（a–h）

| 项 | 状态 | 证据与读数 |
|---|---|---|
| a s1 定性 | **通过** | 修改前 Host 档 30s 快速移动：`logs/s1_before_cursor_events.txt` 30 行 = 15 次恢复 + 15 次隐藏；翻因字段只有 `浮层 1/0` 在翻，其余字段恒定；录屏 `screens/s1_before_host_fastmove_30s.mp4`、`screens/s1_before_host_fastmove_fullscreen_30s.mp4`。 |
| b s1 修复后 | **通过** | 同场景 30s（`logs/s1_after_fastmove.txt` sweeps=315）：`画面内本机光标 恢复` **0 次**（`logs/s1_after_cursor_events.txt` 0 匹配、`logs/s1_after_core_segment.txt` 212 行）；`logs/s1_after_cursorinfo.csv` 21,091 行中标准箭头仅进入全屏初始 1 次 9ms；录屏 `screens/s1_after_host_fastmove_fullscreen_30s.mp4` 看不到箭头闪现。 |
| c s2 定性 | **通过（未复现）** | 主机 `logs/s2_host_sunshine_cursor_lines.txt`：拖动期间无新增 `Local cursor mode disabled/enabled`；客户端 `logs/s2_before_drag.txt`、`logs/s2_before_cursorinfo.csv`（hcur 恒 0x10005）；录屏 `screens/s2_before_client_drag_hostwin.mp4`、`screens/s2_window_client_drag.mp4` 只有单个本机箭头，无主机重画光标/第二箭头。 |
| d s2 修复后 | **通过** | 全屏被控端鼠标档拖动被控端 Notepad 标题栏（`logs/s2_after_drag.txt`、`logs/s2_after_cursorinfo.csv`、`logs/s2_after_drag_host_rect.txt` 证明窗口真实移动 -300,+248）：客户端 0 条光标事件、主机 0 条 mode 切换行；录屏 `screens/s2_after_client_drag_hostwin.mp4` 全程单个箭头、无第二箭头。 |
| e 三档切换与失焦 | **通过** | `logs/e_mode_switch_5cycles.txt` 三档各 5 次：使用被控端鼠标 → `mode=host hide=True locked=True hidecur=1 hcur=透明 blank 0x21F1481`（只显示被控端箭头）；使用主控端鼠标 → `mode=client hide=False locked=False hidecur=0 hcur=0x10005`（只显示本机箭头）；智能桌面态 → `mode=smart hide=False locked=False hidecur=0 hcur=0x10005`（显示本机箭头）。智能相对态本轮未在桌面真机触发，判定逻辑 `hideLocal = !ClientMouseSemantics() || (Smart 且相对)` 未改（相对时本机箭头与主机光标均隐藏）。失焦回本地：`logs/e_blur_restore.txt` 出现 `退出锁定（前台切换（失焦））`、`画面内本机光标 恢复（…激活=0 暂停=0 浮层=0 画面内=0 锁定=0 去抖=0）`、`hud mouse=0 keyboard=0 released=0 mode=host hide=0`，真失焦恢复箭头行为未被去抖修掉；点回画面重新 `hide=1 locked=True`。截图：`screens/e_mode_host_c1/c5.png`、`e_mode_client_c1/c5.png`、`e_mode_smart_c1/c5.png`。 |
| f 默认档 | **通过** | 全新配置实例（`--user-data-dir=%TEMP%\sml_fresh_064b`，端口 9334）：`config.json` 的 `opts` 无 `mouseMode` 键，`S.opts.mouseMode=undefined`，UI 默认选中「智能」，按钮顺序 `智能[on] > 使用主控端鼠标 > 使用被控端鼠标`（`logs/g_button_click_check.txt`、`screens/f_default_smart_fresh.png`）。已有配置：`backup/config.before.json`（3,734 B，SHA256 `EDF390098339C4AF638E0D115FE89673481B0302FA5AD4DA86FAEA37470ACD1F`，`opts.mouseMode=使用被控端鼠标`）；启动新构建并打开设置页后副本 `backup/config.after.relaunch.json`（3,734 B，SHA256 `A31FCEA397CA2964076662BC26F5A867E381266DA82A87F47F683897989572BE`）语义差异仅 UI 记忆字段 `"set": "about"→"mouse"`，`opts.mouseMode` 仍为「使用被控端鼠标」；测后已用备份整文件还原，最终 `%APPDATA%\SunMoonLink\config.json` 3,734 B、SHA256 `EDF390098339C4AF638E0D115FE89673481B0302FA5AD4DA86FAEA37470ACD1F` 与原件一致。 |
| g 按钮顺序 | **通过** | `screens/g_settings_mouse_existing.png`（已有配置设置页，顺序 智能 > 使用主控端鼠标 > 使用被控端鼠标，已有选中仍为使用被控端鼠标，说明文案顺序对齐）；`logs/g_button_click_check.txt` 逐按钮点击：点使用主控端鼠标 → opt/on=使用主控端鼠标；点使用被控端鼠标 → opt/on=使用被控端鼠标；点智能 → opt/on=智能，顺序始终 智能 > 使用主控端鼠标 > 使用被控端鼠标，标签与行为一致。 |
| h 文档 | **通过** | 本 README；`docs/0.6-大版本总账.md`「十一、0.6.4 发布后缺陷修复」末尾追加 0.6.4-B 本条，前文未改。 |

## 六、环境与还原

- 主机 PC-20260803HECV（192.168.31.178）：仅只读查看 `C:\Program Files\SunMoonLink\config\sunshine.log` 与 Notepad 窗口位置，未改主机程序与配置；Notepad 保持打开（pid 3196，位置为拖动测试后的 `543,981-1983,1734`）。
- 客户端 FROSTIX：`%APPDATA%\SunMoonLink\config.json` 已按 `backup/config.before.json` 还原并校验 SHA256 `EDF390098339C4AF638E0D115FE89673481B0302FA5AD4DA86FAEA37470ACD1F`；临时全新配置实例 `%TEMP%\sml_fresh_064b` 已删除；dev Electron/smcore 与录屏/采样进程均已停止。
- `logs/tmp_*` 临时抽帧与测试文件已清理；未改主机、未改 0.6.3 已发布包/ tag / Release / `package.json`。
- `.gitignore` 增加 `!docs/0.6.4-B-evidence/logs/*.log` 例外（与既有 0.6-G / 0.6.4-A / 0.6.4-D 规则并列）。

## 七、证据文件清单

- 文档与备份：`README.md`、`backup/config.before.json`、`backup/config.after.relaunch.json`、`backup/config.before.relaunch.json`。
- 录屏（screens/）：`00_start.png`、`s1_before_host_fastmove_30s.mp4`、`s1_before_host_fastmove_fullscreen_30s.mp4`、`s1_after_host_fastmove_fullscreen_30s.mp4`、`s2_before_client_drag_hostwin.mp4`、`s2_window_client_drag.mp4`、`s2_after_client_drag_hostwin.mp4`、`e_mode_host_c1.png`、`e_mode_host_c5.png`、`e_mode_client_c1.png`、`e_mode_client_c5.png`、`e_mode_smart_c1.png`、`e_mode_smart_c5.png`、`g_settings_mouse_existing.png`、`f_default_smart_fresh.png`。
- 日志（logs/）：`s1_before_fastmove.txt`、`s1_before_cursorinfo.csv`、`s1_before_cursor_events.txt`、`s1_after_fastmove.txt`、`s1_after_line_before.txt`、`s1_after_core_segment.txt`、`s1_after_cursor_events.txt`、`s1_after_cursorinfo.csv`、`s2_before_drag.txt`、`s2_before_cursorinfo.csv`、`s2_window_drag.txt`、`s2_window_cursorinfo.csv`、`s2_after_drag.txt`、`s2_after_cursorinfo.csv`、`s2_after_drag_host_rect.txt`、`s2_host_sunshine_cursor_lines.txt`、`e_mode_switch_5cycles.txt`、`e_blur_restore.txt`、`g_button_click_check.txt`。
- 脚本（scripts/）：`cdp.js`、`ui_click.js`、`input_client.ps1`、`shot.ps1`、`fast_move.ps1`、`cursor_poll.ps1`、`drag_window.ps1`。