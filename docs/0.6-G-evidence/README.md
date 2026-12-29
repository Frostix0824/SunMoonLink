# SunMoonLink 0.6-G 补验证据（0.6.3-C1.5-l 光标通道发包失败降级分支，临时分支注入）

> 性质：**发布后补验**。基线：仓库 `D:\dev\SunMoonLink`，分支 `main`，基线提交 `f974b1c26525775a75c73ea7b45b93f00cfe2248`（0.6-F 之后）；子模块 `core/third_party/moonlight-common-c` gitlink 保持 `f007641bd148a0d2f3b611178f4f606facb9156b`（工作区显示 `m` 属设计内状态，未提交）。`package.json` 未改（`version` 仍 `0.6.3-beta.1` / buildVersion `0.6.3.1`），未重出包，未动 tag 与 Release。
> 注入方式：从基线拉本地临时分支 `test/0.6g-degrade-inject`，仅在该分支工作区对 `core/src/sml_input.cpp` 一处做最小注入并编译注入版 `smcore.exe`（1,363,968 B，SHA256 `36AA46E02670AF395D48F1C0C06AE26EFDC0E268A820E91917958061FE1C8644`），放临时目录/仅用于 dev 模式验收；测后删除本地分支，注入代码与注入版产物均未进 `main`、未进 tag/Release/安装包。dev 使用位置 `core/build/Release/smcore.exe` 已还原为测试前原件（SHA256 `939FB51100A619FBAA648459753C7CD938D8B3A065DA81CD760558B5810E6B89`），构建临时目录 `core/build/temp-0.6g` 已删除。客户端设置已还原并校验 SHA256 一致。
> 日期：2026-12-29（UTC+8）。客户端：FROSTIX dev 模式（`electron .`，`packaged=false`，Electron 45.5.0，加载 `core/build/Release/smcore.exe`）；被控端：A 机 PC-20260803HECV（192.168.31.178，0.6.3-beta.1 主机，`SunshineService` / `SMLVddAssistant` Running，单屏 2560x1440）。

## 一、前置事实（只读核对）

1. 降级逻辑在 `core/src/sml_input.cpp` 的 `InputPump::UpdateHostCursorState()`（785-854）：第一判据是握手能力位 `kHostCursorFeatureCursorShape=0x40`（`LiGetHostFeatureFlags()` 读一次，缺失则本会话不置 `hostCursorCapable_`）；第二判据是 `LiSendCursorModePacket(1)` 的返回值，失败按 `kHostCursorRetryMs=500ms` 重试，连续 `kHostCursorFailMax=3` 次或自首次失败累计 `kHostCursorFailWindowMs=1500ms` → `hostCursorDegraded_=true`，停发、本机箭头隐藏、打一条 `LOGW` 降级日志、不再重试（关键行 805-830）。
2. 降级后的可见行为在 `core/src/sml_input.cpp` 1208-1226（卡面约 1203-1222）：`smartDegraded = !hostCursorCapable_ || hostCursorDegraded_`，`hideLocal = !clientSem || (mmNow == Smart && smartDegraded)`；智能档降级时置真，本机箭头隐藏，回到旧行为（只显示被控端箭头）。
3. 0.6.3-B 时期的注入开关 `SML_CURSOR_MODE_FAIL` 已按收口要求删除，`main` 上现为 0 命中：`git grep -n -I -E "SML_TEST_CURSOR_MODE_FAIL|CURSOR_MODE_FAIL" -- . ':!docs'` → `exit=1 lines=0`，分段 `core/src`、`tools`、`main`、`app`、`installer`、`build`、`package.json`、`.github` 均 `hits=0`（`logs/switch_search_code.txt`）。
4. 仓库根 `.gitignore:17` 的 `*.log` 全局忽略规则会挡住证据目录日志：`git check-ignore -v docs/0.6-G-evidence/logs/*.log` 输出 `.gitignore:17:*.log`（`logs/gitignore_check_before.txt`）。已在根 `.gitignore` 末尾追加例外规则 `!docs/0.6-G-evidence/logs/*.log`（第 111 行），与该批证据放进同一提交。
5. 基线复核：`git rev-parse HEAD` = `f974b1c26525775a75c73ea7b45b93f00cfe2248`；`git submodule status` 指向 `f007641bd148a0d2f3b611178f4f606facb9156b`；`package.json` `version=0.6.3-beta.1`；`dist\SunMoonLink-Setup-0.6.3-beta.1.exe` 222,967,634 B，SHA256 `49E5C57F3E597309207DD766769C9DE93FFBD3BC5AD4653E9A26C4DE6B7EACE1`。

