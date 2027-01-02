# SunMoonLink 老包 0.13 · 卡 7 收口（撤踢人、口径变更、出包、tag、Release）证据

- 日期：2027-01-02（UTC+8）
- 仓库：`D:\dev\SunMoonLink`（老包，`main`），收口提交 `0.13-6: 收口（版本文档与总账，踢人移出）`，tag `v0.13.0-beta.1`；主机仓 `D:\dev_fork\Sunshine-Foundation`（`sml-base`）HEAD `dd728602`（零新增）
- 结论：主机仓撤回至基线（领先 39、完成 39、差 0；踢人串 0 命中、安装目录/包内无踢人条目）；0.13 收口为纯键盘版本；版本号 `0.13.0-beta.1` / `0.13.0.1`；安装包 223,194,503 B / `FE440E43…D8707D5A`；门禁与包内自查全过；验收 10 冒烟与全版回归通过；踢人步骤不适用（本版不存在）

## 1. 主机仓撤回（先备份再撤）

1. 备份：`git format-patch -1 96856659 --stdout | Out-File -Encoding utf8 C:\sml13_panel\sml-0.13-1-kick.patch`（`C:\sml13_panel\sml-0.13-1-kick.patch`，仓外；另把踢人构建 exe 备份为 `C:\sml13_panel\sunshine-kick-96856659.exe` 仅留档）；另在 `dist\_baseline\sunshine-0.12-host.exe` 留了旧 0.12 基线 exe（不入库）。
2. 撤回前核对：`git log --oneline origin/sml-base..HEAD` 只有 `96856659 0.13-1: 主机侧一键踢人（全局热键 + 暂停接入）` 一笔；`git rev-parse origin/sml-base = dd7286028d2a0bc1597d23473824b825cfb8ddcf`。
3. 撤回：`git reset --hard dd7286028d2a0bc1597d23473824b825cfb8ddcf`（只动本地未推送提交，未 force push 任何已推送内容）。
4. 撤回后核对（全部写入本 README 与主文档）：
   - `git rev-parse HEAD = dd7286028d2a0bc1597d23473824b825cfb8ddcf`；`git rev-list --count upstream/master..HEAD = 39`（开工前 39，差 0）；`git log --oneline origin/sml-base..HEAD` 为空（领先 origin/sml-base 0）。
   - `git status --short` 空；子模块状态 `b1e26f0b4754a178a64a6949b0bb70c5e0d36838 core/third_party/moonlight-common-c`、`f1b2c3b2... third_party/foundation-panel (heads/main)` 与开工前一致，未动。
   - `git grep -n -I -i -E "sml_hotkey|sml-hotkey|kick_all|kick_switch"` 输出为空（0 命中）；对非 `.git/build` 的 `.cpp/.h/.cmake/.iss/.in/CMakeLists.txt` 再次检索同样 0 命中。
   - 安装目录（FROSTIX `C:\Program Files\SunMoonLink`）文件名 `hotkey|kick` 0 命中；`tools` 仅 `sunshinesvc.exe`；安装包内无 `tools\sml-hotkey.exe`、无 `kick_all_hotkey` / `kick_all_pause_seconds`（见第 3 节门禁）；三份配置无踢人配置项。

## 2. 主机 exe 重编（dd728602）

- 配置：`cmake -S . -B build`（UCRT64，Ninja，Release，日志 `build\host-013-cmake.log`，退出 0）→ `cmake --build` / `ninja -C build sunshine`（日志 `build\host-013-build.log`，退出 0）。
- 生成的 `build\build_info_defs.h`：`SUNSHINE_BUILD_COMMIT dd7286028d2a0bc1597d23473824b825cfb8ddcf`，`SUNSHINE_BUILD_IS_DIRTY 0`，`SUNSHINE_BUILD_TIME_UTC 2027-01-02T04:06:49Z`；`build\version.h`：`2027.0102.120646.dd728602`。
- 产物：`D:\dev_fork\Sunshine-Foundation\build\sunshine.exe` = **311,932,678 B**，SHA256 **`100245513910E734287C05F5FC5CFF1854CC0DEDB8D19DEFA30CAC5F2C0694FF`**（0.12 基线对照：同为 311,932,678 B，基线哈希 `6BE62EB9440250032E809F50978C017260A69F4E5F840D40943D7EB33F98FD12`，不同只因内嵌构建标识/时间戳）。
- 二进制 ASCII 串扫描：`/display-modes`、`[FPS-RULE]`、`rule=3_above_display_max` 均为 True；`sml_hotkey`、`sml-hotkey`、`kick_all`、`kick_switch`、`kick_all_hotkey` 均为 False。
- 同步到客户端仓：`host\sunshine.exe` 换成上述产物（同大小同哈希，`tools\host-manifest.json` 新增 `release-0.4-54` 并置 `active`，`release-0.4-53` 及更早保留）；`npm run host:verify` 输出 `host verify OK`（含 active 字节数/哈希核对）。

