# SunMoonLink 老包 v0.10 卡 6/8 证据：第 9 条 现象二「全屏菜单走置顶窗 + 画面零位移」

基线：分支 `main`，基线 HEAD `a37d050`（卡 1 e2f48b8 / 卡 2 724c69d / 卡 3 095c30e / 卡 4 aa76470 / 卡 5 a37d050）。
真机环境：N 机 FROSTIX（控制端，dev Electron + 现 `core/build/Release/smcore.exe`，显示器 2560×1440 @ 0,0），A 机 PC-20260803HECV（被控端，192.168.31.178，Electron 流会话）。
证据目录：`logs/` 读数与日志、`screens/` 截图、`scripts/` 复现脚本。改动补丁见 `logs/610_code_diff.patch`。

---

## 一、改动文件清单与行数增减

| 文件 | 增 | 删 | 说明 |
|---|---:|---:|---|
| `main/index.js` | 128 | 18 | `applyDisplayMode` 先放开可调再铺满/恢复；`chrome:ball-pick` 携带球菜单项 rect 并换算到主窗 CSS；`menu:open` 新增唯一锚点定位函数 `layoutAnchorPanels`，写 `MENUOPEN` 日志 |
| `main/preload.js` | 4 | 3 | `ballPick(m, rect)` / `onBallPick` 改传 `{m, rect}` 对象 |
| `app/chrome.html` | 3 | 1 | 球菜单点击时把被点项的 `getBoundingClientRect()` 一并回传 |
| `app/index.html` | 119 | 36 | `standaloneMenuActive` 去掉 `!S.full`；统一锚点取法 `menuAnchorRect` + 临时量测 `measureMenuLayout`；`pushMenuToWindow` 改报 `{theme, anchor, menu, sub}`；全屏 `#rmenu/#rsub` 页内不渲染（`fs-menu` CSS `display:none!important`）；`IS_MENU_WIN` 守卫避免菜单窗跑整页 init 把主窗缩回 1200×806 |
| **合计** | **254** | **58** | 只动 `app/` + `main/` |

- 是否动 `core/`：**否**（`git diff --name-only -- core` 仅见既存脏子模块 `core/third_party/moonlight-common-c`，未碰）。
- 是否碰 `core/third_party/moonlight-common-c`：**否**。
- 是否改版本号 / 主机仓 / push / tag / 出包：**否**。
- 提交只 add 上述 4 个源码文件（未 `git add -A/-a`）。

## 二、6.0 前置修法：真全屏铺满

**原因**：Windows 下窗口处于 `resizable:false` 时，`BrowserWindow.setBounds()` 被系统当作尺寸约束忽略——上一卡实测切换无边框全屏时，`applyDisplayMode` 先 `setResizable(false)` 再 `setBounds(d.bounds)`，结果主窗只被挪到 `(0,0)`，尺寸仍停在 `1200×806`。

**修法（`main/index.js:2693-2721`）**：
1. 无边框全屏分支：若此前最大化则先 `unmaximize()`；然后 `w.setResizable(true)` → `w.setBounds(d.bounds)` → 立即 `getBounds()` 复核，四条中任一不等再 `setBounds(d.bounds)` 补一次 → 最后 `w.setResizable(false)`。
2. 恢复窗口分支：同样先 `w.setResizable(true)`，再 `maximize()` 或 `setBounds(s.bounds)`，最后 `w.setResizable(s.resizable !== false)` 按进入全屏前保存的可调状态锁回。
3. `DISP` 日志补 `win=... display=... resizable=...`，把每次切换后的主窗 bounds 与显示器 bounds 一起落盘（`core/build/t07-render.log`）。