## 二、三态总账

| 项 | 内容 | 结论 | 关键读数 | 证据 |
|---|---|---|---|---|
| a | 注入范围 | **通过** | 临时分支 diff 仅 `core/src/sml_input.cpp` 一处（+5/-1 行：805 行 `LiSendCursorModePacket(1)` 前读 `SML_TEST_CURSOR_MODE_FAIL`，存在且不为 `0` 时返回值按 `-1` 且不真实发送；其余逻辑一行未改，无编译宏）；patch 已存档；`cmake --build core\build --config Release --target smcore` exit 0，注入版 `smcore.exe` 1,363,968 B / `36AA46E0…1C8644` | `patch/degrade-inject.patch`、`logs/build_inject.log`、`logs/build_inject_hash.txt` |
| b | 重试行为 | **通过** | 能力位 `LiGetHostFeatureFlags=0xc8c3 cursor_shape(0x40)=1` 后，`[0.744] W` 首次失败日志「每 500ms 重试…连续 3 次或累计 1500ms 未成功即本次会话降级」；`[1.753] W` 降级日志「连续 3 次，自首次失败 1009ms」＝两次 500ms 重试间隔共 3 次尝试后达门槛（失败日志按源码只在首次失败与降级各打一条） | `logs/inject_degraded_excerpt.txt`、`logs/inject_degraded_full.log` 174/184 行 |
| c | 降级日志 | **通过** | 出现含「连续 3 次」的降级行：`[1.753] W [输入][主机光标] 本地光标通道开启请求发送失败（连续 3 次，自首次失败 1009ms）：本次会话降级，停发 0x5509，隐藏本机箭头回到旧行为（只显示被控端箭头），不再重试`；会话不崩，VSTAT 持续 `err=0 lost=0`、帧率 25.6–26.3 fps、分辨率 2560x1440（至 1551 帧以上）；`Ctrl+Alt+Shift+Q` 停流后 `render:stop reason=user-stopfkey stopReason=user`、`render:mount 退出 code=0`，标签页回到主页面 | `logs/inject_degraded_excerpt.txt` 184 行、`logs/inject_degraded_full.log`、`logs/stop_hotkey_app_lines.txt`、`screens/05_after_stop_hotkey.png` |
| d | 降级可见效果 | **通过** | 降级后 `画面内本机光标 隐藏（档位=smart 显示本机箭头=1 智能相对=0 已释放=0 降级=1 能力位=1 激活=1 暂停=0 浮层=0 画面内=1 锁定=0）`；本机光标信息：画面内 `pt=1280,700 flags=1 hCur=0xAA20179 arrow=0x10005 isArrow=False`（隐藏光标非标准箭头），移出画面外 `pt=300,900 hCur=0x10005 isArrow=True`（恢复标准箭头）。截图 `03_degraded_inside_picture.png` 与其放大裁切 `crop_cursor_1281_701_x4.png` 在指针位置仅见**一个**主机画出的箭头（主机从未收到 0x5509 mode=1，继续按默认画光标），本机硬件箭头已隐藏，无同框双箭头；移动并点击后主机落点随动（`落点 1753,414`、`按键 1 / 原始 down 1 / up 1`、`累计绝对发送 21`），`04_degraded_after_move_click.png` 与 `crop_after_move_1501_621_x4.png` 仍为单个主机箭头，画面与操作正常 | `logs/cursor_hide_inside.txt`、`logs/cursor_hide_outside.txt`、`logs/inject_degraded_full.log`、`screens/03_degraded_inside_picture.png`、`screens/crop_cursor_1281_701_x4.png`、`screens/04_degraded_after_move_click.png`、`screens/crop_after_move_1501_621_x4.png` |
| e | 恢复 | **通过** | 去掉 `SML_TEST_CURSOR_MODE_FAIL` 重启客户端（新 Electron 进程），智能档新会话日志 `[0.671] 会话能力位 … cursor_shape(0x40)=1`、`[0.730] 智能档：已发本地光标通道开启请求（IDX_CURSOR 0x5509 mode=1，载荷 {1,1,0,0}；首帧已到，主机将停画光标）`，全会话无「发送失败 / 降级」行；画面内本机光标 `pt=1280,700 flags=1 hCur=0x10005 isArrow=True`（标准本机箭头可见），截图 `crop_recover_1281_701_x4.png` 指针位置无主机绘制箭头（主机已停画）；停流后 `输入线程退出：已发本地光标通道关闭请求（IDX_CURSOR 0x5509 mode=0，返回 0）` | `logs/recover_normal_excerpt.txt`、`logs/recover_normal_full.log`、`logs/recover_cursor_inside.txt`、`logs/recover_stop_app_lines.txt`、`screens/06_recover_normal_inside_picture.png`、`screens/crop_recover_1281_701_x4.png` |
| f | 清理干净 | **通过** | 本地测试分支 `test/0.6g-degrade-inject` 已删（`git branch --list` 仅 `* main`），无远端临时分支；`main` 上 `core/src/sml_input.cpp:805` 已还原为 `const int cursorSendRc = LiSendCursorModePacket(1);`，开关全仓代码搜索 0 命中（`exit=1 lines=0`）；`HEAD` 仍 `f974b1c…`；`dist\SunMoonLink-Setup-0.6.3-beta.1.exe` SHA256 仍 `49E5C57F…ACE1`（match_expected=True）；客户端配置还原 SHA256 `10957F53…BB010`，无残留进程；`core/build/Release/smcore.exe` 还原为 `939FB511…E6B89` | `logs/switch_search_code.txt`、`logs/release_pkg_sha256.txt`、`logs/client_config_restore_verify.txt`、`backup/config.before.json`、`backup/config.after_restore.json` |
| g | 入库完整 | **通过** | 提交后 `git ls-files 'docs/0.6-G-evidence/**'` 与第五节目录文件清单逐项一致（33 个文件：README + 32 项证据），`.log` 两个全在库 | 第五节清单、提交后 ls-files 核对输出 |
| h | 文档 | **通过** | 本 README；`docs/0.6-大版本总账.md` 第四节第 5 条（C1.5-l）改为补验通过，第十节保留 0.6-E、0.6-F 原文并追加 0.6-G 段落，同步未验证余量说明（补掉 C1.5-l 后余 1 条：g2） | 本文件、`docs/0.6-大版本总账.md` |

