# SunMoonLink 老包 v0.12 · 卡 6/8 · 主线真机验收记录

日期：2027-01-01　控制端：FROSTIX（N 机）　被控端：A = PC-20260803HECV（192.168.31.178）、TC572（10.126.126.21）
被测包：SunMoonLink-Setup-0.12.0-beta.1.exe（223,191,272 B，SHA256 B278DE5E…8FD4A）

## 结论（先说结果）

**验收没做完，卡 6 在验收 2 就卡住：三处阻断（F1/F2/F3）导致验收 2 后半、验收 3、验收 4 全部无法按卡执行。已按卡规定停手、未改代码、未重打包，两侧环境已全部还原。**

| 项 | 状态 |
|---|---|
| 环境准备（四条读数） | 完成（含 DSR 开/关、虚拟屏建/删证据） |
| 验收 1 主机新接口 `/display-modes` | 通过 |
| 验收 2 分辨率下拉 | **阻断（F1）**：下拉条数/去重一致、不含刷新率能验；「连虚拟屏下发所选宽高」验不了 |
| 验收 3 （最高x） | **未执行（阻断 F1+F2）** |
| 验收 4 四条帧率规则 | **未执行（阻断 F1+F2+F3）** |
| 验收 5 老主机兜底 | 完成（下拉降级 OK；另见观察 O2） |
| 验收 6 主线回归 | 部分完成（异常见 O1/O3/O4） |
| 「全部显示器（一路覆盖全部屏）」 | 不适用（产品无此形态） |

---

## 一、环境准备

1. **三台装 0.12.0-beta.1，主机 exe 核对**
   - A：`C:\Program Files\SunMoonLink\sunshine.exe` 311,932,678 B，SHA256 `6BE62EB9440250032E809F50978C017260A69F4E5F840D40943D7EB33F98FD12`，SunshineService Running，47984 Listen。
   - TC572：同上哈希 6BE62E…8FD12，Running，47984 Listen（收尾复核：`logs\48_TC572_final_state.txt`）。
   - FROSTIX：客户端 SunMoonLink.exe 为 0.12.0-beta.1。
2. **FROSTIX 开 DSR → 3840×2160**
   - 开前（`logs\00_display_before_dsr.txt`）：NVIDIA GeForce RTX 4060 Laptop GPU 当前 2560×1440@180（另一块 GameViewer Virtual Display Adapter 2560×1600@180）。
   - 开后（`logs\dsr\18_after_set_4k_current.txt`、`23_dsr_summary.txt`）：`CURRENT \\.\DISPLAY1: 3840x2160@59 bpp=32`，模式表 TOTAL 316（含 3840×2160: 59,60,75,120,144,165,180）。NVIDIA App 全局设置行显示「DSR - 因数 因数 2.25x；平滑度 33%」（截图 `logs\dsr\shots\22_nvapp_dsr_row_on.png`）。目的：让客户端 4K 档在 1440p 屏上不被置灰。
   - **关闭证据见第五节收尾**。
3. **A 加扩展虚拟屏并配两档**
   - 用 vddctl（A `C:\sml_c5\vddctl.ps1`）CREATEMONITOR 得 Zako HDR，`device_id={323d7396-bf62-51d4-8f3a-28902591f133}`，显示名 `\\.\DISPLAY106`；SETMODES 成 {1920×1080@240}、{3840×2160@60} 两档。
   - `GET /display-modes?device_id={323d7396…}` → count=2；`GET /displays` 见 `logs\20_A_displays_before_destroy.txt`：该屏 current_mode 1920×1080 refresh_hz 240 max_fps 240（count=2，物理屏 H27T22C 当时 2560×1440@180）。
   - **删除证据见第五节收尾**。
4. 被控端当前显示模式一律读 `GET /displays` 的 `current_mode`。

---

## 二、验收 1：主机新接口 `GET /display-modes?device_id=`

1. **真实请求与返回（A 物理屏 H27T22C，`{5a4ae058-e393-5593-8f46-7d02e0010631}`）**，全文 `logs\02_A_display_modes_physical_H27T22C.txt`：
   ```
   GET http://192.168.31.178:47984/display-modes?device_id={5a4ae058-e393-5593-8f46-7d02e0010631}
   HTTP 200
   {"count":151,"device_id":"{5a4ae058-e393-5593-8f46-7d02e0010631}","display_name":"\\\\.\\DISPLAY1","friendly_name":"H27T22C",
    "modes":[{"height":480,"refresh_hz":59,"width":640},{"height":480,"refresh_hz":60,"width":640},{"height":480,"refresh_hz":75,"width":640}, …]}
   ```
   - 模式总条数 **151**；宽高去重后 **24** 组。
   - 虚拟屏（Zako HDR）同接口：**count=2**（1920×1080@240、3840×2160@60）。
