# 0.6.4-E 证据：锁定/系统键捕获态下释放与停流热键不响应

- 基线：`D:\dev\SunMoonLink`，分支 `main`，基线提交 `d2e5e46002b70a940dfa9e7b7d800b9cb04d04be`（0.6.4-出包）。
- 子模块 `core/third_party/moonlight-common-c` gitlink 保持 `f007641bd148a0d2f3b611178f4f606facb9156b`（工作区原有 vendor 脏改动未 stage/未提交）。
- 范围：只改 `core/src/sml_input.h`、`core/src/sml_input.cpp`、`core/src/smcore_main.cpp`；只建 dev 构建。未改热键默认值、三档语义、默认档与按钮顺序、HUD/日志现有前缀，未改 0.6.4-A/B/D 与出包证据原文；未改 `package.json`、未出包、未建 tag/Release、`dist` 下 0.6.4-beta.1 与 0.6.3-beta.1 两包未动；未改主机程序与主机配置（A 机 `apps.json`、`sunshine.conf`、`sunshine.exe` 哈希复核不变）。

## 结果速览（逐条三态）

| 项 | 状态 | 结论 |
|---|---|---|
| a 复现 | 通过 | 未改码 dev 构建在 Host 档锁定中按 `Ctrl+Alt+Enter` 无 HUD、无 core 热键日志、鼠标不释放；与 0.6.4-出包证据 g 项一致 |
| b 取证 | 通过 | 钩子吞掉 Enter(0x0D)/Q(0x51) 时 `GetAsyncKeyState` 恒 0；Ctrl/Alt/Shift 放行为 PASS 且异步状态正常更新 |
| c Host 档修复后 | 通过 | `Ctrl+Alt+Enter` 出现释放 HUD、鼠标恢复、再按恢复捕获；热键窗口主机端 0 条 0x0D |
| d 智能相对态修复后 | 通过 | 进入相对态判据与日志已记录；释放/恢复表现与 c 一致，热键窗口主机端 0 条 0x0D |
| e 停流热键 | 通过 | Host 锁定与智能相对态按 `Ctrl+Alt+Shift+Q` 均直接关标签页、无断开提示、不自动重连；主机端无 0x51 |
| f 吞键保持 | 通过（附卡面括号冲突说明） | Host 锁定下 Alt+Tab/Win/Alt+F4 本地被吞、Electron 保持前台/未被关，按既有口径转发主机；锁定态单按 Enter 行为与修改前一致。卡面括号“主机端计数 0”与既有产品口径及 0.6.4-出包 f3 通过证据冲突，详见下文 f 项 |
| g Client 档回归 | 通过 | Client 档释放/恢复正常；画面内打字主机逐键收到；Alt+Tab 切记事本打字主机 0 条；F1–F24 与小键盘 Enter 转发与修改前一致 |
| h 文档 | 通过 | 本 README、总账第十一节追加段、`.gitignore` 日志例外均已落盘 |

## 修改内容

### 根因（b 项实测确认）

系统键捕获生效时，`LowLevelKeyboardProc` 中 `HotkeyMatchesVk(rel/stop, vk)` 命中热键主键后直接 `return 1` 吞掉。被吞键不更新系统异步键状态，而 `Tick()` 的释放热键判定与 `smcore_main.cpp` 主循环的停流热键判定用的是 `MatchHotkey()` + `AsyncKeyDown(主键)`，对 Enter(0x0D)/Q(0x51) 恒为假，因此不触发。修饰键 Ctrl(0xA2/0xA4 等) 并未被热键分支吞掉，走 `CallNextHookEx` 放行，异步状态正常。

### 最终实现

- `core/src/sml_input.h`
  - public 增加 `bool ConsumeHotkeyStopPending()`、`bool HookInstalled() const`。
  - private 增加 `bool hookHotkeySwallowedDown_[256]`、`std::atomic<bool> hotkeyReleasePending_`、`hotkeyStopPending_`、`hookInstalled_`。
