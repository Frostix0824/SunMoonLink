# 0.6.4-A 证据：键盘转发闸修复 + 释放热键语义与键盘残留

- 日期：2026-12-29（UTC+8）
- 基线：`D:\dev\SunMoonLink`，分支 `main`，提交 `9255c119fcc924537e036cad92a8c677849d68bf`；子模块 `core/third_party/moonlight-common-c` gitlink `f007641bd148a0d2f3b611178f4f606facb9156b`（与卡面一致）
- 范围：只改代码与出 dev 构建（`core/build/Release/smcore.exe`）；不改 `package.json`、不出安装包、不动 tag 与 Release、不改主机程序与配置、不改 0.6.3 总账原文
- 证据目录：`docs/0.6.4-A-evidence/`（`README.md`、`logs/`、`screens/`、`scripts/`、`backup/`）
- 修复后 dev 构建：`core/build/Release/smcore.exe`，1,364,480 B，SHA256 `70A057B2576C4E5A1551A4B5FD646BC317CFF3689EA48D74F4B1B7A0A87F5453`（改动前 1,363,968 B / `939FB511…`）

## 一、前置事实（基线 9255c11 逐条核对）

> 卡面写「约」的行号按基线实际行号记录；结论与卡面一致。

1. **键盘转发入口 `InputPump::OnKey`**（`core/src/sml_input.cpp`，基线实际 1585-1658）：先按当前释放/停流热键剔除完全匹配的按键（1602-1606，只看主键、修饰键须完全一致），再走 `hookHandled_` / 系统键三态 / `paused` / `watchOnly` 判定；1638-1645 抬起分支先要求 `keyDown_[vk]` 为真；**1628-1636 `if (!Active()) { … return; }`：窗口不是前台时按下只累加 `st_.inactive`（HUD/统计里的 `拒:前台`），不记账、不发送**。
2. **`Active()` 判前台**（600-617）：要求 overlay 存在且可见、已连接；前台是 `overlay_` 本身或与 `host_`（Electron 主窗）同进程才为真；其余一律 false。注释明确按进程比较而非根窗口。
3. **档位映射**（1007-1040 切档、1117-1128 want）：Client（使用主控端鼠标）＝`absolute-unlocked`，want 恒 false、永不捕获；Host（使用被控端鼠标）＝`absolute-locked`，want = `!userReleasedInMode_ && Active()`；Smart＝仅 `smartRelative_` 为真时 want（相对态才捕获）。
4. **释放热键块**（1058-1085）：Tick 用 `GetAsyncKeyState` 轮询 `MatchHotkey(relHk.spec)`，修饰键须完全一致，`caeComboPrev_` 取上升沿；第一次按＝置 `userReleasedInMode_`、`locked_=false`、`ReleaseAllButtons()`、若 `lockApplied_` 则 `ExitLock`；第二次按＝清释放标志、`needLockNow_`/`needPosSync_`，日志「清除本档释放标志，恢复自动捕获/绝对发送」。**该块只调用 `ReleaseAllButtons()`，没有 `ReleaseAllKeys()`**。
5. **热键剔除**在 `LowLevelKeyboardProc`（1569-1573）与 `OnKey`（1602-1606）两处，只按 `HotkeyMatchesVk` 剔主键（默认 Enter），Ctrl/Alt 的 down/up 照常转发。
6. **`ReleaseAllKeys`** 基线只在三处调用：flush（1240：断流/仅观看/快捷键切换档位/解锁请求）、失焦（1267）、线程退出（1817）。

## 二、修改前复现（四场景；日志/截图均已存档）

> 预修复核心日志：`logs/core_pre_desktop_full.log`（1344 行，session desktop/smart，含 s1、s2、s4 client/host）与 `logs/core_pre_full.log`（615 行，session non_desktop，含 s3 与 s4 smart relative）。预修复主机侧观察：`logs/host_keys_round1_pre.csv`。

### s1 Client 档（使用主控端鼠标）

- 环境：Electron 未前台（记事本 pid 12116 在前台）；Client 档 `absolute-unlocked`，不捕获鼠标。
- 光标在画面内 (1200,760)：`hud mouse=1 keyboard=0`（`core_pre_desktop_full.log:740`）。发 B/C/D 后 `拒:前台 0→3`、`键盘 20` 与 `[输入] 键盘 | 转发 20 次` 均不变（`762-763`、`795-796`）。
- 光标移到串流窗口外 (300,180)：`hud mouse=0 keyboard=0`（`:808`）；再敲键 `拒:前台 3→4`、转发仍 20 次（`:826-827`）。
- 截图：`screens/s1_pre_client_keys.png`、`screens/s1_pre_client_hud.png`。