## 3. 版本号、安装包与硬门禁

- 改动文件（客户端）：`package.json`（`version` → `0.13.0-beta.1`，`build.buildVersion` → `0.13.0.1`，其余未动）、`installer/host-setup.ps1`（`InstalledBy = 'SunMoonLink installer 0.13.0-beta.1 (0.13)'`）、`tools/host-manifest.json`（新增 `release-0.4-54` active，`activeWhy` 写明撤回 0.13-1/同源码重编/无踢人代码）、`docs/0.13-键盘与快捷键及踢人.md`、`docs/0.13-evidence/结论.md`、`docs/0.13-evidence/card7/`（README、scripts、screens）。
- `npm run dist` 日志 `dist\0.13.0-beta.1-build.log`（退出 0）；产物 `dist\SunMoonLink-Setup-0.13.0-beta.1.exe` = **223,194,503 B**，SHA256 **`FE440E43A6D74E2381712A9EEF6A6A348034058C65FDB56E54287AA5D8707D5A`**；`dist\win-unpacked\SunMoonLink.exe` FileVersion `0.13.0.1` / ProductVersion `0.13.0.0`。
- 硬门禁（`docs/0.13-evidence/card7/scripts/package_gate.ps1`，7za 解包至 `dist\_gate7\setup_extract`，`docs/0.13-evidence/card7/logs/gate7_package_scan.txt`）：
  - 包内精确名 `sunshine.exe` count=1：`bytes=311932678`、`sha256=10024551…C0694FF`，`equals_local=True`（与本地 dd728602 构建 `D:\dev_fork\Sunshine-Foundation\build\sunshine.exe` 同 size 同 SHA256）、`equals_old=False`。
  - 全包 194 文件逐个 SHA256：旧 0.12 基线哈希命中 0；新哈希命中 1（`sunshine.exe`）。
  - `*sunshine*.exe/*gui*.exe/*panel*.exe/*hotkey*.exe/*kick*.exe` 全量：2 个（`sunshine.exe`、`tools\sunshinesvc.exe` 3,819,069 B / `3E3F6C4BE17E3E53256D78B0F907657E8F075487A036B60446AD098DB6B76FED`）——**无自建/任何 `sunshine-gui.exe` 面板、无 `sml-hotkey.exe`**；包内全部 `.exe` 7 个：`resources\core\smcore.exe`(1,378,304)、`resources\elevate.exe`(107,520)、`resources\vdd\tools\nefconw.exe`(1,013,624)、`resources\vdd\win11\vulkan_hdr_probe.exe`(334,848)、`SunMoonLink.exe`(250,531,328)、`sunshine.exe`(311,932,678)、`tools\sunshinesvc.exe`(3,819,069)。
  - `bad_name_hits=0`；全包 ASCII+UTF-8 关键字 `sml_hotkey, sml-hotkey, kick_all, kick_switch, kick_all_hotkey, kick_all_pause_seconds, 一键踢人, Kick switch`：`forbidden_string_files_hit=0`。
  - 解包 `resources\host-setup.ps1`：`InstalledBy = 'SunMoonLink installer 0.13.0-beta.1 (0.13)'`。
- asar 扫描（`scripts/asar_scan_013.js`，`logs/gate7_asar_scan.txt`）：`asar package.json version=0.13.0-beta.1`（`build.buildVersion=undefined`，electron-builder 照例剥掉 `build` 段）；entries=31；`asar_sunshine_entries=0`、`asar_gui_entries=0`；asar 内 `sml_hotkey/sml-hotkey/kick_all/kick_switch/kick_all_hotkey/kick_all_pause_seconds/一键踢人` 全 false；UI 常量 `.tabs 40px=true`、`.rtop 45px=true`、`UI_BASE_W=1200=true`、`UI_BASE_H=800=true`。
- 安装目录自查（安装 0.13 后的 FROSTIX）：`hotkey_kick_files=0`；`tools` 仅 `sunshinesvc.exe`；`%APPDATA%\SunMoonLink\config.json`、`C:\Program Files\SunMoonLink\config\sunshine.conf`、`sunshine_state.json` 均 `kick_all=False sml_hotkey=False`。

## 4. 冒烟与全版回归（验收 10）实测