- `core/src/sml_input.cpp`
  - `LowLevelKeyboardProc`：只要 `self` 存在（不再因捕获未生效提前返回）就跟踪热键主键的物理按下/抬起边沿（按归一化 `vk` 记录 `hookHotkeySwallowedDown_[vk]`）；按下匹配且此前未按下时置对应 `pending`，抬起或二次按下时清 latch。**只在物理按下沿置一次 pending**；捕获生效（`sysKeysCaptureActive_`）时命中的主键按下/抬起照旧 `return 1` 吞掉；捕获未生效时不吞键、原样 `CallNextHookEx`，但状态照常跟踪，确保“释放态按住热键恢复捕获”后系统继续送来的自动重复 keydown 不会被当成第二次按下。钩子回调只做状态记录，不释放鼠标、不关标签页、不写日志。
  - `Tick()` 释放热键：`hookPressed = hookInstalled_ ? hotkeyReleasePending_.exchange(false) : false`，`pollPressed = !hookInstalled_ && combo && !caeComboPrev_`，触发条件 `pollPressed || hookPressed`；删除捕获关闭时对 `hookHotkeySwallowedDown_` 的 `memset`，避免跨捕获边界的同一次按住被拆成两次。
  - 钩子安装成功/失败与卸载时维护 `hookInstalled_`；钩子存在时只认钩子路径 pending，钩子不在（Client 档等无钩子场景）才退回 AsyncKeyDown 轮询，保证一次按下只触发一次。
- `core/src/smcore_main.cpp`
  - 停流轮询块同样按 `ip->HookInstalled()` 做来源互斥：有钩子消费 `ConsumeHotkeyStopPending()`，无钩子才用 `combo && !comboPrev`；触发后 `EVT user-stop`、日志「收到 Ctrl + Alt + Shift + Q -> 停流并解锁」、解锁与退出流程原样不变（直接关标签页、不显示断开、不自动重连）。

### 构建

- 修复后 dev 构建：`core/build/Release/smcore.exe`，1,367,552 B，SHA256 `CF31BAD75246AE55D40EF98E57ED92A17612FD38D0775D9376BFC2E41BFDD66A`（未入库；`core/build/` 已被 `.gitignore` 忽略）。构建警告为既有 C4244/C4996/C4476。

## 取证与测试口

- 修改前诊断：临时在钩子与 Tick/停流轮询加 `E-HOOK` / `E-TICK` / `E-STOP` 文件日志（环境变量 `SML_E_DIAG_FILE`），patch 存档 `logs/diag_patch_pre.diff`，读数存 `logs/diag_pre.log`；取证完成后已回退，最终源码全文搜索 `SML_E_DIAG_FILE` 为 0 命中。
- 为在不改 A 机 `apps.json`/`sunshine.conf` 的前提下让智能档进入真实相对态，临时在 `main/index.js` 增加 `SML_E_TEST_APPID` 测试口（仅传给 core `--appid 1191261554`，使 core 判定 `appKind=unknown`），patch 存档 `logs/test_patch_main_appid.diff`；测后已 `git checkout -- main/index.js` 还原（`git diff -- main/index.js` 为空），最终源码无 `SML_E_TEST_APPID`。
- 因此修复后最终验收日志（c–g）连接行均带 `使用 appid=1191261554 appKind=unknown（智能档 S6）`；这是测试口的效果，不是产品默认行为。A 机桌面应用 id 为 1191261554。A 机 `apps.json` / `sunshine.conf` / `sunshine.exe` 全程未改（测后核对哈希见文末）。
- 主机端按键观察器运行在 A 机，计数只读采集，未改主机程序；修改前读数 `logs/host_keys_pre.csv`，修复后读数 `logs/host_keys_post.csv`（含 `END ... reason=stopfile`）。

## 逐条证据

### a 复现（修改前）