### s2 Smart 档桌面场景

- 环境：记事本在前台；`[输入][智能] decision=absolute mapping=absolute-unlocked reason=desktop_default_absolute … app=desktop`（`core_pre_desktop_full.log:905`）。
- 光标在画面内：`hud mouse=1 keyboard=0`（`:939`）；发 K/L/M 后 `拒:前台 7→10`、`键盘 20` 与转发 20 不变（`:957-958`、`:990-991`）。
- 光标在窗外：`hud mouse=0 keyboard=0`（`:1009`）；再敲键 `拒:前台 10→13`、转发仍 20（`:1021-1022`）。
- 截图：`screens/s2_pre_smart_desktop_inside.png`、`screens/s2_pre_smart_desktop_hud.png`。

### s3 Smart 相对态（non_desktop）

- 方法：先把 A 机 `C:\Program Files\SunMoonLink\config\apps.json` 备份，桌面条目 `name` 从 `桌面` 改为 `SMLND`（149 B→148 B，SHA256 `B20383EF…5EC78`），重启主机两服务，客户端重连得到 `使用 appid=1305821115 appKind=non_desktop`（`core_pre_full.log:28`），Ctrl+Alt+F 全屏进入相对态：`decision=relative … reason=non_desktop_fullscreen_relative fallback=0 full=1 rect=2,0,1195,672 cursorIn=1 focused=1 app=non_desktop`（`:300`），`进入捕获 原因=智能档相对态`、`进入锁定 裁剪=0,134 1200x672`（`:301`、`:310`）。
- 画面内敲 U/V/W：转发 `6→10→12`（`:320`、`:417`、`:450`），`拒:前台 0`；主机观察 `logs/host_keys_round1_pre.csv` 收到 U/V/W（vk 0x55/0x56/0x57 各 DOWN/UP）。
- 结论：Smart 相对态本来就转发正常；预修复缺陷集中在 Client 档与 Smart 桌面态（非前台时被 `!Active()` 拦截）。
- 截图：`screens/s3_pre_smart_relative_keys.png`。

### s4 热键预修复（Ctrl+Alt+Enter）

- **Client 档**：仅出现 `input: 快捷键 Ctrl + Alt + Enter -> 强制释放鼠标（mouseMode=client…）`（`core_pre_desktop_full.log:1148`），无 `退出锁定` 行；`补松` 计数保持 1 不变（`:1155` 等，无新补松）；`#lockHint` class=`lock-hint fade`，无可见反馈。截图 `screens/s4_pre_client_after_hotkey.png`。
- **Host 档锁定中**：`进入捕获 原因=被控端档进入即捕获`、`进入锁定 裁剪=680,427 1200x672`（`:1211`、`:1213`）；按热键出现 `退出锁定（Ctrl + Alt + Enter）丢弃余量 0 px`（`:1260`）、`快捷键 … mouseMode=host`（`:1261`），但 `补松 1` 不变（无新补松）；提示条同样不可见。截图 `screens/s4_pre_host_after_hotkey.png`。
- **Smart 相对态**：`退出锁定（Ctrl + Alt + Enter）`（`core_pre_full.log:545`）、`快捷键 … mouseMode=smart`（`:546`）、`画面内本机光标 恢复（…已释放=1…）`（`:548`），`补松 0`；仍无可见反馈。截图 `screens/s4_pre_smart_relative_after_hotkey.png`。
- **键盘残留**：预修复热键释放路径不补松键盘；Host/Smart 相对态仅靠原始 Ctrl/Alt 抬起自洽，按后若修饰键抬起未被送达会留在被控端（本次预修复主机观察 `host_keys_round1_pre.csv` 结尾 MODSTATE `ctrl=0 alt=0 shift=0 win=0`，热键注入仅见 Ctrl/Alt 而非 Enter）。

## 三、修复内容