2. **换另一块屏内容不同**：TC572 物理屏 24B1XH2（`{4de9e747-0d22-52c2-97ed-f20f7e9326c8}`，`logs\02_TC572_display_modes_physical_24B1XH2.txt`）：**count=98**，去重 19 组；模式表开头 640×480 : 50/59/60/73/75/100，与 A 的 H27T22C（640×480 : 59/60/75/120/144/165/180）不同。**条数 151 / 98 / 2 三处不同**。
3. **失败口径实测（不会用空数组冒充成功）**
   - 缺参 `GET /display-modes` → HTTP 400 `{"error_code":"invalid_request","status_code":400,"status_message":"Missing device_id parameter","success":false}`（`logs\03_A_display_modes_no_param.txt`）
   - 虚构 id `{00000000-…}` → HTTP 404 `{"device_id":"{00000000-0000-0000-0000-000000000000}","error_code":"display_not_found","status_code":404,"status_message":"Display not found","success":false}`（`logs\03_A_display_modes_bogus_id.txt`）
   - 老主机（0.11）没有此路由 → HTTP 404，XML `<root status_code="404"/>`（`logs\40_old011_display_modes.txt`）

---

## 三、验收 2：分辨率下拉 —— 前半通过、后半阻断（F1）

- **已验**：N 机能连上 A（物理屏）后，会话画质浮层里的分辨率下拉（`logs\33_c6_session_quality_menu_A_physical.json.txt`）：**res 27 项 = 3 个特殊项（沿用设置（跟随被控端）/跟随被控端/跟随控制端）+ 24 个宽高**，正好等于 `/display-modes` 宽高去重后的 **24**。前 6 条宽高按值从大到小：`2560×1440、2532×1170、2560×1152、2252×1170、1920×1200、1920×1080`——无重复宽高，选项文案里没有刷新率。
- **阻断 F1（卡在第 1 步：连被控端那块虚拟屏）**：
  - N 机选 A 的 vddctl 虚拟屏（`\\.\DISPLAY106`，`{323d7396…}`）点开始串流 → 客户端短暂挂出 tab（`logs\10_stream_to_virtual_display_try1.txt`），随即失败，界面报「主机上没有可启动的应用」。
  - A 主机日志铁证（`logs\A_host_log_1829_vdd_owner.txt`）：
    ```
    18:29:46.875 Launch session will use specified display: {323d7396-bf62-51d4-8f3a-28902591f133}
    18:29:46.888 [VDD-OWNER] 拒绝 destroy monitor：本会话没有创建过该虚拟屏（本进程尚未创建过虚拟屏）
    18:29:47.391 [VDD-OWNER] 拒绝 set session mode：目标 Zako 显示器不是本会话创建的
    18:29:47.391 Error: VDD SETMODES IOCTL failed for 2560x1440@60 [session.cpp:745]
    18:29:47.391 Error: Failed to update the VDD mode list [session.cpp:501]
    18:29:48.394 Warning: Display configuration failed …
    18:29:48.397 Error: Requested output [] could not be resolved for encoder probing [video.cpp:5514]
    ```
  - 根因（源码只读核对）：`D:\dev_fork\Sunshine-Foundation\src\display_device\vdd_utils.cpp`（0.7-B0 H2）用 `sml_vdd_session_monitor_is_ours` 只认本进程自己创建的虚拟屏；而 `parsed_config.cpp` 只要所选屏 friendly_name 为 Zako 就走 use_vdd→prepare_vdd。**产品不接受外部（vddctl）建好的虚拟屏作为会话目标**，卡里「用 vddctl 建屏、配两档、让 N 机连它」的测试前提和 0.7-B0 归属守卫冲突。
  - 另有能力冲突：产品自建虚拟屏模式表来自 `vdd_mode_list::plan_modes`（vdd_settings.xml 分辨力 × 全局刷新率 + 会话刷新率 的叉乘），A 的 XML 5 个分辨力 × {60,90,120,144,165,240}+30，**给不出卡里期望的「4K 最高 60 / 1080p 最高 240」**，即使改走产品自建虚拟屏，验收 3/4 的数字也对不上。
- 因此「选 1920×1080 下发并读会话实际分辨率」在虚拟屏这条路上无法执行；在物理屏上则撞上 F3（见下）。

---

## 四、验收 3（最高x）与验收 4（四条帧率规则）—— 未执行

- **未执行**，原因：F1（目标虚拟屏连不上）；F2（会话进行中读不到 `current_mode`）；F3（会话浮层改值不生效）。没有做任何「模拟黑屏/假读数」替代，也不把未跑的项目记为通过。
- 对照表（如实填「未执行」）：

