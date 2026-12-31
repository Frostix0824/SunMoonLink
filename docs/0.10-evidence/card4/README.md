# SunMoonLink 老包 v0.10 · 卡 4/8 · 第 5 条中段：帧明细搬上画面 + 状态栏右键设置面板

- 执行基线：分支 `main`，上一卡 HEAD `095c30e`
- 本卡改动：只动客户端仓 `D:\dev\SunMoonLink`（5 个产品文件 + 本证据目录）；**未动 `core\`**、未碰主机仓、未改版本号、未 push/tag/出包；`core/third_party/moonlight-common-c` 既存 `m` 原样保留未 add。
- 验证环境：N 机 FROSTIX 控制端（dev Electron 可见窗口跑最终源码）→ A 机被控端 192.168.31.178，HEVC 2560x1440@180，会话 1。
- 说明：早期 06a/06b/10b 用 `-WindowStyle Hidden` 启动导致主窗未绘制；已改用可见窗口重启，重拍覆盖 `10a/10b/06a/06b` 并刷新 `latency_samples.json`、`old_config_startup_applog.txt`。

---

## 一、改动文件清单（相对 095c30e）

| 文件 | +行 | -行 | 内容 |
|---|---:|---:|---|
| `app/index.html` | 423 | 85 | 删页内 `#frPop` 及旧函数；帧明细改由 menuWin 承载（`menu:open`/`menu:update`）；`RSUB.stat` 增 7 字段勾选 + 1/2/5/10 秒刷新频率；`STAT_REFRESH_MS` 由 `S.rd.statHz` 派生；真实延迟 `host avg` 与悬停口径；右键 `.rstat` 弹同一份 `RSUB.stat`；Esc/点外/再右键关闭；老配置 `normalizeRdSettings` 默认补全 |
| `app/chrome.html` | 47 | 8 | 全屏状态栏字段按 `statFields` 显隐；`#cMerge/#cLat/#cPriv` 真实状态与延迟；点击 `#cFps/#cMerge` 转帧明细、其他位置 dismiss；右键转 stat；右键不触发拖动 |
| `app/bridge.js` | 3 | 0 | `smlApplyConfig` 绑定前调用 `window.smlNormalizeRd()` |
| `main/index.js` | 40 | 0 | VSTAT 解析 `host=avg/p95/max` → `row.hostAvg`；`framesOfRow` 带 `hostAvg`；`menu:update` 转发；`chrome:stat-menu` 坐标换算转发 |
| `main/preload.js` | 14 | 0 | `chrome.statMenu/onStatMenu`、`menuWin.update/onUpdate` |

合计：5 files changed, 527 insertions(+), 93 deletions(-)。`core\` 0 改动。
（`git diff --numstat` 另有既存子模块 `0 0 core/third_party/moonlight-common-c`，非本卡改动，未 add。）

---

## 二、实现落点

### 2.1 帧明细搬上画面（菜单窗承载）

- 页内 `#frPop` DOM/CSS/定位逻辑及 `fillFramesPop / toggleFramesPop / hideFramesPop` 已删净；grep 见 `logs/grep_evidence.txt` 第 3 节（旧标识 0 命中）。
- 承载路径：`openFramesPanel` / `toggleFramesPanel`（`app/index.html:4589/4608`）→ 用同一份 `.frpop` 样式在主窗隐藏节点量自然宽高 → `openMenuWinPanel('frames', ...)`（`index.html:1496`）走既有 `menu:open` 推入 menuWin，贴被点元素下方；坐标换算复用既有 `menu:open` 面板坐标换算，未另造几何。
- 点击入口：窗口模式 `#rFps / #rMerge`（`data-act="frpop"`）；真全屏 chromeWin `#cFps / #cMerge` 经 `chrome.statMenu` → 主窗 `handleChromeStatMenu`（`index.html:4654`）→ 同一 `openFramesPanel`。
- 刷新通道：主进程→menuWin `menu:update`（`main/index.js` ipcMain.on 仅 menuWin 可见时转发；`app/index.html:1569` `menuWin.onUpdate` 只更新 `.frpop [data-fv]` 文本，`kind:'frames'`，不重开窗/不重定位/不抢焦点），节拍 `FRAMES_PANEL_REFRESH_MS=1000`（≤1.5s）。
- 内容口径保持：有效刷新 fps / 窗口秒数 / 合并占比 / 到达 / 解码 / 显示 / 合并 / 缺失均取 10 秒窗口；1 秒 fps 单独一行「1 秒帧率（实时参考）」，不混行。
- 关闭：再点 `#rFps/#rMerge`、Esc（主窗与菜单窗）、点面板外；全屏状态栏点其他位置发送 `dismiss` 收起（`logs/fullscreen_dismiss_check.txt`）。点画面收起归卡 5，未越界。