1. **键盘闸（`core/src/sml_input.cpp`）**
   - `OnKey` 与 `Tick` 的键盘判定由 `!Active()` 改为 `!(Active() || MouseCanAct())`。
   - `Tick` 早退拆两段：只有 `Active()` 与 `MouseCanAct()` 都不成立（真失焦到别的应用 / 画面隐藏或暂停）才 `ReleaseAllKeys("失焦"); return;`；仅 `!Active()` 但画面可用时直接返回，保留鼠标位置/按键原口径不发（不改鼠标三档行为），键盘由 `OnKey` 同判据继续转发。
   - `MouseCanAct()` 增加 `overlay_` 存在且 `IsWindowVisible`；若前台是别的应用且光标落在该前台窗口矩形内（真人在别的应用里），返回 false；前台是本程序/overlay 或光标在我们未被其它前台窗口覆盖的画面上则照旧按画面矩形判断。
   - 画面内点击恢复释放态：`OnButtons` 条件由 `inPicture` 放宽为 `inPicture || MouseCanAct()`。
2. **释放热键语义（`core/src/sml_input.cpp`）**
   - 保持明确两态并注释固化：按一次必定进入「已释放」并保持（`userReleasedInMode_=true`、`locked_=false`、必要时 `ExitLock`）；直到再按一次或画面内左键点击才清除标志恢复。
   - 释放路径与 `ReleaseAllButtons()` 一起补 `ReleaseAllKeys("快捷键释放鼠标")`（日志 `input: 补松 N 个键（快捷键释放鼠标）`）；恢复路径不补松，日志改为 `…（再次按下） -> 已恢复鼠标（mouseMode=%s，清除本档释放标志，恢复自动捕获/绝对发送）`。
3. **HUD 可见反馈（不新增界面控件，只在既有 HUD 提示行/字段上扩展）**
   - `core/src/sml_input.cpp` + `.h`：`hud` 行原有 `mouse=`/`keyboard=` 格式不动，行尾追加 ` released=<0|1> mode=<client|host|smart>`；`keyboard` 含义改为 `Active() || MouseCanAct()`；档位/释放态变化也会推一行。
   - `main/index.js`：解析正则兼容老格式与行尾新字段；`sess.hud` 保存 `released`/`mode`；`pushRenderHud` 下发 `released`/`mode`；初始 hud 结构补齐；`chrome:sync` 的 `want` 加入 `!!s.lockHint`（全屏浮层也能显示）。
   - `app/index.html`：沿用既有 `#lockHint` 提示行：`released=1` 常驻 `鼠标已释放（<档位名>）· 再按 Ctrl+Alt+Enter 或点击画面恢复`；恢复瞬间闪 2 秒 `鼠标已恢复（<档位名>）` 后淡出；锁定中常驻 `鼠标已锁定 · 按 Ctrl+Alt+Enter 释放`；档位名 `client=使用主控端鼠标档 / host=使用被控端鼠标档 / smart=智能档`（Client 档也有提示）。全屏时通过 `lockHintOverlayNow` 同步给全屏浮层窗。
   - `app/chrome.html`：新增 `.clockhint` 元素（底部居中），在 `apply(s)` 显示 `s.lockHint`，全屏画面被原生 overlay 盖住时也能看到释放/恢复提示。
4. **未改**：鼠标三档行为、智能档判定顺序、HUD 既有字段格式（`mouse=`/`keyboard=` 保持原位，新字段只追加在行尾）；未改主机程序与配置、未改 `package.json`、未出安装包、未动 tag/Release。

## 四、逐条验收（三态）