| 规则 | 选值 | 对方当前值 | 实测后显示模式 | 黑屏次数 | 重复次数 |
|---|---|---|---|---|---|
| ① 选 ≤ 对方当前刷新率 | — | — | 未执行（阻断 F1/F2/F3） | — | 0 |
| ② 选 > 对方当前且 ≤ 该宽高最高 | — | — | 未执行 | — | 0 |
| ③ 选 > 该宽高最高 | — | — | 未执行 | — | 0 |
| ④ 跟随被控端 | — | — | 未执行 | — | 0 |

- 相关阻断事实：
  - **F2**：0.12 会话进行中 `GET /displays` 返回 `{"count":0,"displays":[]}`（`logs\34_A_displays_before_res_change.txt`），主机日志 `DuplicateOutput() test failed [0x80070057]`（`display_names()` 只收 DXGI duplication 自检通过的输出，捕获占用导致自检失败→空列表）；`/display-modes` 会话中仍 200（count=151，`logs\35_A_display_modes_during_session.txt`）。→ 卡里「用 /displays current_mode 读会话内显示模式」在会话中读不到；客户端设备页同时显示「0 屏 被控端没有报告任何显示器」。
  - **F3**：会话画质浮层（独立置顶窗 `index.html?menu=1`）里把 res 改成 1920x1080 并派发 change → 主窗 `onControl` 对 `menuMidMap` 里的游离节点设值后 `dispatchEvent('change')` 冒泡不到主窗 document 的委托，`setStreamPref` 没被调用，`S.streamPrefs` 仍是 inherit，被控端显示模式零变化。**疑似 0.12.0-beta.1 会话内画质浮层的分辨率/帧率/码率选择全程静默无效**，验收 6 的「改分辨率→改帧率」也就走不通。

---

## 五、验收 5：兜底（A 换 0.11 老主机，已还原）

1. 把 `dist\_baseline\sunshine-0.11-host.exe`（311,682,432 B，SHA256 `B444F26CD67E9B5DBEEDBBEBF238154C13FC305B1DE6AB7447BEE0453F7A61E4`）覆盖 A 的 sunshine.exe → SunshineService Running，47984 Listen（PID 6656），`/displays` 200 count=1，`/display-modes` → 404 XML（`logs\40_old011_display_modes.txt`）。
2. N 机连它一次：
   - 设备页下拉（`logs\41_old011_devpage.json.txt`、`logs\42_old011_devpage_selects.json.txt`）：分辨率 4 项 = 沿用设置（跟随被控端）/ 跟随被控端 / 跟随控制端 / **2560×1440（当前模式一条）**；帧率 11 项（沿用设置（60 帧）…240 帧）**全无「（最高 x）」括号**；无报错框、无空白、无崩溃。
   - 会话浮层同等降级（`logs\45_old011_session_menu.json.txt`）：res 4 项 / fps 11 项，无括号。
   - 会话建立成功（`logs\43_old011_stream_A_result.json.txt` tab id=2，`logs\os_44_old011_session_small.jpg`）。
   - **观察 O2**：这次会话解码帧在走（客户端状态栏 HEVC 2560×1440、dec 31 fps、shown 311 帧），但连续两次系统截屏（`logs\os_44…png`、`logs\os_45…png`）画面区是黑的；同期 A 本机截屏（A 机 `C:\sml_card6\logs\A_desktop_1845.jpg`）桌面正常。状态栏显示「物理屏·未选屏幕」。记作待查项（0.12 客户端连 0.11 老主机画面为黑 / 或老主机 HDR 采集问题，未定论）。
3. 已换回 0.12 并核对：见第六节收尾。

---

## 六、验收 6：主线回归（在 0.12 主机 + A 物理屏上实测）