## 三、逐项说明

### a. 注入范围（通过）

- 在 `test/0.6g-degrade-inject` 上对 `core/src/sml_input.cpp` 的 `UpdateHostCursorState()` 只改一处，patch 原文（`patch/degrade-inject.patch`）：

```diff
@@ -802,7 +802,11 @@ void InputPump::UpdateHostCursorState() {
         if (hostCursorChannelOn_) return;
         if (hostCursorLastTryMs_ > 0.0 && now - hostCursorLastTryMs_ < kHostCursorRetryMs) return;
         hostCursorLastTryMs_ = now;
-        const int cursorSendRc = LiSendCursorModePacket(1);
+        // 0.6-G 临时注入（仅测试分支，不进 main）：环境变量 SML_TEST_CURSOR_MODE_FAIL 存在且不为 "0" 时
+        // 直接把返回值当 -1（不真实发送）；其余逻辑一行不改。
+        const char* testFailEnv = std::getenv("SML_TEST_CURSOR_MODE_FAIL");
+        const bool testFailInject = testFailEnv && testFailEnv[0] && std::strcmp(testFailEnv, "0") != 0;
+        const int cursorSendRc = testFailInject ? -1 : LiSendCursorModePacket(1);
         if (cursorSendRc == 0) {
             hostCursorChannelOn_ = true;
             hostCursorFailLogged_ = false;
```