| 条目 | 结论 | 证据与读数 |
|---|---|---|
| a 复现证据齐备 | **通过** | 四场景各有预修复日志摘录与截图，且说明了失败现象（见第二节；screens 目录含 s1/s2/s3/s4 前后截图）；修复后各场景日志/截图见下与 `logs/post_*.log`。 |
| b Client 档键盘 | **通过** | ① 未前台（记事本在前台）、鼠标在画面内 (1200,760)：`hud mouse=1 keyboard=1 released=0 mode=client`（`logs/post_s1_client_part1.log:281`），敲 B/C/D 后 `[输入] 键盘 \| 转发` 0→2→8（末次 VK 0x44，`:398`；含切焦点 2 次 ALT；B/C/D 按/抬 6 次），`拒:前台 0`、`门 激活=0` 时仍转发；主机观察 `logs/host_keys_round2_post.csv` 收到 0x42/0x43/0x44 各 DOWN/UP。② Electron 前台、鼠标在窗口外 (300,180)：`hud mouse=0 keyboard=1 released=0 mode=client`（`post_s1_client_part2.log:492`），敲 E/F/G 转发 8→12→14，主机观察收到 0x45/0x46/0x47 各 DOWN/UP。截图 `screens/s1_post_client_inside_keys.png`、`screens/s1_post_client_outside_keys.png`。 |
| c Smart 档 | **通过** | ① 桌面态（`decision=absolute reason=desktop_default_absolute app=desktop`，`post_s2_smart_desktop.log:849`）：记事本前台、鼠标在画面内 (1700,760)，`hud mouse=1 keyboard=1 released=0 mode=smart`（`:854`），敲 K/L/M 转发 18→20→25（末次 VK 0x4D，`:923`），`门 激活=0`；主机观察收到 0x4B/0x4C/0x4D 各 DOWN/UP。② 相对态全屏（apps.json 临时改 `SMLND` 重连）：`decision=relative reason=non_desktop_fullscreen_relative`（`post_s3_smart_relative.log:300`），进入捕获/锁定后敲 U/V/W 转发 6→10→12（`:323`、`:388`、`:420`），主机观察收到 0x55/0x56/0x57 各 DOWN/UP。截图 `screens/s2_post_smart_desktop_keys.png`、`screens/s3_post_smart_relative_keys.png`。 |
| d 真失焦不转发 | **通过** | 记事本前台且光标在记事本窗口内 (800,450，几何上落在画面矩形内但被记事本盖住)：`hud mouse=0 keyboard=0 released=0 mode=client`；敲 H/I/J 后转发保持 14 次（`post_d_focus_notepad.log:879-941`），`拒:前台` 11→13 增长，主机观察 `host_keys_round2_post.csv` 中 0x48/0x49/0x4A **0 条**。截图 `screens/d_post_focus_notepad_rejected.png`。 |
| e 热键释放 | **通过** | 三个档位各按一次均出现释放日志与界面提示；再按一次均恢复；点击画面恢复也验证了。Client：释放 `input: 快捷键 … mouseMode=client` + `hud … released=1 mode=client`，界面 `#lockHint` 显示 `鼠标已释放（使用主控端鼠标档）…`；再次按下 `…已恢复鼠标（mouseMode=client…）` + `released=0`，界面闪 `鼠标已恢复（使用主控端鼠标档）`；点击画面 `input: 画面内左键点击 -> 已恢复鼠标（mouseMode=client…）`（`post_s4_client.log:1096-1097,1177-1179,1213-1214,1230-1231`）。Host 锁定中：`补松 2 个键` + `本地光标已恢复` + `退出锁定（Ctrl + Alt + Enter）` + `快捷键 … mouseMode=host` + `released=1`；再次按下 `已恢复鼠标（mouseMode=host…）` 随即 `进入捕获/进入锁定`（`post_s4_host.log:666-671,754-759`）。Smart 相对态全屏：`补松 2 个键` + `本地光标已恢复` + `退出锁定（Ctrl + Alt + Enter）` + `快捷键 … mouseMode=smart` + `released=1`；主页面 `#lockHint` 与全屏浮层 `#clockhint` 均显示释放提示；再次按下闪 `鼠标已恢复（智能档）` 后回到 `鼠标已锁定 · 按 Ctrl+Alt+Enter 释放`（`post_s3_smart_relative.log:495-500,574-580`）。截图 `screens/s4_post_client_released.png`、`s4_post_client_restored_flash.png`、`s4_post_host_released.png`、`s4_post_host_restored_flash.png`、`s4_post_smart_relative_released_fullscreen.png`、`s4_post_smart_relative_restored_flash_fullscreen.png`。 |
| f 无键盘残留 | **通过** | 每次热键释放日志均出现 `input: 补松 2 个键（快捷键释放鼠标）`（Client `post_s4_client.log:1095,1212`；Host `post_s4_host.log:666`；Smart 相对态 `post_s3_smart_relative.log:495`），键盘统计 `补松 2`。主机观察 `host_keys_round2_post.csv`：修饰键注入 DOWN/UP 计数平衡（vk 0xA2 10/10、0xA4 20/20），最后 `MODSTATE … ctrl=0 alt=0 shift=0 win=0`（t=710641 及末尾），无残留 Ctrl/Alt 按住。 |
| g 回归 | **通过** | 见第五节：Alt+Tab（vk 0x09 钩子捕获转发）、Win 键（vk 0x5B）、Alt+F4（vk 0x73，Electron 未被关闭）、F1–F24 全转发（转发 46→94＝+48，末次 VK 0x87）、小键盘 Enter（末次 VK 0x0D `(扩展)`，主机收到 0x0D）、按住 R 1.3 s（客户端只转发一次按下/抬起 +2，主机侧 0x52 出现 DOWN×21 / UP×1，连发由主机产生）、Ctrl+Alt+Shift+Enter 正常转发（+8，主机 0x0D 带 ctrl=1 alt=1 shift=1，未触发释放热键）。CSK_ALWAYS 下系统键仍走既有钩子三态，不变。 |
| h 文档 | **通过** | 本 README 完稿；`docs/0.6-大版本总账.md` 末尾只追加「十一、0.6.4 发布后缺陷修复」，前文原样未改。 |