**读数**：
- 无边框全屏：`DISP mode=borderless ... win=0,0,2560,1440 display=0,0,2560,1440 resizable=0` → x/y/w/h 四条逐字段相等（`logs/60_all_disp_log.txt`）；渲染器 `innerWidth/Height=2560×1440`、slot `0,0,2560,1440`（`logs/60_full_renderer.json`）；Win32 可见窗口 `0,0,2560,1440`（`logs/60_full_winrects.txt` 第一行；另有浮层窗）。
- 切回窗口：Win32 可见窗口回到 `672,293,1216×814`（`logs/60_back_winrects.txt`），渲染器 `inner 1200×806`、定位 `x=672,y=293`（`logs/60_back_renderer.json`），slot `0,134,1200,672`（`logs/60_back_renderer.json`）；`DISP mode=window ... win=680,293,1200,806` 与 Win32 差 8px 属 Electron 无边框窗口既有 quirk（见 backlog ⑤），实际窗口/渲染器回到切前位置与尺寸。
- 独占全屏档：`DISP_MODES = ['window','borderless','actual']`，产品没有「独占全屏」这一档（全屏即无边框），故无独占全屏读数。

## 三、全屏菜单定位最终形态

- **两套模式统一成一套「贴锚点元素」**：
  - 锚点取法 `app/index.html:1490 menuAnchorRect()`：窗口模式取被点的顶部按钮 `.rf[data-m="<S.menu>"]` 的 `getBoundingClientRect()`；全屏取主进程随 `chrome:ball-pick` 回传的球菜单项 rect `menuAnchorFs`（由 `main/index.js:2919 chrome:ball-pick` 用 chromeWin bounds + 主窗 contentBounds/zoom 换算成主窗 CSS 坐标），拿不到时退回悬浮球位置 `S.rd.ballPos`，再退回右上角 46×46。
  - 尺寸与二级项位置量测 `app/index.html:1514 measureMenuLayout()`：在 `visibility:hidden` 的临时宿主里克隆 `#rmenu/#rsub`，量出主菜单宽高与 `.ritem[data-g="S.menu2"]` 相对一级面板的 rect，两套模式共用，用完即删；全屏下页内 `#rmenu` 已是 `display:none`，不靠在原位量隐藏节点。
  - 推送 `app/index.html:1552 pushMenuToWindow()` 改报 `{theme, anchor, menu:{cls,html,w,h}, sub:{cls,html,w,h,item}}`；旧 `{theme, union, panels}` 口径仍留给帧明细/右键状态栏面板。
- **定位只有一份：主进程 `main/index.js:2951 layoutAnchorPanels(payload)`**（常量 `MENU_EDGE_MARGIN=8`、`MENU_ANCHOR_GAP=6`、`MENU_SUB_GAP=4`；viewport 由 `screen.getDisplayMatching(mainWindow.getBounds()).bounds` 经 contentBounds/zoom 换算成主窗 CSS）：
  - 一级水平：`mx=ax`（锚点左缘对齐）；若 `mx+mw > vpRight=vp.x+vp.w-8` 则 `mx=vpRight-mw`（往左挪）；再钳 `mx>=vp.x+8`。
  - 一级垂直：默认 `my=ay+ah+6`（锚点下方）；若 `my+mh > vpBottom=vp.y+vp.h-8` 则翻到上方 `my=ay-6-mh` 并记 `vflip=above`，再钳上下边界。
  - 二级水平：先试右侧 `rightX=itemRight+4`，若 `rightX+sw <= vpRight` 则 `flip=right`；否则试左侧 `leftX=itemLeft-4-sw`，若 `leftX >= vp.x+8` 则 `flip=left`（贴一级项左缘向左展开）；两侧都放不下才按边界 `clamp`（`max(vp.x+8, vpRight-sw)`）。
  - 二级垂直：`sy=itemTop`，底/顶越界则钳进屏幕。
  - 定位结果写 `MENUOPEN ... type=anchor ... vflip=... sub=... subflip=...` 到 `core/build/t07-render.log`。
- 菜单窗仍走既有 `menuWin`（`menu:open`），chrome 悬浮球/中央框仍走 `chromeWin`，未新造第三个置顶窗；卡 5 的 1px 描边/无暗边口径保持。

## 四、让位判定证据

1. **`menuAvoidBottomCss` 改动后返回 0**：全屏菜单（`tools`）真实打开时读取 `logs/610_menuavoid_fullscreen.json`：
   - `menu="tools"`、`standalone=true`、`menuAvoidBottomCss=0`、`chromeTopInset=0`、`topInset=0`、`slotCss={0,0,2560,1440}`；
   - 同次读数 `#rmenu.show` 的 computed `display:none; visibility:hidden`、rect `0,0,0,0`（`rows` 里唯一命中的 `#rmenu.show`）。即除了函数首行 `if(standaloneMenuActive()) return 0` 直接归零外，页内也确实没有可让位的菜单对象（双重成立，不是碰巧没触发）。