环境：FROSTIX（Win11，控制端，安装 `SunMoonLink-Setup-0.13.0-beta.1.exe`）→ TC572（EasyTier `10.126.126.21`，主机 0.12.0-beta.1 `sunshine.exe 6BE62EB9…`，物理显示器 1 块，当前息屏故内容区黑帧）；反向补证：TC572 安装版 0.12.0-beta.1 客户端 → FROSTIX（本次安装的 0.13 主机新 exe `release-0.4-54`）。测前备份：FROSTIX `C:\sml13\card7_backup\{f_client_config.json,f_host_sunshine.conf,f_host_sunshine_state.json,f_host_apps.json}`，TC572 `C:\sml_13\card7_backup\{t_client_config.json,t_host_sunshine_state.json}`。

| 步 | 操作与读数 |
|---|---|
| 安装 | `SunMoonLink-Setup-0.13.0-beta.1.exe /S`，installer exit=0（自动拉起客户端）；`C:\Program Files\SunMoonLink\SunMoonLink.exe` FileVersion `0.13.0.1`/ProductVersion `0.13.0.0`；注册表 `SunMoonLink 0.13.0-beta.1`；`sunshine.exe` = `10024551…C0694FF`；`SunshineService` Status=Running；应用日志 `[04:16:06.521Z] 应用启动 version=0.13.0-beta.1 packaged=true electron=45.5.0`；`tools` 仅 `sunshinesvc.exe`；`hotkey_kick_files=0`；配置无踢人字段。 |
| 配对 | 安装保留配置：客户端设备 `I`（`dev_1798704437590_1`, host `10.126.126.21`, paired=true, online=true, screens=1）、`A`（192.168.31.178, paired=true, online=true）；`SMLProbe id=dev_1798704437590_1 … status=ok body={"enabled":true,"name":"TC572","status":true}`；起流前 `[SMLClaim] host=10.126.126.21 … duration_ms=83 ok=1 code=- verdict=ok`。 |
| 第一次串流 | 安装版带 `--remote-debugging-port=9333` 启动；CDP 调界面同一入口 `startStreamFlow(false)`（先 `peerDisplaysOf` 读到 1 块物理屏 `{4de9e747-0d22-52c2-97ed-f20f7e9326c8}`）；`ms=163` 建 tab1（`mode=physical`、屏 id 同上）；app `render:mount 拉起 key=tab1 pid=25876 args=--host 10.126.126.21 --pin **** … --width 1920 --height 1080 --fps 60 --display-id {4de9e747-…}`；core `VSTAT recv=549 … 收到=256 解码=255 显示=255 … 帧率=25.6 分辨率=1920x1080`、`VSTAT1 win=1000 dec=25 lost=0 mg=0 mx=0`；截图 `screens/02_first_stream_ready.png`（标题栏 Beta、状态栏「1 个会话 · I 物理屏 · 全部显示器 · 25 fps」）。 |
| 用四键 F | SendInput 注入 `Ctrl+Alt+F`（`scripts/` 同法，见 `C:\sml13\card7_key.ps1`）：app `[04:21:13.047Z] 屏幕模式 -> borderless（只改窗口形态，不重启会话）`；core `disp applied=无边框全屏（会话不变：ses 不重建、参数不动）`；CDP `innerWidth/Height=2560×1440`（dpr 1）；截图 `screens/03_after_ctrl_alt_f.png`。再按一次 F：app `[04:22:52.497Z] 屏幕模式 -> window（只改窗口形态，不重启会话）`、core `disp applied=窗口（会话不变…）`。 |
| 用四键 V | 强制主窗前台后注入 `Ctrl+Alt+V`：CDP 状态 `S.tabs[0].onlyView=true / S.rd.watch=true`；再注入一次 V 恢复：`onlyView=false / rd.watch=false`；core 日志 `ipc watch -> 恢复输入`、`[14.048] input: 系统键捕获 生效（mode=2 fg=1 full=0 pause=0 watch=0 menu=0）`。 |
| 用四键 Enter | 注入 `Ctrl+Alt+Enter`：core `[144.483] I input: 快捷键 Ctrl + Alt + Enter -> 强制释放鼠标（mouseMode=smart，本档内不再自动捕获，直到再按一次 Ctrl + Alt + Enter 或点击画面）`。 |
| 用四键 Q | 注入 `Ctrl+Alt+Shift+Q`：core `收到 Ctrl + Alt + Shift + Q -> 停流并解锁`、`EVT user-stop`、`GP thread stop`、`停止连接 (LiStopConnection) ...`；app `[04:23:15.470Z] [SMLCancel] sent host=10.126.126.21 why=stop:user-stopfkey result=ok`；CDP `tabs=[] active=null remote=false sessions=[]`；截图 `screens/04_after_stop_q.png`（回设备页）；进程 `smcore` 0（`smcore_left=0`）。 |
| 退出 | 主窗 `CloseMainWindow()`：app `[04:23:22.836Z] 应用退出 before-quit reason=window closed`；`SunMoonLink`/`smcore` 进程 0（`after_close left=0`）；仅剩主机 `sunshine`(PID 6816) 与 `sunshinesvc`(PID 34612)。 |
| 再进一次串流 | 重新启动安装版（`--remote-debugging-port=9333`）：`pre_smcore=0`；首次读对端显示器缓存 `ok:false`（刚启动链路未稳）重试后 `ok:true reached:true n:1`；`startStreamFlow` 143ms 建 tab1；app `[04:23:47.026Z] render:mount 拉起 key=tab1 pid=35440 …`；core `VSTAT1 win=1000 dec=26 lost=0 mg=0 mx=0 t=7211`；截图 `screens/05_second_stream_ready.png`。 |
| 第二次 Q / 退出 | 注入 `Ctrl+Alt+Shift+Q`：core `收到 Ctrl + Alt + Shift + Q -> 停流并解锁`；CDP `tabs=[] remote=false sessions=[]`；`smcore_left=0`；`CloseMainWindow()` 后 `after_exit2 app_left=0`；主机进程仍正常。 |
| 反向兼容（0.13 主机新 exe） | TC572 启动其安装版 0.12.0-beta.1 客户端（带 CDP 9333）→ `startStreamFlow(false)` 134ms 建 tab1/2（targets 2 块屏），`smcore` PID 12748 运行；截图存 TC572 `C:\sml_13\card7_shots\06_tc572_to_frostix_host013.png`；关闭客户端后 `left=0`、无 `smcore`；FROSTIX 主机 `sunshine.exe` 版本即 `release-0.4-54`（新哈希）。 |
| 踢人步骤 | 本版不存在：安装目录/安装包无 `sml-hotkey.exe`、无踢人配置/菜单项；验收 10h 记「不适用」。 |