### 2.2 右键状态栏 → 同一份 `RSUB.stat` 设置面板

- `RSUB.stat` 仍是唯一面板定义（`app/index.html:3166`）；右键状态栏弹面板通过 `renderStatPanelSrc` 调 `RSUB.stat()` 生成同一份 HTML（`index.html:4618/4626`），挂到同一组 `@statWin/@statWinOp/@statFull/@statFullOp/@statFields.*/@statHz` 键、同一 `rtog/ropt/rSld` handler、同一组 `S.rd` 键。未复制第二份 HTML、未另起 handler。
- 触发：窗口模式 `#remote .rstat` 任意位置 `contextmenu`（仅串流页 `S.remote && curTab()`，`preventDefault`）；真全屏 chromeWin 状态栏整条 `contextmenu` → `chrome.statMenu({kind:'stat'})` → 主窗坐标换算 `(cw.x+r.x-cb.x)/zf` 后发 `chrome:stat-menu` → 同一 `toggleStatPanel`。
- 关闭：再右键 / Esc / 点面板外。
- 层级：面板在 menuWin 置顶窗，仍压在 chromeWin `#cprompt` 之上（卡 2 规则未回退）；输入抑制沿用既有 `gateMenuInput`，未动。
- 刷新频率口径（已写代码注释与面板 hint）：刷新频率只决定统计类字段（帧率/延迟/帧合并）的重绘节拍；「时长」仍按秒走，不受刷新频率影响。用户选非 1 秒时帧率不再 1 秒一跳，属用户显式选择，不算违反 1 秒口径。

### 2.3 新增字段与刷新频率

- `S.rd.statFields`：`{device,mode,time,fps,latency,priv,merge}`；默认 `latency:false`，其余 true（与现状一致）。勾掉即隐藏（含前面分隔线），窗口 `.cf[data-sf]` 与全屏 chrome `#cstat` 同步生效；隐私屏还要看真实 `S.tg.privScreen`，帧合并还要看真实 `statPaint.merge`。
- `S.rd.statHz`：1/2/5/10，默认 1，存数字（`STAT_HZ_CHOICES`）；`applyStatCadence()`（`index.html:4429`）由它派生 `STAT_REFRESH_MS`，全仓不再散写节拍数字。
- 老配置：`normalizeRdSettings` / `window.smlNormalizeRd` 在加载/应用配置时内存补默认（刷新 1 秒、字段默认、延迟不勾），不主动写盘。

### 2.4 延迟真读数

- 删掉两处写死 `8 ms`；`main/index.js` VSTAT 解析补抠 `host=avg/p95/max` → `row.hostAvg`（非负有限数否则 null），随 `render:status` 的 frames 推给界面。
- 界面口径：显示 `主机 ${avg.toFixed(1)} ms`，悬停 title：`主机侧处理耗时均值（core 10 秒统计 host avg）· 不含网络往返（当前 avg=X.X ms）`；无样本显示 `—` 且默认不勾。未改 core 一行。
- 实测：正常 `主机 12.5 ms` ↔ VSTAT `host=12.5/23.8/28.6`；UDP 同段大流量 15 秒拥塞 `主机 12.8 ms` ↔ `host=12.8/20.2/28.2`，两组有差别且界面与 VSTAT 逐组一致（`logs/latency_samples.json`、`screens/06a_latency_normal.png`、`06b_latency_congested.png`；两张均可见主窗状态栏与数字）。另在弱网 I 机观察到 `host=246.2/246.2/246.2` 后 `host=-1`，UI 从 `主机 246.2 ms` 回落到 `—`，验证无样本不写死。

---

## 三、9 项验收结论