2. **顶栏让位 `chromeTopInset` 未变**：`git diff` 里 `chromeTopInset()` / `rectOfEl()` 及 `slotGeom` 一行未改；读数全屏 `chromeTopInset=0, topInset=0`（`logs/610_menuavoid_fullscreen.json`），窗口模式 `chromeTopInset=134, topInset=134`（`logs/610_window_inset.json`、`logs/610_window_slot_fresh.json`），与改动前口径一致。
3. **`.fmenu/.fsub` 分支未变**：`git diff` 中 `menuAvoidBottomCss` 函数体与 `.fmenu/.fsub` CSS/JS 一行未改；另做单元式验证 `logs/610_fmenu_branch_check.json`：在页面里临时挂一个 `.floatwin`（`.fmenu.show` 底边 152、`.fsub.show` 底边 132.8），临时把 `standaloneMenuActive` 置 false（仅验证分支计算）调用 `menuAvoidBottomCss(fw,g)` 返回 `152`（命中 `.fmenu.show` 底边，浮窗旧避让分支仍有效），恢复 guard 后返回 `0`（与现有 `standaloneMenuActive` 短路一致）；验证节点用完已移除。
4. 未动置顶/前台切换/切走就撤（卡 7）；未动 menuWin blur；未动 10 秒/1 秒统计、帧明细、右键设置面板、中央提示框、菜单闸与 UIMENU down（`git diff` 可核）。

---

## 五、9 项验收逐项结论（对应总验收第 9 项）

