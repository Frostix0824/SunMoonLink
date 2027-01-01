# SunMoonLink 老包 v0.12 · 卡 2/7 客户端改造证据与回交

改造范围：只改客户端仓 `D:\dev\SunMoonLink`（分支 main，HEAD `7ea9295`，版本号未动、未打包、未提交）；未改主机仓、未改 core、未改协议。
既存脏子模块 `core/third_party/moonlight-common-c` 未动。

## 1. 改动文件清单（git diff --numstat）

| 文件 | 增 | 删 | 说明 |
| --- | ---: | ---: | --- |
| `main/index.js` | 118 | 0 | 新增 `host:display-modes` IPC、`fetchPeerDisplayModes`、按（配对设备 + display device_id）缓存、任何失败回退 `/displays current_mode` 单条、失败日志；`doMount` 时预读并覆盖缓存 |
| `main/preload.js` | 2 | 0 | `window.sunmoon.host.displayModes(payload)` 暴露 |
| `app/index.html` | 307 | 33 | 删 RES_MAP/RES_LIST；新增 `LEGACY_RES_ALIAS`（仅旧值换算）、`buildResListFromModes`、`resModeOptionsHtml`（三处共用唯一实现）、`resModesOf`（过期先给旧结果后台重读，不闪空）、`fpsMaxRefreshFor`/`fpsOptLabel`（帧率括号）、`ensureResCompat`（旧值换算/落跟随并提示一次）、两处下拉与设置页改造；`fpsOver` 本机置灰一行未动 |
| `docs/0.12-evidence/card2/`（新增） | — | — | 本证据目录（logs / screens / scripts / 本 README） |

## 2. 三处分辨率/帧率下拉最终文案样例

### 设备详情页（A 新主机，data-pref="res" / "fps"，实测 `logs/ui_devA_selects.json`，截图 `screens/01_devA_res_fps.png`）
- 分辨率（共 27 项 = 沿用设置 + 2 项跟随 + 24 个去重宽高；按面积降序、同面积宽降序）：
  1. `沿用设置（跟随被控端）`（当前选中）
  2. `跟随被控端`
  3. `跟随控制端`
  4. `2560×1440`（title：`可选刷新率：180 / 165 / 144 / 120 / 75 / 60 Hz · 最高 180 Hz`）
  5. `2532×1170`
- 帧率（11 项 = 沿用设置 + 10 档 FPS_LIST 原样保留）：
  1. `沿用设置（60 帧）`（选中）
  2. `跟随被控端（最高 180）`
  3. `30 帧（最高 180）`
  4. `60 帧（最高 180）`
  5. `240 帧（最高 180）`（本机 fpsOver 置灰 disabled=true；被控端上限不置灰）

### 会话画质菜单（A 新主机真实串流会话 tab1，data-qpref="res" / "fps"，实测 `logs/ui_session_quality_menu.json`，截图 `screens/07_session_quality_menu.png`、`07b_session_quality_menu_window.png`）
- 分辨率（27 项，同一套算法）：
  1. `沿用设置（跟随被控端）`
  2. `跟随被控端`
  3. `跟随控制端`
  4. `2560×1440`
  5. `2532×1170`
- 帧率（11 项，括号随当前「跟随被控端」= 该屏当前模式 2560×1440 的最高 180 计算）：
  1. `沿用设置（60 帧）`
  2. `跟随被控端（最高 180）`
  3. `30 帧（最高 180）`
  4. `60 帧（最高 180）`
  5. `240 帧（最高 180）`（dis=true，同上本机置灰）

### 设置页「视频 → 分辨率/帧率」（实测 `logs/ui_settings_video_selects.json`，截图 `screens/06_settings_video_two_follows.png`）
- 分辨率（按卡第 5 条只保留两项跟随，全部具体宽高档已删）：
  1. `跟随被控端`（选中）
  2. `跟随控制端`
  - 该项说明含：「具体分辨率在设备页或串流里按被控端真实模式选」
- 帧率（10 档）：
  1. `跟随被控端（最高 180）`
  2. `30 帧（最高 180）`
  3. `60 帧（最高 180）`（选中）
  4. `120 帧（最高 180）`
  5. `240 帧（最高 180）`（dis=true，本机置灰）

## 3. 新 IPC 出入参 + 失败回退证据