| 项 | 结论 | 证据 |
|---|---|---|
| 1【总验收 5】帧明细浮画面（窗口 `#rFps` + 真全屏 `#cFps`） | **通过** | 窗口 `screens/04a_frames_window_refresh_t1.png`（面板完整覆盖 core 画面，10 秒统计 5 行 + 1 秒帧率行）；全屏 `screens/08a_frames_fullscreen_open.png`（点 `#cFps` 后 menuWin 面板贴 `#cFps` 下方完整可见） |
| 2 帧明细刷新（间隔≥0.5s，位置大小不动） | **通过** | `logs/frames_refresh_window.json`：两图间隔 ~2s，DOM rect 两次均 `{x:14,y:14,w:281,h:159}`（窗口外层坐标也一致），`rectSame=true, winSame=true, fieldsSame=false`；`fps1` 62→63 fps，10 秒字段保持同窗不变 |
| 3【总验收 6】右键面板浮画面（窗口+全屏） | **通过** | 窗口 `screens/05a_stat_panel_rightclick_op60.png`、`10b_old_config_panel_defaults.png`（面板 7 勾选 + 4 档频率 + 滑块 + 口径 hint 完整可见）；全屏 `screens/08b_stat_fullscreen_rightclick.png` |
| 4 同一份设置 | **通过** | ① 同步：右键面板改 `statWinOp=60` → 主菜单“功能→状态栏”显示 60（`05a`、`screens/05b_stat_from_tools_menu_show60.png`）；主菜单改 45 → 右键面板显示 45（`screens/05c_stat_rightclick_shows45.png`）；② `logs/config_diff.txt` 前后 diff 只有 `rd.statWinOp 100→60`、`60→45`，无第二组键；③ `logs/grep_evidence.txt` 第 1 节 `stat: () => {` 仅 `app\index.html:3166` 一处，`RSUB.stat()` 调用仅 `renderStatPanelSrc` 一处 |
| 5 7 字段勾选 | **通过** | 窗口 `logs/fields_window.json`（device/mode/time/fps/latency/priv/merge 逐项 off→display none、on→flex，代表图 `screens/07a_fields_window_off_representative.png` / `07b_fields_window_restored.png`）；全屏 `logs/fields_fullscreen.json`（逐项同验，代表图 `screens/08c_fields_fullscreen_off_representative.png` / `08d_fields_fullscreen_restored.png`）。priv 真实位因 `UNAVAIL_TG` 恒 false、本场无合并（mg=0），用测试态临时置真实状态位验证显隐通路后还原，见 JSON `env.privHarness/mergeHarness:true` |
| 6 刷新频率四档 | **通过** | `logs/hz_1s.json / hz_2s.json / hz_5s.json / hz_10s.json`：1 秒档 12s 内重绘 10 次（间隔 1000-1002ms，中间一次 2001ms 因主进程 status 去重跳一拍）、文本变 10 次；2 秒档 14s 重绘 7 次（1999-2003ms）；5 秒档 14s 重绘 2 次（5002ms）；10 秒档 24s 重绘 2 次（10005ms）。四档期间 `#rTime` 分别变 12/13/14/24 次（每秒一次），证明时长不受频率影响 |
| 7 延迟真读数 + 无写死 `8 ms` | **通过** | `logs/latency_samples.json`：正常 `主机 12.5 ms` ↔ `VSTAT ... host=12.5/23.8/28.6 ...`；拥塞（`scripts/udp_flood.ps1` 60KB×4 线程打 192.168.31.178:9 15s，约 1Gbps 满链路非串流端口）`主机 12.8 ms` ↔ `VSTAT ... host=12.8/20.2/28.2 ...`；`differ=true`、`uiMatchesVstatNormal/Congested=true`；截图 `screens/06a_latency_normal.png`、`06b_latency_congested.png` 可见主窗状态栏。`logs/grep_evidence.txt` 第 4 节：客户端 `app\`/`main\` 写死 `8 ms` 0 命中（core/src 仅既有输入采样注释 3 处，与延迟字段无关） |
| 8 老配置兜底 | **通过** | 用无 `statHz/statFields` 的 `logs/config_before_start.json` 可见窗口启动：`screens/10a_old_config_startup.png`（主界面正常，设备 I/A、开始串流）、`screens/10b_old_config_panel_defaults.png`（右键面板默认：统计刷新频率 1 秒高亮、延迟不勾、其余勾）；启动后读数 `S.rd.statHz=1`、`statFields={device:true,mode:true,time:true,fps:true,latency:false,priv:true,merge:true}`、`STAT_REFRESH_MS=1000`、无报错（`logs/old_config_startup_applog.txt` 为本次 12:21:27 可见启动日志段） |
| 9 关闭方式 | **通过** | 窗口 `logs/close_methods_window.json`：帧明细「再点 `#rFps`」964ms、「Esc 主窗」1925ms、「Esc 菜单窗」2885ms、「点面板外」3848ms 均 `kind:null, shown:false`；右键面板「再右键」4812ms、「Esc 主窗」5775ms、「Esc 菜单窗」6736ms、「点面板外」7701ms 均关闭（含完整时间点序列）。全屏补充 `logs/fullscreen_dismiss_check.txt`：`#cFps` 帧明细点状态栏其他位置 dismiss、全屏右键设置点状态栏其他位置 dismiss、Esc/再点/再右键正常；全屏点画面区域收起归卡 5 不越界 |