- 编译：先用 `node tools/apply-vendor-patches.js --check` 确认 `[vendor-patch] OK 全部补丁已应用（moonlight-common-c-audio.patch、moonlight-common-c-cursor.patch）`；再 `cmake --build core\build --config Release --target smcore`（VS2022 生成器，exit 0，`smcore.vcxproj -> D:\dev\SunMoonLink\core\build\Release\smcore.exe`），无新增编译宏。构建日志 `logs/build_inject.log`；注入版哈希 `logs/build_inject_hash.txt`：`injected smcore len=1363968 sha256=36AA46E02670AF395D48F1C0C06AE26EFDC0E268A820E91917958061FE1C8644`。
- 注入版只用于 dev 模式（`main/index.js` 550-652：未打包时 `STREAM_EXE = core/build/Release/smcore.exe`，验收时 `Win32_Process` 命令行确认 `D:\dev\SunMoonLink\core\build\Release\smcore.exe … --host 192.168.31.178`）。未打包、未覆盖 `dist\` 任何发布包。

### b. 重试行为（通过）

- 启动 dev 客户端前设置 `SML_TEST_CURSOR_MODE_FAIL=1`，在设置页把鼠标模式切为「智能」（`button[data-act='seg'][data-key='mouseMode'][data-val='智能']` 点击后 class=`on`），再点「开始串流」连 A 机。
- 注入会话核心日志（`logs/inject_degraded_full.log`，dev 路径 `core/build/stream-ui.tab1.log`）关键行：

```
161: [   0.685] I [输入][主机光标] 会话能力位 LiGetHostFeatureFlags=0xc8c3 cursor_shape(0x40)=1 → 智能档/主控端档走主机光标通道（0x5509 mode=1）
174: [   0.744] W [输入][主机光标] 本地光标通道开启请求发送失败（控制流未就绪或未加密？），每 500ms 重试，不回退快捷键路径；连续 3 次或累计 1500ms 未成功即本次会话降级
184: [   1.753] W [输入][主机光标] 本地光标通道开启请求发送失败（连续 3 次，自首次失败 1009ms）：本次会话降级，停发 0x5509，隐藏本机箭头回到旧行为（只显示被控端箭头），不再重试
```

- 读数：首次失败 `0.744s` → 降级 `1.753s`，间隔 `1009ms`（两次 500ms 重试间隔，共 1 次初试 + 2 次重试 = 3 次失败），与 `kHostCursorRetryMs=500ms`、`kHostCursorFailMax=3` 一致。源码失败日志有限流（`hostCursorFailLogged_`），只在首次失败打重试行、达到门槛打降级行。

### c. 降级日志（通过）

- 降级行原文见上 184 行，含「连续 3 次」与「本次会话降级，停发 0x5509，隐藏本机箭头回到旧行为」。
- 会话未崩：降级后 VSTAT 持续输出（`err=0 lost=0`，帧率 25.6–26.3 fps，分辨率 2560x1440，`收到` 从 263 增长到 1551+）；`logs/inject_degraded_excerpt.txt` 收录 161/174/184/185 及多条 VSTAT。
- 停流正常：按停流键 `Ctrl+Alt+Shift+Q`（`scripts/send_keys.ps1`）后，`logs/stop_hotkey_app_lines.txt`：
  - `700: [2026-12-29T07:41:33.661Z] [INFO] render:stop key=tab1 reason=user-stopfkey stopReason=user pid=26796`
  - `702: [2026-12-29T07:41:33.868Z] [INFO] render:mount 退出 key=tab1 code=0 signal=null`
  - 标签页关闭回到主页面（`screens/05_after_stop_hotkey.png`，CDP 读 `tabs=["主页面"]`、页面出现「开始串流」）。
- 说明：`logs/inject_degraded_full.log` 为停流前复制的注入会话核心日志快照（停流后该 dev 路径会被下一次会话覆盖），停流/退出以同一次会话的主进程日志与截图如上存档。

### d. 降级可见效果（通过）

- 降级时日志 `185: [1.753] I input: 画面内本机光标 隐藏（档位=smart 显示本机箭头=1 智能相对=0 已释放=0 降级=1 能力位=1 激活=1 暂停=0 浮层=0 画面内=1 锁定=0）`。
- 本机光标状态（`GetCursorInfo` + `LoadCursor(IDC_ARROW)` 对比，`logs/cursor_hide_inside.txt` / `logs/cursor_hide_outside.txt`）：
  - 指针移入画面内 `pt=1280,700 flags=1 hCur=0xAA20179 arrow=0x10005 isArrow=False`（隐藏用非标准箭头）；
  - 指针移出画面外 `pt=300,900 flags=1 hCur=0x10005 arrow=0x10005 isArrow=True`（恢复系统标准箭头）。
- 截图证据：
  - `screens/03_degraded_inside_picture.png`（全屏截图）与 `screens/crop_cursor_1281_701_x4.png`（指针位置附近 200x200 放大 4 倍）：指针 `1280,700` 处只有一个主机绘制箭头（主机坐标 `1282,586` 经 2560x1440 帧映射到画面窗 `680,427 + 1200x672` ≈ 屏幕 `1281,701`），本机箭头已隐藏，无同框双箭头。
  - 操作正常：真实 `SendInput` 绝对移动到 `1500,620` 并点击（`scripts/input_client.ps1 -MoveTo 1500,620 -Click`），客户端日志 `[输入] 绝对模式 … 落点 1753,414 -> 归一化 44893,18854 … 按键 1 / 滚轮 0 … 原始 down 1 / up 1 … 累计绝对发送 21`；`screens/04_degraded_after_move_click.png` 与 `screens/crop_after_move_1501_621_x4.png` 在新位置仍只见单个主机箭头。
- 机理核对：注入在 `LiSendCursorModePacket(1)` 前直接返回 `-1`，主机从未收到 `0x5509 mode=1`，故主机保持默认绘制光标；客户端置 `hostCursorDegraded_=true` → `smartDegraded=1` → `hideLocal=1` 隐藏本机箭头，因此画面内只出现被控端/主机光标一个箭头，无本机+主机双箭头。

### e. 恢复（通过）

- 退出注入进程后不设置 `SML_TEST_CURSOR_MODE_FAIL` 重新以 dev 模式启动客户端（新 Electron 进程），智能档连接 A 机（`logs/recover_normal_full.log`）：
  - `161: [0.671] I [输入][主机光标] 会话能力位 LiGetHostFeatureFlags=0xc8c3 cursor_shape(0x40)=1 → 智能档/主控端档走主机光标通道（0x5509 mode=1）`
  - `173: [0.730] I [输入][主机光标] 智能档：已发本地光标通道开启请求（IDX_CURSOR 0x5509 mode=1，载荷 {1,1,0,0}；首帧已到，主机将停画光标）`
  - 全文无「本地光标通道开启请求发送失败」/「本次会话降级」行；VSTAT `err=0 lost=0` 正常；停流后 `416: [37.517] I [输入][主机光标] 输入线程退出：已发本地光标通道关闭请求（IDX_CURSOR 0x5509 mode=0，返回 0）`。
- 指针移入画面内（`logs/recover_cursor_inside.txt`）：`pt=1280,700 flags=1 hCur=0x10005 arrow=0x10005 isArrow=True`（本机标准箭头可见）；`screens/06_recover_normal_inside_picture.png` 与 `screens/crop_recover_1281_701_x4.png` 指针位置无主机绘制箭头（主机已停画），恢复单本机箭头。
- 恢复会话停流主进程日志（`logs/recover_stop_app_lines.txt`）：`render:stop key=tab1 reason=user-stopfkey stopReason=user pid=4108`、`render:mount 退出 key=tab1 code=0 signal=null`。

### f. 清理干净（通过）

- 测试分支已删：`git checkout main` 后 `git branch -D test/0.6g-degrade-inject`，`git branch --list` 仅 `* main`；未创建远端临时分支。
- `main` 源文件还原：`git checkout -- core/src/sml_input.cpp` 后 `core/src/sml_input.cpp:805` 为 `const int cursorSendRc = LiSendCursorModePacket(1);`；`git status --short` 仅 `m core/third_party/moonlight-common-c`（设计内）与未提交的证据目录；`git diff --stat` 无源码改动；`git rev-parse HEAD` 仍 `f974b1c26525775a75c73ea7b45b93f00cfe2248`。
- 开关搜索（`logs/switch_search_code.txt`）：`git grep -n -I -E "SML_TEST_CURSOR_MODE_FAIL|CURSOR_MODE_FAIL" -- . ':!docs'` → `exit=1 lines=0`；分段 `core/src`/`tools`/`main`/`app`/`installer`/`build`/`package.json`/`.github` 均 `hits=0`。说明：本证据目录的 `patch/degrade-inject.patch` 与本 README 按卡要求留档注入名，属 `docs` 历史证据（沿用 0.6.3-C3 口径，代码与脚本生产路径 0 命中）。
- 发布包复核（`logs/release_pkg_sha256.txt`）：`dist\SunMoonLink-Setup-0.6.3-beta.1.exe` 222,967,634 B，mtime 2026-12-29 13:29:03，SHA256 `49E5C57F3E597309207DD766769C9DE93FFBD3BC5AD4653E9A26C4DE6B7EACE1`，`match_expected=True`。
- 客户端还原（`logs/client_config_restore_verify.txt`）：`%APPDATA%\SunMoonLink\config.json` 按 `backup/config.before.json` 覆盖回，SHA256 `10957F5332B60A7F55D9B4947B3C99F3444053FE43AEBE633047B61C4D7BB010`，残留进程 `left=0`；`core/build/Release/smcore.exe` 还原原件 SHA256 `939FB51100A619FBAA648459753C7CD938D8B3A065DA81CD760558B5810E6B89`；`core/build/temp-0.6g` 已删除（`Test-Path=False`）。

### g. 入库完整（通过）

- `.gitignore` 例外已加，`.log` 全在库（`logs/build_inject.log`、`logs/inject_degraded_full.log`、`logs/recover_normal_full.log` 共 3 个）随证据提交进库。
- 提交后 `git ls-files 'docs/0.6-G-evidence/**'` 实测 33 个文件，与第五节清单 33 项逐项一致（README + 32 项证据，含 2 个 `.log`）。

### h. 文档（通过）

- 本 README；`docs/0.6-大版本总账.md`：
  - 第四节第 5 条（0.6.3-C1.5-l）由未验证改为**已补验通过（临时分支注入模拟）**，写明注入只走 `test/0.6g-degrade-inject`、连续 3 次/1009ms 降级、隐藏本机箭头只显示主机箭头无同框双箭头、恢复后正常发 `mode=1`，以及清理后 main 开关 0 命中与发布包 SHA256 未变；
  - 第十节保留 0.6-E、0.6-F 段落原文不动，末尾追加 0.6-G 段落并同步未验证余量说明：0.6-G 补掉 C1.5-l 后，账上未验证余 **1 条（g2）**。
- 未改 `docs/0.6.3-总账.md` 与 `docs/0.6-输入与外设.md` 原文。

## 四、取证方式与边界说明

- 注入仅存在本地临时分支工作区，未在 `main` 产生代码提交；注入读取的环境变量只在 dev Electron 进程启动时设置一次，未写入任何脚本/配置/安装包。
- 客户端 dev 核心日志路径为 `core/build/stream-ui.tab1.log`（非打包态 `main/index.js` 的 `sessionLogPath` 设计）；关键行摘录与完整快照已归档到 `logs/`。截图由 `scripts/shot.ps1`（CopyFromScreen 系统抓屏）采集；本机光标可见性用 `GetCursorInfo`/`LoadCursor` 判定；输入使用真实 `SendInput`（`scripts/input_client.ps1`）与组合键（`scripts/send_keys.ps1`）。
- 主机侧只读：仅确认 `SunshineService`、`SMLVddAssistant` 为 Running 与屏幕为 1 屏 2560x1440，未改主机程序、配置与驱动（本次未改 `apps.json`）。
- 未打包、未覆盖 `dist\SunMoonLink-Setup-0.6.3-beta.1.exe`、未动 tag 与 Release、未改 `package.json`、未改 `docs\0.6.3-总账.md` 与 `docs\0.6-输入与外设.md`。0.6-G 提交只含 `docs\0.6-G-evidence\`、根 `.gitignore` 例外规则行、`docs\0.6-大版本总账.md`。

## 五、证据目录文件清单（33 项）

- `README.md`（本文件）
- `backup/config.before.json`（测试前客户端配置备份，SHA256 `10957F53…BB010`）、`backup/config.after_restore.json`（还原后副本，哈希一致）
- `patch/degrade-inject.patch`（注入改动唯一 patch，仅 `core/src/sml_input.cpp` 一处）
- `logs/build_inject.log`、`logs/build_inject_hash.txt`
- `logs/inject_degraded_full.log`、`logs/inject_degraded_excerpt.txt`
- `logs/stop_hotkey_app_lines.txt`、`logs/recover_stop_app_lines.txt`
- `logs/cursor_hide_inside.txt`、`logs/cursor_hide_outside.txt`、`logs/recover_cursor_inside.txt`
- `logs/recover_normal_full.log`、`logs/recover_normal_excerpt.txt`
- `logs/switch_search_code.txt`、`logs/release_pkg_sha256.txt`、`logs/client_config_restore_verify.txt`、`logs/gitignore_check_before.txt`
- `scripts/cdp.js`、`scripts/ui_click.js`、`scripts/shot.ps1`、`scripts/input_client.ps1`、`scripts/send_keys.ps1`
- `screens/00_start.png`
- `screens/01_inject_degraded_fullscreen.png`
- `screens/03_degraded_inside_picture.png`
- `screens/04_degraded_after_move_click.png`
- `screens/05_after_stop_hotkey.png`
- `screens/06_recover_normal_inside_picture.png`
- `screens/crop_cursor_1281_701_x4.png`
- `screens/crop_after_move_1501_621_x4.png`
- `screens/crop_recover_1281_701_x4.png`