- 未改码 dev 构建，Host 档（`使用被控端鼠标`）进入锁定：`post` 侧同场景 `进入捕获 原因=被控端档进入即捕获 行为=absolute-locked`、`系统键捕获 生效（mode=2 disp=0 active=1 lock=1 pause=0 watch=0）`。
- 修改前日志 `logs/pre_fix_core_tab1.log`：锁定后按 `Ctrl+Alt+Enter`，`快捷键 Ctrl + Alt + Enter`、`补松`、`hud ... released=1` 均为 0 条；周期统计停在 `键盘 | 转发 ... 最后 VK 0x11`，无 `0x0D` 进入键统计。
- 修改前 A 机 CSV `logs/host_keys_pre.csv`：三次 `Ctrl+Alt+Enter`（21:18:14、21:18:27、21:19:02）和一次 `Ctrl+Alt+Shift+Q`（21:18:27）期间只有修饰键 0xA2/0xA4/0xA0 的 DOWN/UP，`vk=0x0D` 与 `vk=0x51` 均为 0 条；末尾 MODSTATE 全 0。
- 截图：`screens/pre_host_before_enter.png`、`screens/pre_host_after_enter.png`（Host 档按后画面不变、无释放 HUD）、`screens/pre_smart_rel_after_enter.png`。
- 与 0.6.4-出包证据 g 项（两次干净重试无 HUD、无日志、鼠标不释放）一致。

### b 取证（修改前 vk 序列与 AsyncKeyDown 读数）

`logs/diag_pre.log` 关键行（原始行号）：

- Host 档锁定态（t≈15.66–15.91 s）：
  - 第 1833 行 `[E-HOOK] t=15664.5 sysCap=1 rawVk=0xA2 vk=0x11 DOWN ... relMatch=0 stopMatch=0 ... act=PASS | async 0xA2=0 ... ctrl=0...`
  - 第 1841 行 `[E-HOOK] t=15711.0 sysCap=1 rawVk=0xA4 vk=0x12 DOWN ... act=PASS | async 0xA2=1 0xA3=0 0xA4=0 ... ctrl=1 alt=0...`；随后 Tick 第 1843 行 `combo=0 asyncCtrl=1 asyncAlt=1 ... sysCap=1 lctrl=1 lalt=1`。
  - 第 1848 行 Enter 按下：`[E-HOOK] t=15757.2 sysCap=1 rawVk=0x0D vk=0x0D DOWN ... relMatch=1 stopMatch=0 intercept=0 act=SWALLOW_HOTKEY | async 0xA2=1 0xA4=1 0x0D=0 ... ctrl=1 alt=1 enter=0`
  - 第 1857 行 Enter 抬起：`[E-HOOK] t=15828.1 ... 0x0D UP ... relMatch=1 ... act=SWALLOW_HOTKEY | async 0xA2=1 0xA4=1 0x0D=0 ...`
  - Enter 按下之后的 Tick（第 1849–1852 行等）：`vk=0x0D combo=0 prev=0 asyncMain=0 asyncCtrl=1 asyncAlt=1 asyncShift=0 asyncWin=0 sysCap=1 lctrl=1 ralt=0 lalt=1`。
  - 第 1863、1869 行：Alt/Ctrl 抬起为 `PASS`，异步修饰键随后归 0。
- 停流热键（Host 锁定态，t≈29.45–29.68 s）：
  - 第 3531 行 `rawVk=0xA0 vk=0x10 DOWN ... stopMatch=0 ... act=PASS`，第 3532 行 `[E-STOP] ... ctrl=1 alt=1 shift=1 asyncQ=0`。
  - 第 3538 行 `[E-HOOK] t=29494.0 sysCap=1 rawVk=0x51 vk=0x51 DOWN ... stopMatch=1 ... act=SWALLOW_HOTKEY | async 0xA2=1 0xA4=1 0x51=0 ... q=0`。
  - 第 3547 行 `rawVk=0x51 vk=0x51 UP ... stopMatch=1 ... act=SWALLOW_HOTKEY | async ... 0x51=0`。
  - 期间每拍 `[E-STOP] combo=0 prev=0 asyncQ=0 ctrl=1 alt=1 shift=1`（第 3532–3548 行区间），无 `combo=1`。
- 智能档相对态（t≈64.1–64.2 s）：
  - 第 7789 行 `rawVk=0x0D vk=0x0D DOWN relMatch=1 ... act=SWALLOW_HOTKEY | async 0xA2=1 0xA4=1 0x0D=0`
  - 第 7798 行 `rawVk=0x0D vk=0x0D UP relMatch=1 ... act=SWALLOW_HOTKEY | async ... 0x0D=0`
  - 第 7790–7797 行 Tick：`combo=0 prev=0 asyncMain=0 asyncCtrl=1 asyncAlt=1 sysCap=1`。