## 5. 测后环境还原

- FROSTIX：重装 `dist\SunMoonLink-Setup-0.12.0-beta.1.exe /S`（installer exit=0，44s）；`C:\Program Files\SunMoonLink\SunMoonLink.exe` FileVersion `0.12.0.1`/ProductVersion `0.12.0.0`；`sunshine.exe` SHA256 `6BE62EB9440250032E809F50978C017260A69F4E5F840D40943D7EB33F98FD12`；`tools` 仅 `sunshinesvc.exe`；关闭自动拉起客户端（client_left=0）→ 停 `SunshineService` → 拷回测前主机的 `sunshine.conf`/`sunshine_state.json`/`apps.json` 与客户端 `config.json` → 起服务（Running，`sunshine` PID 35356 + `sunshinesvc` PID 23420）。还原后哈希：客户端 `config.json` `8C1C67D90B738317BD6CF300F0142ACB7572A016D520B541CD94CFF940547AEC`、主机 `sunshine_state.json` `27F1EBB54139E9B2E2AE5C7B1E878BF027FDA8F3D3BB5B5295135EEA0CB46B49`，与备份一致。
- TC572：未安装新包、主机服务全程未停未改；临时启动的客户端已关闭（left=0）、`%APPDATA%\SunMoonLink\config.json` 已拷回备份（SHA256 `07E9186BA6B8C4784FE48E610BC78C590BE47B430C1B85E5C09FDF54329B31B7`）；主机进程 `sunshine`/`sunshinesvc` 正常。

## 6. 本卡结论

- 验收 10 主项 **通过**（子项 10a–10g、10i 通过 8；10h 不适用（本版不存在））。
- 0.13 总账（含验收 1–9 既有证据）：主项 10 条 = 通过 7 / 不通过 0 / 未验证 0 / 不适用 3；子项 37 条 = 通过 27 / 不通过 0 / 未验证 0 / 不适用 10；角色补测 4 条（另计）= 通过 1 / 未验证 1 / 不通过 0 / 不适用 2。
- 遗留：L1 踢人整条移出随「面板版托盘化」后续版本；L2 R2 需物理按键补证（未验证）；L3 AV1 洋红彩块归 0.26「客户端杂项」待定性（解码链路 vs 色彩空间）；L4 5b/5c reason 可区分性未排版本待裁决（详见主文档第九节）。
- 待总规划裁决：无新增阻断项；仅 L2 补证归属与 L4 是否排版本两项待确认。
