# SunMoonLink 0.12 · 卡 10/11 验收证据（三条尾巴复测 + 全版回归）

- 日期：2027-01-01；控制端 FROSTIX（安装版 0.12.0-beta.1，`C:\Program Files\SunMoonLink\`）；被控端 A 机 PC-20260803HECV（192.168.31.178，2560×1440@180 档）、I 机 TC572（10.126.126.21，1920×1080@100）。
- 源码 HEAD `c8b3fdd`（0.12-7）；安装包 `dist\SunMoonLink-Setup-0.12.0-beta.1.exe` **223,191,684 B / SHA256 `E9AD2FB50B5EF7FDC2B1BC783AD31EAC6946505813E8AB5A5012300D3C684622`**（本卡前后各核一次，未变）。
- 本卡全程**未改代码、未重打包、未升版本号、未修任何已记缺陷**；只落证据与脚本（`scripts\`）。

---

## 一、任务 A：三条尾巴在安装版上复测

### A-1 尾巴 1：重复 release 日志 —— **通过**

1. 步骤：A 机设备页起会话 tab1 → 点标签 × 关掉（走 `stop:unmount` → `releaseHost`）→ 读 `core-build\t07-render.log` 新增行并等 10 s 再看有没有补写 timeout 行。
2. 正常场景读数（`logs\A1_t07_new_lines.txt`）：
   - `13:26:40.056Z [render] release(192.168.31.178) why=stop:unmount | 热键键位: 释放鼠标=Ctrl + Alt + Enter | 停流=Ctrl + Alt + Shift + Q` —— 同名 release 行**只出现一条**（合并成一段多行日志）；之后 10 s 内无 `timeout=` 行。
3. 超时场景（另测一次：A 机入站阻断 47984 + 计划任务恢复，读数 `logs\A1_timeout_events.log`、`logs\A1_timeout2_t07_release_lines.txt`）：
   - `13:32:43.105Z release(192.168.31.178) why=stop:unmount | 热键键位…`（起）
   - `13:32:53.092Z release(192.168.31.178) why=stop:unmount timeout=10000ms`（**恰一条**）
   - `13:32:53.095Z release(192.168.31.178) why=stop:unmount exit=null tail=热键键位: 释放鼠…`（收尾一条）
   - 无第二条 timeout、无重复 release 头。A 机防火墙 / 规则 / 计划任务测后已还原。
4. 结论：**通过**。

### A-2 尾巴 2：fps 文案（独立窗口）—— **通过**（另记 1 条缺陷候选，只记不修）

1. 步骤：起 tab11 会话 → 把标签拖成独立窗口（detached）→ 在无 fps 数据的瞬间读独立窗 chrome 状态栏（`__chromeState()` 的 `cFps` 格）。
2. 读数（`logs\A2_tail2_detach_v3_fresh.json`、`logs\A2_tail2_detach_v3_stdout.txt`、`screens\A2_tail2_detached_nofps.png`）：
   - 无 fps 数据时：`cFps` 文本为空、整格 `display:none`，**不出现「— fps」**；
   - 有数据时（detach 前 `rstat`：`A 物理屏 · … 22 fps …`）：fps 正常显示，不受影响；
   - 主窗状态栏行为与之前一致（仍显示「— fps」占位）。
3. 结论：**通过**。
4. **缺陷候选（只记不修）**：独立窗会话约 1.5–2 分钟后（core 日志超过 64 KB，`readLogTail(logPath, 64*1024)` 把「协商结果」行滚出尾部），独立窗标题栏 / 状态栏的 fps 与分辨率读数消失（`logs\A2_detached_chrome_after64k.txt`、`logs\A2_detached_title_after64k.txt`）。

### A-3 尾巴 3：关活动标签 —— **通过**

| 场景 | 操作 | 读数（logs） | 结论 |
|---|---|---|---|
| 关右侧活动标签（tab5，左邻 tab4 在） | 点 tab5 的 × | `A3_01_after_close_tab5.json`：tabs=[4]、active=4、remote=true、view=host、sess[4].sameObj=true/mounted=true/ready=true（**未重挂载**，同会话对象延续） | 留左邻 |
| 关最左活动标签 | 点 tab4 的 × | `A3_03_after_close_leftmost_tab4.json`：tabs=[6]、active=6、remote=true、sess[6].sameObj=true/mounted=true｜取原右侧第一个 | 通过 |
| 只剩一个标签再关 | 点 tab6 的 × | `A3_04_after_close_last_tab6.json`：tabs=[]、active=null、remote=false、sessionKeys=[]（回设备页；`A3_04b_device_page_settled.png`） | 通过 |

截图：`screens\A3_00_two_tabs_active_right.png`、`A3_01_after_close_active_tab5_to_left_tab4.png`、`A3_02_two_tabs_active_left_tab4.png`、`A3_03_after_close_leftmost_tab4_to_tab6.png`、`A3_04_after_close_last_tab_to_device_page.png`、`A3_04b_device_page_settled.png`；t07 日志增量 `logs\A3_01_t07_new.txt`、`A3_03_t07_new.txt`、`A3_04_t07_new.txt`（关活动标签不触发新 mount/release）。

---

## 二、任务 B：（最高x）替代取证 —— **通过**

| 控制端 | 会话 | 画质菜单帧率下拉 | 分辨率下拉 | 主机 `/display-modes` 统计 |
|---|---|---|---|---|
| FROSTIX → A 机 | tab12，2560×1440@60 | 11 项全带「（最高 180）」：沿用设置（60 帧）、跟随被控端（最高 180）、跟随控制端（最高 180）、30/60/90/120/144/165/180 帧（最高 180）、240 帧（最高 180，置灰）；`跟随被控端（最高 180）` | 27 项 = 3 特殊 + 24 宽高，列表内无刷新率文字 | `count=151`、去重宽高 **24**、各宽高最高刷新率均为 **180**（`logs\B_display_modes_A.txt`） |
| FROSTIX → TC572 | tab13（I 机），1920×1080@60 | 11 项全带「（最高 100）」；240 帧置灰 | 22 项 = 3 特殊 + 19 宽高（与去重宽度数一致） | `count=98`、去重宽高 **19**、最高 **100**（`logs\B_display_modes_TC572.txt`） |

- 截图：`screens\B_A_fps_dropdown_full.png`（整屏含完整下拉）、`B_A_fps_dropdown_crop.png`（440×540 裁切，11 项与置灰的 240 帧清晰）；`screens\B_TC572_fps_dropdown_full.png`、`B_TC572_fps_dropdown_crop.png`。
- 菜单读数原文：`logs\B_menu_A_read.json` / `B_menu_TC572_read.json`；菜单项矩形：`logs\B_menu_A_rects.json` / `B_menu_TC572_rects.json`。
- 结论：**A 机 =「最高 180」、TC572 =「最高 100」**，x 随该块屏的真实模式走，不是写死常量 → **通过**。
- 按卡**不重测**「随分辨率重算」（卡 8 已定性：环境无两档最高不同的屏，记未验证）。

---

## 三、任务 C：改档过渡提示读数 —— **通过**

会话：tab14，A 机物理屏（2560×1440@60 HEVC，1920×1080）。改档用 `scripts\taskC_change.js` 在画质菜单里设置 pref 并派发 change；同时录屏（ffmpeg gdigrab 12 fps 全桌面）并在主窗左区采样帧亮度；`t0` = change 事件时刻。

| 项 | C1 分辨率：跟随被控端 → 1920×1080 | C2 帧率：60 帧 → 90 帧 |
|---|---|---|
| 中央状态提示 | **有**；文案「画质改动 · 正在自动重连…」（kind=conn） | **有**；同一文案「画质改动 · 正在自动重连…」 |
| 提示出现耗时 | **16 ms**（t0 后 5 ms 开始 apply，16 ms 首次可见） | **11 ms** |
| 附加提示 | 底部 toast「分辨率已改为单独设：1920×1080」 | — |
| 画面转黑 → 自动出画面 | t0+150~233 ms 起转黑；主进程 `render:status` 首次 ready **4795 ms**（1920×1080@60 HEVC，budget 10000）；录屏首个非黑帧 t0+**4650 ms** | t0+193 ms 起转黑；首次 ready **4839 ms**（1920×1080@90）；录屏首个非黑帧 t0+**4860 ms** |
| 提示消失 / 恢复后状态 | 抽帧 t0+4.63 s 画面已回来但提示仍在（f4）；t0+5.03 s 提示消失、画面正常、状态栏 23 fps（f5） | t0+4.90 s 已无提示且画面在（f4）；t0+5.30 s 画面正常、状态栏 33 fps（f5） |
| 主进程日志 | `QUALITY apply key=tab14 type=res old=跟随被控端 new=1920×1080 source=overlay via=remount result=ok old_pid=28196 new_pid=9704 elapsed_ms=3182`；新挂载 args `--width 1920 --height 1080 --fps 60` | `QUALITY apply key=tab14 type=fps old=60 帧 new=90 帧 source=overlay via=remount result=ok old_pid=9704 new_pid=10776 elapsed_ms=3237`；args `--fps 90` |
| 录屏 / 抽帧 | `screens\C1_res_change.mp4`（32 s，5,094,724 B）、`C1_contact_sheet.png`、`C1_f0_before_t0-0.17.png`、`C1_f1_prompt_t0+0.23.png`、`C1_f2_prompt_t0+1.03.png`（中央提示+toast 清晰）、`C1_f3_prompt_t0+3.00.png`、`C1_f4_prompt_t0+4.63.png`、`C1_f5_t0+5.03.png`、`C1_f6_t0+6.03.png`、`C1_after_ready_mainwin.png` | `screens\C2_fps_change.mp4`、`C2_f0_t0+0.10.png`、`C2_f1_t0+1.00.png`、`C2_f2_t0+3.00.png`、`C2_f3_t0+4.50.png`、`C2_f4_t0+4.90.png`、`C2_f5_t0+5.30.png`、`C2_f6_t0+6.00.png`、`C2_f7_t0+10.0.png` |
| 原始读数 | `logs\C1_res.json`、`C1_res.summary.json`、`C1_luma_left.txt` | `logs\C2_fps.json`、`C2_fps.summary.json`、`C2_luma_left.txt` |

- 判据对照：两次都是「**有提示 + 自动出画面 + 不卡死不留黑屏**」（恢复后画面正常、状态栏帧率继续走），过渡时长本身不作为判据 → **通过**。
- 测量口径备注（备查）：主窗非全屏时 `syncChrome()` 在无提示时发 `api.sync({on:false})`，chrome 页 DOM 会残留上一次 `prompt` 文案，所以采样 summary 里的 `lastPromptMs/promptClearMs/firstPromptText` 不能直接引用；「提示何时出现」以 `chrPromptSeq` 的 `[可见]` 条目为准，「提示何时消失」以录屏抽帧为准。

---

## 四、任务 D：全版回归（逐条打勾）

| # | 项 | 抽/未抽 | 读数与结论 |
|---|---|---|---|
| D1 | 三处下拉（会话画质菜单、设备详情页、设置页）无死档；设置页只剩两个跟随档；分辨率列表按当前标签那屏真实模式、去重、面积降序、无刷新率文字、悬停给刷新率集合 | **抽了（全走）** | ✅ 会话菜单（A 机，`logs\D1_menu_titles_A_session.json`）：res 27 / fps 11 / bps 9 项全可选无死档（240 帧为设计内置灰）；每个 res 项 `title` 为 `可选刷新率：180 / 165 / 144 / 120 / 75 / 60 Hz · 最高 180 Hz`（1920×1080 为 `180/165/144/120/75/60/59/50`）；`logs\D1_compare_A.json`：uniqWH=24、allMax=180、menuWHCount=24、`orderOk=true`、`sortedByArea=true`、`menuTextHasHz=0`、`titleOk=true`、`titleMismatch=[]`，前五 2560x1440/2532x1170/2560x1152/2252x1170/1920x1200，末三 800x600/640x480/720x400。设备详情页（`logs\D1_selects_after_close.json`）三处 select 27/11/9 项，文本与 title 与菜单一致。设置页→视频（`logs\D1_settings_video_selects.json`）：`res` 仅 2 项「跟随被控端 / 跟随控制端」；`fpsSel` 10 项各带（最高 180），240 帧置灰；`bps` 8 项 + 自定义；其余无死档 |
| D2 | 每档带「（最高x）」；本机上限档置灰、被控端上限档不置灰 | **抽了** | ✅ A 机各档（最高 180）、TC572 各档（最高 100）（见任务 B）；240 帧在两台及三处都置灰（title「超出当前屏幕刷新率」，依据本机 180 Hz）；180 帧不置灰（被控端上限档不置灰） |
| D3 | 旧值兼容：`'1080P'` → 自动对到 1920×1080；`'4K'` → 落跟随并只提示一次 | **抽了（设备级实测 + 源码核对）** | ✅ 把 A 设备 pref 写成 `{resMode:'own',res:'1080P'}` 启动 → 打开 A 设备页后磁盘变 `res:'1920x1080'`，下拉选中「1920×1080」，无 toast（`logs\D3_step1_*.json`）。写 `'4K'` → 打开 A 设备页即落 `{resMode:'follow',res:null}`，toast「原设置的分辨率在被控端不存在，已改为跟随」（opacity 1 → 2 s 后 0）（`logs\D3_step2_after_openA*.json`）；再重启不写配置打开 A → **toast 为空（不再提示）**（`logs\D3_step2b_restart_again.json`）。测后配置已还原（`logs\D3_restored_config.json`）。源码核对：设备级 `ensureResCompat()` + `LEGACY_RES_ALIAS={'720P':[1280,720],'1080P':[1920,1080],'2K':[2560,1440],'4K':[3840,2160]}`；不命中 → follow + toast 并落盘 |
| D4 | 会话内改三项（分辨率 / 帧率 / 码率）确认生效链 | **抽了** | ✅ res、fps：见任务 C（`QUALITY apply … via=remount result=ok`，新挂载 args 带新宽高/帧率，`render:mount … --width 1920 --height 1080 --fps 60` / `--fps 90`，`logs\D4_quality_mount_args_res_fps.txt`、`logs\D4_app_log_quality_lines.txt`）。bps（`logs\D4_bps.json`）：改 20 Mbps → `QUALITY apply key=tab14 type=bps old=自动 new=20 Mbps … via=bitrate_api result=ok kbps=20000 http=200 session_kept=1 elapsed_ms=6`，toast「码率已应用到当前会话（20 Mbps）」，主窗提示「正在应用码率…」。**观察（不作判据失败）**：渲染层 `status.budgetKbps` 9→119 ms 读到 20000，约 2685 ms 后被主进程下一条 `render:status`（来自 core 日志「协商结果」请求 10000 kbps）覆盖回 10000——状态栏预算显示会被协商快照覆盖；主机端现网值未核（A 机 `/bitrate` GET 需参数，返回 400 Missing bitrate parameter） |
| D5 | 老主机兜底抽样：退成「当前模式一条」、无括号、不崩不空白 | **抽了（A 机真换 0.11 基线 exe 实测，已还原）** | ✅ 做法：FROSTIX 起临时静态服（已停）→ A 机取 0.11 基线 `sunshine-0.11-host.exe`（B444F26C…F7A61E4，311,682,432 B）替换后启服务。读数：老主机 `/display-modes` HTTP 404；`/displays` count=1（current_mode 2560×1440@180）。客户端设备页 res 下拉 **4 项** = 跟随被控端 / 跟随控制端 + **单条 `2560×1440`**；fps 11 项**全部无括号**（240 帧仍按本机 180 置灰）；页面不崩不空白（`logs\D5_old011_display_modes.txt`、`D5_old011_displays.txt`、`D5_devicepage_selects_oldhost.json`、`D5_oldhost_menu_read.json`）。连老主机起会话 tab1 ready 2560×1440@60 HEVC。**观察**：会话进行中 `/displays` count=0（DXGI 占用），故老主机会话中画质菜单 res 只有 3 项（两个跟随 + 继承，无具体宽高条目）——「当前模式一条」仅在设备页成立（`logs\D5_old011_displays_insession.txt`、`D5_oldhost_menu_read.json`）。测后已换回 0.12 exe（哈希 `6BE62E…FD12`，Running，47984 Listen） |
| D6 | 卸载保留抽样 + 装回 + 服务 Running + 配对可用 | **抽了** | ✅ 见下方「D6 详情」 |
| D7 | 已知缺陷只确认不修 | **抽了 3 条** | ✅ 见下方「D7 详情」：三条**均仍存在**，都没修 |

### D6 详情：静默卸载保留 + 装回

- 卸载前哈希（`logs\D6_before_hashes.txt`）：`apps.json 0FE6BB2D…A11315`、`sunshine.conf 6BD1D1FC…091B7E`、`sunshine_state.json FA7C8CA0…43E0D6`、`credentials\cacert.pem B0B27FE3…5B0B6`、`credentials\cakey.pem FB19818C…BE82`、`client.crt 9A7646BA…053980`、`client.key 1E9621D2…8F5E3A`、`client.uid 450BAEEC…03EE`、`%APPDATA%\SunMoonLink\config.json DCA50AFA…F8FBA`；安装包哈希同卡面一致。
- 卸载：关客户端后 `"C:\Program Files\SunMoonLink\Uninstall SunMoonLink.exe" /S`，**exit=0，17.5 s**；`SunMoonLink.exe` / `sunshine.exe` / `resources` 均删除，服务已注销，注册表卸载项清空，安装目录只剩 `config\`（`logs\D6_uninstall_result.txt`）。
- 卸载后核对（`logs\D6_after_uninstall_hashes.txt`）：上列 9 个保留文件 **全部仍在、哈希全部 SAME**（含 credentials 两张 pem、客户端三件套）。
- 装回：`dist\SunMoonLink-Setup-0.12.0-beta.1.exe /S` → 安装完成（进程起于 22:04:18–21），服务 **Running**，客户端自动拉起；`SunMoonLink.exe` FileVersion 0.12.0.1 / ProductVersion 0.12.0.0（`8725E512…6B92F6`，250,531,328 B），`sunshine.exe` **`6BE62EB9…3F98FD12`**（311,932,678 B），注册表 `SunMoonLink 0.12.0-beta.1`（`logs\D6_reinstall_result.txt`）。
  - 备注：`Start-Process -Wait` 因安装器自动拉起的客户端进程树而一直不返回，安装本身已正常结束；非安装失败。
- 装回后（`logs\D6_after_reinstall_hashes.txt`）：除 `sunshine_state.json` 外 7 项仍 SAME；`sunshine_state.json` 变为 `11C6447D…26780A` —— 是装回后新服务启动时自己重写的（卸载后当下仍是 SAME；结构里 `uniqueid / sml_pairing_salt / sml_pairing_verifier / sml_device_name / sml_peers / named_devices` 都在）。
- 配对可用：以 `--remote-debugging-port=9333` 重起客户端 → 打开已配对的 A 机设备页 → 起会话成功 **tab1 ready 2560×1440@60 HEVC，状态栏 23 fps**（`logs\D6_after_reinstall_pair_stream.json`、`D6_after_reinstall_state.json`）。验证后客户端已关闭，服务保持 Running。

### D7 详情：已知缺陷只确认不修（三条均仍存在）

1. **首次点「开始串流」被吞**：重启客户端、进 A 设备页、等显示器缓存过期后点一次 `[data-act="stream"]` → 1.5 s 后 `tabs:[]、sessions:0、remote:false`（没建会话）；**再点一次**才建 tab1 并 ready（`logs\D7_O1_click1.json`、`D7_O1_click2.json`，后一次读到的 toast 为「正在读取被控端显示器列表，请稍候」）。→ **仍存在**。
2. **关视频后标签不关留黑屏**：会话中调 `videoUnmount(1)` → 1.8 s 后 `tabs:[1]、remote:true、active:1、sessions:0`，画面为黑屏 + 中央「正在连接…」，标签仍在，需点标签 × 才关闭（`logs\D7_O4_unmount.json`、`screens\D7_O4_after_unmount.png`）。→ **仍存在**。
3. **设备页露源码注释**：设备页文本里再次出现 `/* 0.7-C C5：旧 /sml/vdd/* 的 vdd_needs_manual 横幅与「清除标记并重试」已移除（…） */` 原文（`logs\D1_selects_after_close.json`、`logs\D5_devicepage_selects_oldhost.json`）。→ **仍存在**。

### 哪条抽了、哪条没抽

- 抽了：D1、D2、D3、D4、D5、D6、D7（全部）。
- 按卡不做 / 未重做：随分辨率重算（卡 8 记未验证）；卡 8 / 卡 9 已通过项（验收 2 后半、规则②③、窗口四档含 175%+DSR、真断网、DSR 处置、老主机兜底＝卡 6 验收 5）；打包门禁未重跑（只核了安装包哈希）。
- 本卡没有把任何没测到的项写成通过。

---

## 五、收尾

| 项 | 结果 |
|---|---|
| 安装包 | 已用同一包装回；`dist\SunMoonLink-Setup-0.12.0-beta.1.exe` 223,191,684 B / SHA256 `E9AD2FB50B5EF7FDC2B1BC783AD31EAC6946505813E8AB5A5012300D3C684622`（与卡面一致，未重打包） |
| FROSTIX 服务 | `SunshineService` **Running**（`C:\Program Files\SunMoonLink\sunshine.exe` = `6BE62EB9440250032E809F50978C017260A69F4E5F840D40943D7EB33F98FD12`，311,932,678 B） |
| A 机服务 | `SunshineService` **Running**，exe = `6BE62EB9…3F98FD12`（311,932,678 B），47984 Listen |
| TC572 服务 | `SunshineService` **Running**，exe = `6BE62EB9…3F98FD12`（311,932,678 B），47984 Listen |
| 配对可用 | 装回后从 FROSTIX 连 A 机起会话成功（tab1，2560×1440@60 HEVC，ready，23 fps） |
| 临时物清理 | 老主机基线静态服已停（8799 不再监听）；`screens\_tmp_*.png` 临时抽帧已清；A 机 `C:\sml_card10\` 余留 0.11/0.12 备份 exe 与还原脚本（未删） |

**一句话确认：全程没改代码、没重打包、没升版本号、没修任何已记缺陷，也没把未测项写成通过。**

---

## 附：本卡新增/改动脚本（均在 `scripts\`）

`taskC_change.js`（改档采样）、`compare_modes.js`、`serve_baseline.js`、`expr_menu_titles.js`、`expr_dump_selects.js`、`expr_nav_settings_video.js`、`expr_close_menu.js`、`expr_close12.js`、`expr_close13.js`、`expr_close14.js`、`expr_close1b.js`、`expr_d3_probe.js`、`expr_d3_probe_short.js`、`expr_click_stream_once.js`、`expr_o4_unmount.js`、`expr_close_cur.js`。