- IPC 名：`host:display-modes`（`main/index.js` 约 4553 行；`preload.js` 暴露 `window.sunmoon.host.displayModes`）。
- 入参：`{ host, devId, displayId }`（`displayId` 也兼容 `deviceId`）。
- 出参：`{ ok, source: 'host' | 'fallback', displayName, modes: [{ width, height, refresh_hz }], error }`。
- 成功（新主机 A）：`GET /display-modes?device_id=<GUID>` 200，151 条原始模式写入缓存并原样返回（`logs/host_A_display_modes.json`、`logs/ipc_display_modes_A_new.json`）。
- 失败回退（老主机 I，404 / 路由不存在）：返回 `/displays` 该屏 `current_mode` 单条，`source='fallback'`，不抛异常、不弹窗：
  ```json
  {"ok":true,"source":"fallback","displayName":"\\\\.\\DISPLAY2","modes":[{"width":1920,"height":1080,"refresh_hz":100}],"error":"被控端不支持 /display-modes（主机版本过旧）"}
  ```
  （`logs/ipc_display_modes_I_old.json`；原始 HTTP 404 `<root status_code="404"/>` 见 `logs/host_I_display_modes.http.txt`）。
- 主进程日志实测（`logs/app_log_display_modes_lines.txt`）含：
  - `[... ] display-modes host=192.168.31.178 device_id={5a4ae058-...} source=host ok=1 count=151 display=\\.\DISPLAY1`
  - `[... ] display-modes host=10.126.126.21 device_id={4de9e747-...} source=fallback ok=1 count=1 mode=1920x1080@100 reason=被控端不支持 /display-modes（主机版本过旧）`
- 缓存策略：主进程按 `devId|displayId` 缓存，仅当 `/display-modes` 与 `/displays` 都读不到时兜底；每次查询 / 每次挂载先重读真实能力并覆盖缓存，不记永久结论（`doMount` 预读）。渲染层模式缓存 5 秒，过期先给旧结果后台刷新，避免会话中菜单闪空。

## 4. 两条真实读数（同一被控端不同分辨率下的「最高 x」）

被控端 A（PC-20260803HECV，新 exe `6BE62E…`，显示器 H27T22C，151 条原始模式 / 24 个宽高）：

| 所选分辨率 | 抓取文件 | 帧率文案实测 |
| --- | --- | --- |
| 1920×1080 | `logs/ui_A_res_1080p.json`、`screens/03_devA_res_1080p.png` | 30/60/90/120/144/165/180 帧均为「（最高 180）」 |
| 2560×1440 | `logs/ui_A_res_1440p.json`、`screens/04_devA_res_1440p.png` | 30/60/90/120/144/165/180 帧均为「（最高 180）」 |

说明（如实）：A 这台 H27T22C 的 EDID 对所有模式都报 180Hz 上限，因此 A 上两档真实读数**数值相同，都是 180**，无法靠 A 给出「4K=60 / 1080p=240」那样的数值差；`ui_A_res_1440p.json` / `ui_A_res_1080p.json` 中同时记录了选中值显式变为 `1920x1080` / `2560x1440`（rawPref.resMode=own）、括号随上下文实时重算；`跟随控制端` 亦抓到（`logs/ui_A_res_followlocal.json`）。4K（需 N 机开 DSR）读数按卡第九节第 3 条留给卡 6。另 I 旧主机（fallback 单条）上帧率全部不带括号（`logs/ui_devI_oldhost_selects.json`），验证「x 未知不显示括号」。

## 5. 老主机退化读数/截图

- 被控端 I（TC572，仍跑 0.11 老 exe，`/display-modes` 返回 404）：
  - `logs/host_I_display_modes.http.txt`（404 XML）、`logs/ipc_display_modes_I_old.json`（source=fallback，单条 1920×1080@100）。
  - 设备页实抓 `logs/ui_devI_oldhost_selects.json`、截图 `screens/02_devI_oldhost_degraded.png`：分辨率退化为 `沿用设置（跟随被控端）/ 跟随被控端 / 跟随控制端 / 1920×1080` 一条；帧率 10 档全部无括号；无弹窗、无空白下拉、无错误框。
  - 旧值兼容（I 旧主机）`logs/ui_oldhost_legacy_cases.json`：`1080P` → 自动改为显式 `1920x1080`；`4K` → 落「跟随被控端」并提示一次「原设置的分辨率在被控端不存在，已改为跟随」；盘上存的旧宽高不在单条列表时追加 selected 选项，不空白。