| # | 项 | 结论 | 证据 |
|---|---|---|---|
| 1 | 【6.0 前置】真全屏铺满 + 切回窗口回到切前 | **通过** | `logs/60_all_disp_log.txt`（borderless `win=0,0,2560,1440 display=0,0,2560,1440 resizable=0` 四条相等）、`logs/60_full_renderer.json`（inner 2560×1440、slot 0,0,2560,1440）、`logs/60_full_winrects.txt`（Win32 可见窗 0,0,2560,1440）；切回：`logs/60_back_winrects.txt`（672,293,1216×814）、`logs/60_back_renderer.json`（x=672,y=293,inner 1200×806,slot 0,134,1200,672）、`logs/60_back_disp_log.txt` |
| 2 | 【总验收 9 主项】全屏菜单贴被点元素展开 | **通过** | `logs/62_fs_menu_open.json`：锚点（chrome 球菜单项）`{x:1135,y:233,w:80,h:32}`，一级菜单 `{x:1135,y:271,w:248,h:187}` → 水平左缘对齐（1135=1135），垂直在锚点下方 6px（233+32+6=271），`vflip=below`；另一组靠右锚点 `logs/64_fs_menu_open_right.json`：锚点 `{x:2447,y:233,w:80,h:32}`，菜单 `{x:2304,y:271,w:248,h:187}` → 左缘溢出后左移到 `2560-8-248=2304`（右缘贴 2552=屏内 8px 余量），垂直仍下方；截图 `screens/62_fs_menu_anchor_below.png` |
| 3 | 二级菜单左右翻（靠右项翻左、靠左项展右） | **通过** | 靠左锚点 1135 hover「隐私屏」：`logs/63_fs_submenu_hover.json` `sub.flip=right`、sub `{x:1376,y:358.75,w:346,h:153}` = itemRight(1372)+4，截图 `screens/63_fs_submenu_right.png`；靠右锚点 2447 hover「隐私屏」：`logs/64_fs_submenu_left.json` `sub.flip=left`、sub `{x:1965,y:358.75,w:346,h:153}` = itemLeft(2315)-4-346，位于主菜单左侧且 x≥8、x+w=2311≤2552，截图 `screens/64_fs_submenu_left.png`；`log` 见 `MENUOPEN ... sub=1376,359,346,153 subflip=right` 与 `sub=1965,359,346,153 subflip=left` |
| 4 | 【零位移】菜单开前/开后 `render:rect` 四字段一致 + 全屏整屏像素比对一致 | **通过** | 读数 `logs/65b_probe_closed_before.json` 与 `logs/65b_probe_menu_open.json`：两次均 `rect={x:0,y:0,w:2560,h:1440}`, `css` 相同, `dpr=1`, `inner=2560×1440`；像素比对：A 机播放静态棋盘+色块（`C:/card6_static.ps1`），闭菜单 `screens/65b_static_closed_before.png` vs 开菜单 `screens/65b_static_menu_open.png`，用 `scripts/diff.py` 排除菜单窗 `2300,266,260,200`、悬浮球 `2480,20,70,70`、远端残影光标 `2478,238,40,40` 后 `logs/65b_pixel_diff_closed_vs_open_masked.txt`：total=3,628,380 px，thr0 差异 18,412 px、maxChannelDelta=4（编码 LSB），thr8/thr16/thr24 均 0 px；菜单左侧 `0,0,2300,1440` 区域零差异（`logs/65b_static_drift_left_of_menu.txt`：total=3,312,000, thr0 pixels=0）；两张闭菜单静态帧漂移仅 168px 光标残影（`logs/65b_static_drift_check.txt`，其余 3,686,232px 一致）。注：动画壁纸裸截图 `logs/65_pixel_diff_*` 仅作废弃说明 |
| 5 | 菜单在画面之上（完整可见不被 core 盖） | **通过** | `screens/65b_static_menu_open.png`（静态全屏画面 + 菜单完整浮于其上）、`screens/64_fs_submenu_left.png`、`screens/63_fs_submenu_right.png`；menuWin 为既有置顶窗（同卡5） |
| 6 | 页内无副本（全屏菜单开时 `#rmenu` DOM 状态 + 截图） | **通过** | `logs/62_fs_menu_open.json` `rmenu:{display:"none",visibility:"hidden",visibleRect:{0,0,0,0},childCount:6}`、`remCls="remote show full standalone-menu fs-menu"`；`logs/610_menuavoid_fullscreen.json` 菜单开时 `tools`：`#rmenu.show` `display:none;visibility:hidden;rect=0,0,0,0`；截图 `screens/65b_static_menu_open.png`、`screens/62_fs_menu_anchor_below.png` 可见下方无第二份菜单（DOM 元素保留供事件委托，但不渲染） |
| 7 | 窗口模式回归（贴顶部按钮、二级正常、无暗边） | **通过** | `logs/67_win_menu_open.json`：点顶部「功能」按钮锚点 `{x:230,y:93,w:48,h:29}`，菜单 `{x:230,y:128,w:248,h:187}`（左缘对齐、下方 6px），`menuWin` 窗 `909,420,250×189`；`logs/67_win_submenu_win.json`：二级 `flip=right` 面板 rect `{242,89,346,153}`（主窗 CSS = 471,215.75），窗 `909,420,589×243`；截图 `screens/67_win_menu_open.png`、`screens/67_win_submenu_open.png`（1px 描边、无暗边）；`logs/67_win_topbtns.json` 为顶部按钮 rect |
| 8 | 卡5 不回退：全屏点画面收起且不到远端；全屏 Esc 收起 | **通过** | 点画面：`logs/68_open_before_click.json`（开时 menu=tools）→ `logs/68_after_click_close.json`（关闭后 menu=null, menu2=null, winKind=null, shown=false, gate=false），`logs/68_click_dismiss.json` 同；A 机侧 `logs/68_A_before.txt` 与 `logs/68_A_after.txt`：cursor 均停在 `2487,249`，`clickLogLines=4`（count 仍 2，无新增 down）→ 那一下未到远端。Esc：`logs/68_esc_dismiss.json`（menu=null, shown=false, gate=false） |
| 9 | 零位移反向证明（开菜单→点画质面板→关，画面矩形四条全程不变） | **通过** | `logs/69_rect_series.json`：`scripts/sample9.js` 连续采 72 条（约 7.2s，球→画质菜单→Esc 全程），72 条 `rect` 全部 `{x:0,y:0,w:2560,h:1440}`（unique=1）；期间 `t07-render.log` 记录画质菜单开启 `MENUOPEN ... win=2175,126,378,231 anchor=2447,89,80,32 menu=2176,127,376,229 vflip=below`，开关前后矩形未变 |