- 安装（三台）、配对（A↔FROSTIX、TC572↔FROSTIX 均已配）、串流（A 物理屏，`logs\31_c6_stream_A_physical_result.json.txt`、截图 `logs\os_32_session_small.jpg`：A 桌面画面可见，状态栏 32 fps）→ 改分辨率/改帧率 **走不通（F3）** → 退出：关标签后 tabs=[]、remote=false、smcore 退出；关主窗后无 SunMoonLink.exe / smcore 残留（仅 FROSTIX 自己的 sunshine 服务）。
- **观察 O1（首点被吞）**：重启客户端后第一次点「开始串流」不建 tab，只弹 toast「正在读取被控端显示器列表，请稍候」（`startStreamFlow` 里 `peerDisplaysOf(d)` 在 3s TTL 过期时返回 pending 直接 return；`logs\shot_after_stream_click.png`、`logs\30_c6_stream_A_physical.json.txt` 为此次点击后状态 remote=false）；冷却期内再点或先现读 /displays 写缓存才成功。
- **观察 O3（注释泄漏到界面）**：设备页文本里露出源码注释原文：`/* 0.7-C C5：旧 /sml/vdd/* 的 vdd_needs_manual 横幅与「清除标记并重试」已移除（旧路由在主机 0.7-B0 退场， 官方 display_device 路径下不存在手动恢复标记）。 */`（见 `logs\41_old011_devpage.json.txt` 的 text 字段）。
- **观察 O4**：`videoUnmount(1)` 后 tab 仍留着显示黑屏「物理屏·未选屏幕」（`logs\36_after_unmount.png`），点标签 `[data-act=closetab]` 才干净关闭。
- 「全部显示器（一路覆盖全部屏）」：**不适用（产品无此形态）**。

---

## 七、兜底机与三端还原后状态

- **A 机还原**：sunshine.exe 换回 0.12 → 311,932,678 B，SHA256 `6BE62EB9440250032E809F50978C017260A69F4E5F840D40943D7EB33F98FD12`；SunshineService **Running**（PID 1756），47984 Listen。`logs\47_A_final_state.txt`：`/displays` count=1（仅 H27T22C，current_mode 2560×1440 refresh_hz 180 max_fps 180，vdd state=ready）。注：vddctl 删虚拟屏后 Windows 把 A 物理屏掉到了 60Hz，已恢复 180Hz。
- **TC572**：未改动，仍 6BE62E…8FD12 / Running / 47984 Listen（`logs\48_TC572_final_state.txt`）。
- **FROSTIX 收尾**（`logs\49_frostix_closing_state.txt`）：
  - DSR 已关：NVIDIA App 全局设置「DSR - 因数」行显示「关」（`logs\dsr\40_final_desktop_small.jpg`、`42_final_desktop_wp_small.jpg`；取消勾选过程 `logs\dsr\crop36.png`→`crop37.png`→`38_dsr_off_applied_small.jpg`）。提示：2.25 选项在弹窗「旧版缩放」分区里，需滚动才能看到。
  - 桌面已回 **2560×1440@180**（`logs\dsr\41_final_mode.txt`：`CURRENT \\.\DISPLAY1: 2560x1440@180`），模式表 TOTAL 379、不再含 3840×2160。备注：切分辨率后 Wallpaper Engine 动态壁纸未重绘，桌面空白区暂黑，属壁纸软件自身问题。
  - 客户端已退出：SunMoonLink.exe 0 个、smcore 0 个；FROSTIX 自己的 sunshine 服务（被控端）照常运行；分发用 node 临时服务已停。
- **虚拟屏已删**：`logs\20_A_displays_before_destroy.txt`（count=2，含 DISPLAY106 Zako HDR）→ DESTROYMONITOR → `logs\21_A_displays_after_destroy.txt`（count=1，仅 H27T22C，vdd state=ready）；收尾再读 `logs\47_A_final_state.txt` 仍 count=1、vdd ready。

---

## 八、待拍板

1. F1/F2/F3 是否作为阻断缺陷另立缺陷卡（F1 虚拟屏归属守卫 vs 外部建屏；F2 会话中 /displays 空列表；F3 会话浮层画质选择静默无效，最严重，直接影响主线功能）。
2. 验收 3/4 是否允许改用「产品自建虚拟屏（扩展/独占虚拟屏）」或物理屏来验证机制（读数不会是卡里写的 4K=60 / 1080p=240，而是 XML 叉乘出来的值），或等 F1/F3 修完再按原卡补测。
3. 观察 O1（首点被吞）、O3（源码注释泄漏到界面）、O4（卸载视频后 tab 不关）、O2（0.11 老主机会话画面黑）是否入缺陷清单。

## 附：文件索引

- `logs\`：00/01/02/03（安装与接口）、10（虚拟屏串流尝试）、20/21（虚拟屏删除前后）、30–36（0.12 物理屏会话与画质菜单）、40–45（老主机兜底）、46/47/48/49（还原与收尾）、`A_host_log_1829_vdd_owner.txt`（F1 主机日志）、`os_*.png` 系统级截屏
- `logs\dsr\`：DSR 开/关过程截图与原分辨率裁剪（30–42、crop*)、模式下表枚举、`shots\` 为开启过程
- `scripts\`：ui.ps1（FROSTIX 点击/截屏）、disp.ps1（显示模式枚举/切换）、shrink.ps1（缩图）、hostget.js（主机接口 GET）、serve_dist.js（分发）、c6_*.js（CDP 驱动客户端）