- 结论：**被吞的是热键主键 Enter(0x0D) 与 Q(0x51)**，其 `GetAsyncKeyState` 恒为 0；Ctrl 侧键 `0xA2`（归一化 0x11）、Alt 侧键 `0xA4`（归一化 0x12）、Shift 侧键 `0xA0`（归一化 0x10）均 `PASS` 放行，异步状态随物理按下/抬起置 1/清 0。主循环/ Tick 以 `AsyncKeyDown(主键)` 判组合恒为假，与出包执行侧定位一致。

### c Host 档修复后

日志 `logs/post_host_tab1.log`（修复版，带测试 appid）：

- 进入锁定：第 159、161–162 行 `进入捕获 原因=被控端档进入即捕获 行为=absolute-locked`、`进入锁定 裁剪=680,427 1200x643`、`系统键捕获 生效（mode=2 disp=0 active=1 lock=1 pause=0 watch=0）`；第 165 行 `hud mouse=0 keyboard=1 released=0 mode=host hide=1`。
- 第一次按 `Ctrl+Alt+Enter`（第 265–271 行）：`[14.611] 补松 2 个键（快捷键释放鼠标）` → `[14.649] 退出锁定（Ctrl + Alt + Enter）丢弃余量 0 px` → `[14.649] 快捷键 Ctrl + Alt + Enter -> 强制释放鼠标（mouseMode=host，本档内不再自动捕获，直到再按一次 Ctrl + Alt + Enter 或点击画面）` → `hud mouse=1 keyboard=1 released=1 mode=host hide=1`。
- 再按一次（第 281–286 行）：`[15.771] 快捷键 Ctrl + Alt + Enter（再次按下） -> 已恢复鼠标（mouseMode=host，清除本档释放标志，恢复自动捕获/绝对发送）` → `[15.771] 进入捕获 原因=被控端档进入即捕获 行为=absolute-locked` → `[15.788] 进入锁定 裁剪=680,427 1200x672` → `[15.788] 系统键捕获 生效（mode=2 disp=0 active=1 lock=1 pause=0 watch=0）` → `hud ... released=0 mode=host hide=1`。
- 一次按下只触发一次：
  - 锁定态长按（5 次无抬起重复 keydown）只在第 295–300 行 `[16.934] 补松… / [16.972] 退出锁定 / [16.972] 快捷键… -> 强制释放` 触发一次；下一次动作是 `[19.015]` 的独立按键恢复（第 312 行）。
  - 释放态长按（5 次重复）只在第 458–464 行 `[37.300] 快捷键…（再次按下） -> 已恢复鼠标` 触发一次，此前 `[36.290]` 为上一次独立释放。
  - 连按两次：第 324–329 行 `[19.870] 补松… / [19.908] 退出锁定 / [19.908] 强制释放`，第 332–337 行 `[20.246] 再次按下 -> 已恢复鼠标 / [20.246] 进入捕获 / [20.264] 系统键捕获 生效`，按两次计两次。
- 主机端：`host_keys_post.csv` 在 21:27:45–21:28:10 该 Host 热键时段仅记录 0xA2/0xA4 修饰键，无 `0x0D`、无 `0x51`。
- 截图：`screens/c_host_before_enter.png`、`screens/c_host_released.png`、`screens/c_host_recaptured.png`、`screens/c_host_longpress_from_released.png`。
- 说明：Host 档释放时 HUD 行尾 `hide=1` 是 0.6.4-E 未改的 Host 档既有“恒隐藏本机箭头（光标在画面内）”语义；释放标志以 `released=1` 与日志 `本地光标已恢复` 为准，截图可见释放提示。

### d 智能档相对态修复后