### 关键原文摘录

正常/拥塞 VSTAT 原文（来自 `core\build\stream-ui.tab1.log`）：

```
VSTAT recv=2980 req=6988 err=0 gap=26 ses=1 host=12.5/23.8/28.6 dec=0.2/0.3/0.4 q=0.9/1.9/2.5 au=627 fr=627 mg=0 lost=0 mx=0 收到=2491 解码=2490 显示=2490 队列峰值=1 帧率=62.7 分辨率=2560x1440
VSTAT recv=3024 req=6988 err=0 gap=26 ses=1 host=12.8/20.2/28.2 dec=0.2/0.3/0.3 q=0.9/1.9/2.5 au=620 fr=620 mg=0 lost=0 mx=0 收到=3731 解码=3730 显示=3730 队列峰值=1 帧率=61.9 分辨率=2560x1440
```

---

## 四、目录清单

- `screens/`：`04a/04b` 窗口帧明细刷新两图；`05a/05b/05c` 同一份设置同步；`06a/06b` 延迟正常/拥塞（可见主窗）；`07a/07b` 窗口字段代表图；`08a` 全屏帧明细；`08b` 全屏右键面板；`08c/08d` 全屏字段代表图；`10a/10b` 老配置启动与面板默认值（均已用可见窗口重拍）。
- `logs/`：`config_before_start.json`（原始旧配置）、`config_rd_before.json`（最终恢复基线：新键默认，statWinOp=100、statHz=1）、`config_rd_after_rightclick_change.json`、`config_rd_after_menu_change.json`、`config_diff.txt`、`grep_evidence.txt`、`frames_refresh_window.json`、`fields_window.json`、`fields_fullscreen.json`、`hz_1s/2s/5s/10s.json`、`latency_samples.json`、`close_methods_window.json`、`fullscreen_dismiss_check.txt`、`old_config_startup_applog.txt`。
- `scripts/`：取证脚本（`cdp.js`、`ev.js`、`shot.ps1`、`measure_hz.js`、`test_frames_refresh.js`、`test_fields_window.js`、`test_fields_fullscreen.js`、`test_close_methods_window.js`、`test_latency.js`、`udp_flood.ps1`），不属于产品代码。

---

## 五、backlog（发现但不许改的）

1. **隐私屏字段真实状态恒关**：`UNAVAIL_TG` 下 `S.tg.privScreen` 恒 false，本卡验证显隐时临时置位后还原；真实隐私屏开启时字段显隐通路已由同一 `applyStatFields` 处理，但未在真实开隐私屏场景下另测。
2. **帧合并字段本场无样本**：本场 `mg=0`、`statPaint.merge=false`，字段真实状态恒隐藏；已用测试态 `statPaint.merge=true` + 显示 `#rMerge` 验证勾选显隐通路后还原，未在真实发生帧合并的流中复测。
3. **全屏点击画面区域收起菜单**：卡片明确归卡 5，本卡只做了状态栏其他位置 dismiss 与 Esc/再点/再右键。
4. **老配置规范化只在内存**：旧 config 启动时新键默认只在内存生效，磁盘要等下一次保存写回（非错误）。
5. **全屏状态栏模式文案**沿用既有口径（`物理屏 · 未选屏幕`），卡 3 已记，本卡未动。