## 6. 一句话确认

- RES_MAP/RES_LIST 的 720P/1080P/2K/4K 已从三处下拉全部消失（仅余 `LEGACY_RES_ALIAS` 做旧值换算，不进下拉）；
- `fpsOver` 本机置灰逻辑一行未改（240 帧在 FROSTIX 上仍灰）；
- 被控端上限未参与任何置灰（选超过被控端最高的档仍可选、仍显示用户所选值，仅靠括号说明实际最高）。

## 7. 证据文件清单（docs\0.12-evidence\card2\）

### logs\
- `host_A_display_modes.json` — 新主机 A 原始 `/display-modes` 响应（count=151）
- `host_A_displays.json` — A 的 `/displays` 原始响应
- `host_I_display_modes.http.txt` — 老主机 I `/display-modes` 404 原始响应
- `ipc_display_modes_A_new.json` — IPC 通道 A 新主机返回（source=host, 151 条）
- `ipc_display_modes_I_old.json` — IPC 通道 I 老主机返回（source=fallback, 单条 1920×1080@100）
- `app_log_display_modes_lines.txt` — 主进程 render 日志里的 display-modes 行（host / fallback 证据）
- `ui_devA_selects.json` — A 设备详情页 res/fps 选项全量 + title
- `ui_devI_oldhost_selects.json` — I 老主机退化读数
- `ui_A_res_1080p.json` / `ui_A_res_1440p.json` / `ui_A_res_followlocal.json` — A 三态读数
- `ui_legacy_1080P_newA.json` / `ui_legacy_4K_newA.json` — 新主机旧值兼容（4K 落跟随 + 提示一次）
- `ui_oldhost_legacy_cases.json` — 老主机旧值兼容三例（含不空白）
- `ui_session_quality_menu.json` — 真实串流会话画质菜单 res/fps 全量实测
- `ui_settings_video_selects.json` — 设置页视频两项跟随 + 帧率括号

### screens\
- `01_devA_res_fps.png` — A 设备详情页分辨率/帧率下拉
- `02_devI_oldhost_degraded.png` — I 老主机退化页面
- `03_devA_res_1080p.png` — A 选 1920×1080
- `04_devA_res_1440p.png` — A 选 2560×1440
- `05_devA_legacy_4K_to_follow_toast.png` — 旧值 4K 落跟随并提示
- `06_settings_video_two_follows.png` — 设置页只留两项跟随
- `07_session_quality_menu.png` / `07b_session_quality_menu_window.png` — 真实会话画质菜单主窗与独立浮层窗

### scripts\
- `cdp.js` — CDP 连接/取值/截图工具
- `do_stream.js` — 发起 A 真实串流并轮询会话状态的取证脚本
- `q_session_menu.js` — 打开会话画质菜单并导出 res/fps 文本

## 自测与收尾状态

- 语法检查：`main/index.js`、`main/preload.js` 通过 `node --check`；`app/index.html` 内联脚本通过 vm.Script 检查 0 错误。
- 真机验证机型：FROSTIX（控制端 dev 客户端，临时使用后已结束全部 electron/smcore 进程）、A 机 PC-20260803HECV（临时换新 exe 验证，已还原）、I 机 TC572（未换 exe，老主机退化验证）。
- 收尾还原：
  - FROSTIX 客户端配置 `%APPDATA%\SunMoonLink\config.json` 与 `%APPDATA%\sunmoonlink\config.json` 已用备份覆盖恢复，SHA256 均回到 `C7C10D70F8C5289B5EDB3A3BA605845AB26237E0DB609BD568D245AB15B9E297`（原 `opts.res='2K'` 已回）。
  - A 机 `C:\Program Files\SunMoonLink\Sunshine.exe` 已从备份还原为 0.11 版，SHA256 `B444F26CD67E9B5DBEEDBBEBF238154C13FC305B1DE6AB7447BEE0453F7A61E4`，`SunshineService` 重启 Running，47984 可用。
  - TC572 未替换安装 exe、服务仍为 0.11 运行中（其当前用户非管理员，仅 Temp 目录留有下载的新 exe 与备份文件）。
  - 临时 HTTP 文件服务（node PID 32200）已结束。