- 进入方式与判据：测试 appid 使 `appKind=unknown`（第 26 行），`ipc disp -> borderless（只换呈现形态，会话不变）`（第 194 行）；全屏后在本机屏幕 (1280,720) 左键点击画面 → 第 357 行 `捕获入口：画面内首次左键按下（不发给被控端，等松开进入捕获；mouseMode=smart）`、第 359 行 `[输入][智能] decision=relative mapping=relative-locked reason=unknown_fullscreen_clicked_relative fallback=0 full=1 rect=0,0,2560,1440 cursorIn=1 locked=0 focused=1 app=unknown clicked=1`、第 360 行 `进入捕获 原因=智能档相对态 行为=relative-locked 光标回中=是`、第 362 行 `进入锁定 裁剪=0,0 2560x1440 光标回中=是 1280,720`、第 363 行 `系统键捕获 生效（mode=2 disp=1 active=1 lock=1 pause=0 watch=0）`；随后第 368 行 `decision=relative ... reason=locked_keep_relative`。
- 释放（第 444–451 行）：`[39.245] 补松 2 个键（快捷键释放鼠标）` → `[39.282] 退出锁定（Ctrl + Alt + Enter）` → `[39.282] 快捷键 Ctrl + Alt + Enter -> 强制释放鼠标（mouseMode=smart…）` → `[39.282] 系统键捕获 放行本地（mode=2 disp=1 active=1 lock=0…）` → `hud mouse=1 keyboard=1 released=1 mode=smart hide=0`。
- 恢复（第 458–464 行）：`[40.427] 快捷键 Ctrl + Alt + Enter（再次按下） -> 已恢复鼠标（mouseMode=smart…）` → `[40.427] 进入捕获 原因=智能档相对态 行为=relative-locked 光标回中=是` → `[40.444] 进入锁定 裁剪=0,0 2560x1440` → `[40.444] 系统键捕获 生效（mode=2 disp=1 active=1 lock=1…）` → `hud ... released=0 mode=smart hide=1`。
- 长按：第 478–484 行 `[41.601] 补松… / [41.641] 退出锁定 / [41.641] 强制释放 / [41.641] 系统键捕获 放行本地` 只触发一次；第 496–502 行 `[43.686] 再次按下 -> 已恢复鼠标`。
- 主机端：`host_keys_post.csv` 在 21:30:09–15 该相对态热键时段仅 0xA2/0xA4/0xA0，无 `0x0D`、无 `0x51`。
- 截图：`screens/d_smart_relative_entered.png`、`screens/d_smart_released.png`、`screens/d_smart_recaptured.png`。

### e 停流热键

- Host 锁定（`post_host_tab1.log` 第 892–902 行）：21:29:13 按 `Ctrl+Alt+Shift+Q` → `EVT user-stop`、`收到 Ctrl + Alt + Shift + Q -> 停流并解锁`、`ipc unlock`、`[102.218] 本地光标已恢复`、`退出锁定（解锁请求）`、`解锁请求（mouseMode=host 原本锁定=是 已放开裁剪=是）`、`Stop() 兜底解锁`。
- 智能相对态（`post_smart_tab2.log` 第 559–570 行）：21:30:22 按同组合 → `EVT user-stop`、`收到 Ctrl + Alt + Shift + Q -> 停流并解锁`、`[52.177] 本地光标已恢复`、`退出锁定（解锁请求）`、`解锁请求（mouseMode=smart 原本锁定=是 已放开裁剪=是）`、`输入线程退出：已发本地光标通道关闭请求（IDX_CURSOR 0x5509 mode=0，返回 0）`。
- 标签页状态（主进程/渲染进程）：
  - Host：停流前 `{"tabs":[{"id":1,...}],"active":1,"remote":true,"view":"host"}`；停流后 1.2 s 与 4 s 均为 `{"tabs":[],"active":null,"remote":false,"view":"host","toast":"","modal":""}`，无断开提示。
  - 智能相对态：停流前 `{"tabs":[{"id":2,...}],"active":2,"remote":true,"view":"host"}`；停流后 `tabs` 为 `[]`，`active:null`、`remote:false`，无断开提示。
- 主进程日志摘录 `logs/app_stop_slice.txt`：`13:29:28.080 render:stop key=tab1 reason=user-stopfkey stopReason=user` → `render:mount 退出 key=tab1 code=0`；`13:30:37.402 render:stop key=tab2 reason=user-stopfkey stopReason=user` → `render:mount 退出 key=tab2 code=0`；对应 `renderer-20261229.log` 仅正常 `videoUnmount`。之后无自动重连/重开该标签页（无 `自动重连启动` / `render:mount 拉起 key=tab1|tab2` 新记录）。
- 主机端：两次停流期间 `host_keys_post.csv` 均无 `vk=0x51`（`0x51 count=0`）。
- 截图：`screens/e_stop_before_tab.png`、`screens/e_stop_after_tab.png`、`screens/e_stop_after_4s.png`、`screens/e2_smart_stop_before_tab.png`、`screens/e2_smart_stop_after_tab.png`、`screens/e2_smart_stop_after_4s.png`。