## 五、回归清单（g）

证据日志：`logs/post_g_regression.log`（Smart 相对态全屏锁定中、CSK_ALWAYS，`系统键捕获 生效（mode=2 disp=1 active=1 lock=1 pause=0 watch=0）`）；主机侧同步记录 `logs/host_keys_round2_post.csv`。

- **Alt+Tab**：`input: 系统键捕获转发 vk=0x09（DOWN/UP）`；本地未切窗，主机观察 0x09 DOWN/UP 各 1。
- **Win 键**：`input: 系统键捕获转发 vk=0x5B（DOWN/UP）`；本机开始菜单未弹出，主机观察 0x5B DOWN/UP 各 1。
- **Alt+F4**：`input: 系统键捕获转发 vk=0x73（DOWN/UP）`；Electron 进程仍存活（未关闭），主机观察 0x73 DOWN/UP 各 1。
- **F1–F24**：转发 46→94（+48，24 键各 DOWN/UP）；日志末次 `VK 0x87`（F24）；主机观察 0x70…0x87 全部各 1 对。
- **小键盘 Enter**：转发计数 +2，日志 `最后 VK 0x0D mods=0x00 (扩展)`；主机观察 0x0D DOWN/UP（t=708223/708294）。
- **按住连发**：按住 R 1300 ms，客户端转发 42→44（仅一次按下/抬起）；主机观察 0x52 DOWN×21、UP×1，连发由主机产生。客户端 raw repeat 计数本轮为 0（合成 keybd_event 未产生 raw 重复包），但客户端未额外转发连发。
- **Ctrl+Alt+Shift+Enter**：转发 34→42（+8：Ctrl/Alt/Shift/Enter 各 DOWN/UP），无 `快捷键 Ctrl + Alt + Enter` 释放日志、`released` 保持 0；主机观察第二组 0x0D 带 `ctrl=1 alt=1 shift=1`。
- **鼠标三档/智能判定顺序**：代码未改档位与判定顺序；Smart 相对态会话日志仍为 `decision=relative reason=non_desktop_fullscreen_relative`，Host 档仍 `进入捕获 原因=被控端档进入即捕获`，Client 档仍 `absolute-unlocked`。

## 六、收尾与还原

- A 机 `C:\Program Files\SunMoonLink\config\apps.json` 已从 `C:\SML-0.6.4A\backup\apps.json.before` 覆盖还原：149 B，SHA256 `0FE6BB2DC40F3F070B7AD5D855F505403717F744712F4C1BC133FE9150A11315`（与测试前一致）；`SunshineService`、`SMLVddAssistant` 均 Running；桌面条目名称恢复 `桌面`。
- A 机测试观察器与临时下载服务均已停止（无 `host_key_observer`/`hostserve`/`serve_logs` 进程）；两轮观察 CSV 已归档到 `logs/host_keys_round1_pre.csv`、`logs/host_keys_round2_post.csv`。
- FROSTIX 客户端 `%APPDATA%\SunMoonLink\config.json` 已从 `docs/0.6.4-A-evidence/backup/config.before.json` 还原：3,734 B，SHA256 `EDF390098339C4AF638E0D115FE89673481B0302FA5AD4DA86FAEA37470ACD1F`（与测试前一致）。
- 测试用 Electron / smcore / 记事本进程均已关闭。
- 仓库：`package.json` 未改；未出安装包；0.6.3 的 tag、Release、安装包与总账原文未动；子模块 gitlink 保持 `f007641bd148a0d2f3b611178f4f606facb9156b`；`.gitignore` 只新增 `!docs/0.6.4-A-evidence/logs/*.log` 例外。
- 提交：单提交，前缀 `0.6.4-A:`，含改动源码、`.gitignore`、`docs/0.6.4-A-evidence/` 与 `docs/0.6-大版本总账.md`，推送 `origin main`（非 force）。提交完整号见交回文本。