> 9 项全部真机实测，**全部通过**，无未验证项。真机：N=FROSTIX 控制端 dev Electron + 现 smcore.exe，A=PC-20260803HECV 被控端（192.168.31.178）。

---

## 六、本地提交

- 短哈希与 message 见回交正文；提交前 `git add` 仅 `app/chrome.html app/index.html main/index.js main/preload.js`。
- 提交后 `git status --short`：源码干净，仅剩既存 `m core/third_party/moonlight-common-c`、既存 `M docs/0.10-evidence/card5/logs/electron_stdout.txt` 与未跟踪 `docs/` 证据目录（`docs/0.10-evidence/card3/`、`docs/0.10-evidence/card6/`、`docs/0.10-定位清单.md`）。

## 七、Backlog

1. **上一卡 `writeRenderLog`「未落盘」查清**：不是没落盘，是落盘目录不同——它写入 `D:\dev\SunMoonLink\core\build\t07-render.log`（本卡所有 `DISP`/`MENUOPEN` 日志均在此文件可见），而非 `%APPDATA%\SunMoonLink\logs\renderer-*.log`；无需改代码。
2. **全屏悬浮球位置未随窗口→全屏重排**：窗口模式切无边框全屏后，chrome 悬浮球沿用窗口期坐标（实测落在 `1128,26` 或 `1144,26`，未自动贴右上角）；`chrome.html sync` 只在 `last.ball===null` 时初始化且不随显示器尺寸变化。本卡取证用真实 SendInput 把它拖到右侧 `2486,26` 后完成；不影响菜单锚定（锚点来自实际球/球菜单项 rect）。建议后续版本决定是否在全屏切换时把球重排到右上角默认位。
3. **menuWin `?menu=1` 会跑整页 init（已在本卡修）**：菜单窗加载同源 `index.html?menu=1` 时原先会执行 `render()/applyScale()/refreshAudioCaps()/loadSelfHardware()/syncDeviceListFromCerts()/pushFullHotkey()`，全屏一开菜单窗就把主窗 inner 尺寸拉回 `1200×806`。本卡已给这些入口加 `if(IS_MENU_WIN) return;` 守卫解决（属 6.0/零位移前置必改）。
4. **A 机动态壁纸导致裸截图像素比对不可用**：A 机桌面 wallpaper 动画会让两张全屏截图 diff 很大（`logs/65_pixel_diff_*` 已废弃仅说明）；改用 `C:\card6_static.ps1` 全屏静态棋盘+色块后得到可比读数（本卡已停测试窗，脚本与 pid 文件留在 A 机 `C:\card6_static.ps1`、`C:\card6_static.pid`）。
5. **窗口模式 `getBounds()` 与 Win32 可见窗口差 8px**：窗口模式主进程 `getBounds()` 报 `680,293,1200,806`，而 Win32 可见窗/渲染器实际是 `672,293,1216×814`（inner 1200×806），属 Electron 无边框窗口既有 quirk；全屏下主进程 `getBounds()` 与显示器 bounds 完全一致。菜单定位 viewport 已按显示器 bounds 换算，不受这 8px 影响。
6. **`menuAvoidBottomCss` 的 `standaloneMenuActive` 短路范围变大**：卡 6 去掉 `!S.full` 后，全屏下 `standaloneMenuActive()` 也恒真，`menuAvoidBottomCss` 首行直接返回 0（含同一 scope 内的 `.fmenu/.fsub`，本卡不属浮窗菜单，未改其分支；验证见 `logs/610_fmenu_branch_check.json`）。如需浮窗在串流页内恢复旧底边避让，后续需单独把 `#rmenu/#rsub` 与 `.fmenu/.fsub` 的短路条件拆开，本卡按 6.3「全屏不再产生让位量、不动 .fmenu/.fsub 分支」未做拆分。
7. **卡 7 待办（本卡未碰）**：置顶/前台切换、「切走就撤」、menuWin blur 逻辑按卡 7 安排处理；本卡未改。