### f 吞键保持与卡面括号冲突说明

- Host 档锁定下（`post_host_tab1.log` 第 677–697 行）：
  - Alt+Tab：`[70.579] 系统键捕获转发 vk=0x09（DOWN）`、`[70.660] ... 0x09（UP）`
  - Win：`[71.350] 系统键捕获转发 vk=0x5B（DOWN）`、`[71.441] ... 0x5B（UP）`
  - Alt+F4：`[72.126] 系统键捕获转发 vk=0x73（DOWN）`、`[72.207] ... 0x73（UP）`
  - 全程 Electron 保持前台（脚本记录 `fg_after_*=True`）、未被关闭，捕获仍锁定。
- A 机 `host_keys_post.csv` 21:28:42–44 收到 `0x09/0x5B/0x73` 各一对 DOWN/UP（0x73 那对为 Host Alt+F4 转发；Client 回归另有一对 F4，见 g）。
- **卡面冲突如实记录**：卡 f 括号写“主机端 0x09/0x5B/0x73 计数 0”，但既有产品口径（0.6.3-A3 起：系统键捕获生效时本地吞掉并转发主机）与 0.6.4-出包证据 f3（该段已按“Host 档锁定 Alt+Tab/Win/Alt+F4 主机各收到 0x09/0x5B/0x73”判通过）均表明主机应收到转发；本次未改 intercept 逻辑，实测与修改前一致（本地不响应 + 转发主机）。因此 f 项按“行为与修改前一致”判通过，未为迎合括号数字改动产品行为。
- 锁定态单按 Enter（`post_host_tab1.log` 键盘统计 `最后 VK 0x0D mods=0x00`，转发计数增加；`host_keys_post.csv` 21:28:45.343/414 唯一一对 `0x0D DOWN/UP`）：与修改前 raw 转发一致（单按 Enter 不匹配 `Ctrl+Alt+Enter`，不被热键吞掉）。
- 截图：`screens/f_host_after_system_keys.png`、`screens/f_host_after_plain_enter.png`。

### g Client 档（无钩子）回归

日志 `logs/post_client_tab3.log`（窗口模式，`使用主控端鼠标`第 157 行 `mouseMode=client 行为=absolute-unlocked`）：

- 释放/恢复：第 318–319 行 `[22.319] 快捷键 Ctrl + Alt + Enter -> 强制释放鼠标（mouseMode=client…）` → `hud mouse=1 keyboard=1 released=1 mode=client hide=0`；第 326–327 行 `[23.481] 再次按下 -> 已恢复鼠标（mouseMode=client…）` → `hud ... released=0 mode=client hide=0`。
- 画面内打字 `a1b2`：第 343 行 `[25.672] 键盘 | 转发 18 次`（此前 0 次）；`host_keys_post.csv` 21:31:05 收到 `0x41/0x31/0x42/0x32` 各 DOWN/UP。
- F1–F24 与小键盘 Enter：第 377 行 `[30.673] 键盘 | 转发 68 次 ... 最后 VK 0x0D mods=0x00 (扩展)`；`host_keys_post.csv` 21:31:06–08 收到 `0x70..0x87` 各 DOWN/UP（共 48 条），21:31:09 收到一对扩展 `0x0D DOWN/UP`。
- Alt+Tab 切记事本打字 `z9x8c7`：先激活 Notepad pid 24732，再激活 Electron，Alt+Tab 后前台为 `24732:Notepad`；截图 `screens/g_notepad_typed_z9x8c7_v2.png`。`host_keys_post.csv` 21:31:31–47 无 `z/9/x/8/c/7` 任何键码（0 条；该时段只出现 Alt+Tab 的 0xA4 修饰键记录）；Client 日志第 536 行 `拒:前台` 由 1 升至 7，确认记事本前台按键被拒。
- `host_keys_post.csv` 总计 181 条 KEY：`0x0D` 共 2 对 DOWN/UP（= Host 单按 Enter + Client 小键盘 Enter），`0x51` 0 条，`z9x8c7` 对应键码 0 条，F1–F24（0x70–0x87）共 50 条（Client 48 条 + Host Alt+F4 的 0x73 一对）。
- 截图：`screens/g_client_released.png`、`screens/g_client_restored.png`、`screens/g_notepad_typed_z9x8c7_v2.png`。

### h 文档与入库

- 本文件 `docs/0.6.4-E-evidence/README.md`。
- `docs/0.6-大版本总账.md` 第十一节末尾追加 `> 0.6.4-E（2026-12-29）...` 段，前文未改。
- `.gitignore` 末尾追加 `!docs/0.6.4-E-evidence/logs/*.log`（现有 `.log` 例外规则）。
- 证据目录内容：
  - `backup/config.before.json`：测试前 FROSTIX 客户端配置备份。
  - `logs/`：`diag_patch_pre.diff`、`diag_pre.log`、`pre_fix_core_tab1.log`、`host_keys_pre.csv`、`post_host_tab1.log`、`post_smart_tab2.log`、`post_client_tab3.log`、`host_keys_post.csv`、`test_patch_main_appid.diff`、`app_stop_slice.txt`。
  - `screens/`：a–g 各阶段截图（预修与修复后）。
  - `scripts/`：`click_at.ps1`、`focus_electron.ps1`、`hotkey_hold.ps1`、`type_text.ps1`、`phase_c.ps1`、`phase_c2.ps1`、`phase_c5.ps1`、`phase_d_enter.ps1`、`phase_d_hotkey.ps1`、`phase_e.ps1`、`phase_e_smart.ps1`、`phase_f.ps1`、`phase_g.ps1`、`phase_g_alt_tab.ps1`（pwsh 7 写入，重跑建议 `pwsh -File`）。

## 环境还原与基线复核

- FROSTIX 客户端配置已从 `backup/config.before.json` 覆盖还原：3,719 B，SHA256 `1240F6227304698D81CCDA6B1FAA328DFF6151DE8F1B40FE52E44FED607DB342`。
- `package.json` 未改：SHA256 `695EA7B13578A52E60B1A609323E63FCE8FFFB39B2C9DB1D9D71A9400D00C7CF`。
- `dist\SunMoonLink-Setup-0.6.4-beta.1.exe`：222,970,089 B，SHA256 `A25B4B194AE0B997C4F4FECB8F9E3503309A704344C92B057EC594BAED42A908`（未覆盖）。
- `dist\SunMoonLink-Setup-0.6.3-beta.1.exe`：222,967,634 B，SHA256 `49E5C57F3E597309207DD766769C9DE93FFBD3BC5AD4653E9A26C4DE6B7EACE1`（未覆盖）。
- 子模块 `core/third_party/moonlight-common-c` gitlink 仍为 `f007641bd148a0d2f3b611178f4f606facb9156b`。
- A 机（PC-20260803HECV）主机只读核对（与 `C:\SML-0.6.4E\logs\host_baseline.txt` 一致）：
  - `C:\Program Files\SunMoonLink\config\apps.json`：149 B，SHA256 `0FE6BB2DC40F3F070B7AD5D855F505403717F744712F4C1BC133FE9150A11315`。
  - `C:\Program Files\SunMoonLink\config\sunshine.conf`：1,315 B，SHA256 `72A1674C374B3D8C5A60D5F406059CCD0606580DB3424624F5160FEC6E73FD10`。
  - `C:\Program Files\SunMoonLink\sunshine.exe`：313,322,537 B，SHA256 `549B886E6883DCB446053F0255D04D7FFDDAFFCF8CB1B9035B9A5E60211DEB3C`。
  - `SunshineService`、`SMLVddAssistant` 均 Running；A 机观察器已写 `obs_post.stop` 停止，`host_keys_post.csv` 末尾含 `END ... reason=stopfile`。
- `main/index.js` 临时测试补丁已还原（`git diff -- main/index.js` 为空）；最终源码无诊断/测试环境变量开关。
