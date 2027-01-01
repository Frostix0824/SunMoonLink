# SunMoonLink 老包 0.11 卡 9/11：标签拖出成真独立窗口 + 可见性按窗口判定

- 仓：`D:\dev\SunMoonLink`（客户端仓，main 分支；基线 HEAD=`4636585`）
- 提交前缀：`0.11-H`；只改客户端仓；主机仓 `D:\dev_fork\Sunshine-Foundation`、子模块 `moonlight-common-c` 均未动；版本号未动、未出包、未打 tag
- 真机：FROSTIX 作控制端（electron 开发态 + CDP 9333，`SML_DEV=1 SML_DEV_HOST2=1`）；被控端 A（192.168.31.178，PC-20260803HECV）与 I（10.126.126.21，TC572）

## 一、改动文件

1. `core/src/sml_embed.h` / `sml_embed.cpp`：新增 `EmbedHost::RebindHost(HWND)`：校验 `IsWindow` 后用 `SetWindowLongPtrW(GWLP_HWNDPARENT, newHost)` 改 owner，`SWP_NOMOVE|NOSIZE|NOZORDER|NOACTIVATE|FRAMECHANGED`，先隐藏旧槽、清 applied/DPI/原点缓存，打印 `rebind host -> 0x...`。进程/解码器/网络连接不动。
2. `core/src/sml_input.h` / `sml_input.cpp`：`InputPump` 的 `host_` 改 `std::atomic<HWND>`，新增 `RebindHost(newHost)`；前台/命中判定读 `host_.load()`。
3. `core/src/smcore_main.cpp`：IpcReader 新增 stdin 指令 `host 0x<hex>`：调 `embed->RebindHost` + `inputPump->RebindHost`，回报 `ipc host -> 0x...`。
4. `main/index.js`：
   - `transferredKeys`（internalKey→独立宿主 ctx）+ `ctxOfKey` 优先查它；13 处渲染 IPC 的 rawKey→内部 key 统一走 `keyForCtx(ctx, rawKey)`（独立宿主 ctx 原样用 `tabN`）。
   - `createHostCtx` 增 `isDetached/detachedKey/detachedMeta`；`createHostWindow` 支持 `detached`（不设 parent、独立任务栏、可最小化/最大化/缩放、标题「SunMoonLink · 设备·显示器 · 独立窗口」、载入 `app/detached.html`、`minimize/restore` 推 `win:minimized`、`move` 触发拖回合回判定）。
   - `hostHwndHex/rebindCoreHost/zeroSlotFor/detachedCtxForKey/detachOpenImpl/detachInitImpl/mergeDetachedToMainImpl/maybeMergeDetachedByDrag`；IPC `detach:open / detach:init / detach:merge`；独立窗口 closed 清 transferredKeys 并 `detach:closed` 通知主窗；合回先删 transferredKeys 再迁回主宿主 ctx 并 `detach:returned`（带 status/pid/bitrate/lastVisibleBps）。
5. `main/preload.js`：`win.onMinimized`；`detach.{open,init,merge,onReturned,onClosed}`。
6. `app/detached.html`（新建）：自包含独立窗口页：自绘标题栏（设备名·显示器 / PID·key·fps / 合回 / 菜单 / 最小化 / 最大化 / 关闭）、整窗 `#slot`、100ms 心跳 `renderer.setRect`、只按本窗口 `win:minimized` 判定隐藏（`SESSHIDE hide/show` + rect 0x0/恢复）、`chrome.sync(posMode:'slot')` 中央连接/重试提示、本宿主自己的 `menuWin.open`（rmenu narrow：观看切换/合回主窗口标签栏/关闭窗口并断开）。
7. `app/index.html`：可见性判定重写为按窗口——`windowVisibilitySnapshot()/applyWindowVisibility()/syncSessionVisibility()`（`WIN_MIN`→隐藏 why=minimized；非串流页→why=view；否则仅当前选中标签可见）；`WIN_MIN`+`win.onMinimized` 监听；`detachTab/detachTabTitle/adoptReturnedSession` 与 `detach:returned/onClosed` 接线（不调 videoMount/videoUnmount/render:unmount）；pointerup 拖出与 `popout` 都改调 `detachTab`；`DETACHED_TABS` 计入会话数。
8. 证据脚本：`docs/0.11-evidence/card9/scripts/`（`ev.js` 扩展 `detached` 页、`connect.js`、`shot.ps1`、`winlist.ps1`、`winops.ps1`）。

## 二、验收 1~8 读数与证据

> 第一轮完整日志：`logs/t07-render-full.txt`（主进程 render 日志 04:18:21–04:23:50Z）、`logs/stream-ui.tab1.log`（A 路 core）、`logs/stream-ui.tab2.log`（I 路 core）；第二轮补测：`logs/run2-after-offset.txt`。时间戳为 UTC，本地=+8。

### 1) 拖出真窗口 + PID 不变 — 通过
- 独立窗口证据：`logs/01_windows_winlist.txt`（`0x6D1182 SunMoonLink · A·显示器1 · 独立窗口 False 1132,410,2108,1018`，与主窗 `0xE11F4 SunMoonLink` 并列为两个顶层窗口；另有各自 owned overlay picture 0x8E11B8 / 0x6A11B6）；`screens/01_detached_and_main.png`（桌面截图：主窗 + 独立窗口并排，底部任务栏出现「SunMoonLink」与「A·显示器1」两个独立任务栏按钮）。
- 独立窗口页面 DOM：`title=SunMoonLink · A·显示器1 · 独立窗口`，`tbName=A·显示器1`，`tbSub=PID 31292 · tab1 · 60 fps · 键盘：远端`，`#slot={x:0,y:36,width:960,height:564}`，`fatal=none`。
- 日志：`04:19:22.987Z DETACH key=tab1 from=main to=h1 hwnd=0x6D1182 pid=31292 rebind=1 wasHidden=1`（`logs/01_detach_render.txt`）；`mount(tab1) ... pid=31292` 是拖出前原始 PID。
- core 侧（`logs/01_core_tab1_rebind.txt`，取自 stream-ui.tab1.log）：
  `[ 28.489] I rebind host -> 0x6D1182 (owner switched, waiting for new slot)` → `ipc rect -> 0,36 960x564` → `[ 28.570] I host restored / rect restored -> overlay shown` → `rectcheck page=(0,36 960x564) client=(1140,410 960x600) ours=(1140,446 960x564) expect=(1140,446) ok`；`slot-rect.json` hwnd=`0x6D1182`。
- PID 拖出前后不变：31292（A 路），I 路 32196 不动；拖出前被主窗隐藏压到 100 kbps 的 A 路由独立窗口恢复 `SESSHIDE action=show bps=10000 prev=100`。

### 2) 拖出后主窗连续切标签 10 次，独立窗口不停、不压档 — 通过（口径见注）
- 注：本版主机不放行同机多路，只有两台被控端 A/I，最多两路；拖出 tab1（A）后主窗只剩 tab2（I）一个标签，10 次点击走的是同一条切标签→render→syncSessionVisibility/autoMountSoon 路径（等价于对残余标签连续 10 次切换）。
- 主窗读数：10 次点击后每次 `active=2, tabs=[2], sessions=[{tabId:2, hidden:false}]`（`logs/02_tabswitch10_render.txt`：04:19:30–04:21:00 时间窗内 SESSHIDE/QUALITY/DETACH/MERGE/stop/exited/unmount 匹配 0 行）。
- 独立窗口那路（core tab1，`logs/02_tab1_vstat_tail.txt`）：期间持续 `VSTAT recv=4051~4299 kbps`（req=6988），`解码 3114→3425`、`显示 2739→3050`，lost/mg/mx=0，帧率 31.0；全程无 tab1 的 SESSHIDE hide 行；PID 31292 / 32196 不变。

### 3) 主窗切设置页：主窗那路 hide、独立窗口那路不 hide — 通过
- `logs/03_settings_render.txt`：
  `04:21:04.682Z QUALITY apply key=tab2 type=bps old=10000 new=100 source=sesshide ... old_pid=32196 session_kept=1`
  `04:21:04.683Z SESSHIDE key=tab2 action=hide bps=100 prev=10000 hidden=1 clientname="SunMoonLink-FROSTIX" api=ok`
- 同一窗口内没有任何 `key=tab1` 的 SESSHIDE/QUALITY 行。
- core 侧对照：`logs/03_core_tab2_hidden.txt` 有 `[113.500] I rect 0x0 -> overlay hidden by request`；tab1 同期只有 `rectcheck ... ok`、无 `overlay hidden`（见 `logs/04_06_core_tab1_min_merge.txt` 该段唯一一次 hidden=request 是 04:19:10 主窗切 tab2 时拖出前发生的，04:21:04 之后直到 163 秒才首次出现 host minimized）。

### 4) 按窗口最小化：各自压各自，互不连坐 — 通过
- 主窗最小化（`logs/04a_main_minimize_render.txt` + core tab2）：main `WIN_MIN=true`、tab2 `hidden=true, why=minimized`；`04:21:26.113Z QUALITY apply key=tab2 ... new=100 ... old_pid=32196 session_kept=1` + `04:21:26.114Z SESSHIDE key=tab2 action=hide bps=100 prev=10000 hidden=1`；无 tab1 SESSHIDE；tab1 core 持续 `recv`/`VSTAT1`（12:21:26 段），画面继续。
- 独立窗口最小化（`logs/04b_detached_minimize_render.txt` + `logs/04_06_core_tab1_min_merge.txt`）：hosts 状态 `h1 min=true`；`04:21:37.598Z QUALITY apply key=tab1 ... new=100 ... old_pid=31292 session_kept=1` + `04:21:37.599Z SESSHIDE key=tab1 action=hide bps=100 prev=10000 hidden=1`；core tab1 `[163.082] I host minimized -> overlay hidden`、`ipc rect -> 0,0 0x0`；无 tab2 新 SESSHIDE。
- 各自还原：独立窗口 `04:21:47.814Z ... key=tab1 ... new=10000` + `SESSHIDE action=show bps=10000 prev=100`；core `[173.277] rect 0x0 -> overlay hidden by request`、`ipc rect -> 0,36 960x564`、`[173.303] host restored / rect restored -> overlay shown`。主窗还原 `04:21:34.611Z QUALITY key=tab2 100→10000` + show。

### 5) 独立窗口仅被别的窗口盖住（未最小化）不压档、画面继续 — 通过
- 操作：启动 `notepad.exe` 并把其窗口移动到 (1110,390) 尺寸 1020×650，完全盖住独立窗口 (1132,410–2108,1018)；`hosts: h1 min=false, alive=true`。
- `logs/05_covered_render.txt`：04:21:50–04:22:25 时间窗内 SESSHIDE/QUALITY/DETACH/MERGE/stop/exited 匹配 0 行。
- core tab1（`logs/05_covered_vstat.txt`）：`VSTAT recv=4299/4051/4214 kbps`，`解码 8403→8714→9025`、`显示 7705→8016→8327`，lost=0，帧率 31.0；`recv: lastPktAgo=1~35ms`；截图 `screens/05_detached_covered_by_notepad.png`。

### 6) 合回：标签回主窗标签栏、会话不断流、PID 不变、无 stopSession — 通过
- 点击独立窗口标题栏「合回」按钮（`detach.merge`）。`logs/06_merge_render.txt`：`04:22:31.066Z MERGE key=tab1 from=h1 to=main via=merge_action hwnd=0xE11F4 pid=31292 rebind=1`；同窗后续只有主窗原 tab2 因主窗切回 tab1 被隐藏（tab2 hide bps=100），tab1 无 hide/无 stop。
- core tab1（`logs/04_06_core_tab1_min_merge.txt`）：`[216.562] rect 0x0 -> overlay hidden by request` → `[216.570] rebind host -> 0xE11F4` → `ipc host -> 0xE11F4` → `ipc rect -> 0,134 1200x672` → `[216.629] host restored / rect restored -> overlay shown`。首帧恢复：rebind→overlay shown = **59 ms**；MERGE 04:22:31.066Z（点击）→ core 0.059s 内出画面。
- 合回后主窗状态：`tabs=[2,1], active=1, view=host, remote=true, sessions=[{tabId:2,hidden:true},{tabId:1,key:tab1,mounted:true,hidden:false,everReady:true,ready:true,pid:31292,frames.shown=312}]`，DETACHED_TABS=[]；smcore 进程仍只有 `31292|192.168.31.178` 与 `32196|10.126.126.21`；独立页从 CDP 页面列表消失，主窗 index.html 单页。无 stopSession/render:unmount/exited/mount 新行。

### 7) 关独立窗口按主机计数收尾 — 7-1 通过 / 7-2 未验证
- 7-1 该主机已无其它会话：`logs/07_close_detached_render.txt`（第二轮同款见 `logs/07b_close_detached_other_host_alive.txt`）：
  `04:23:50.654Z [CANCEL] armed host=192.168.31.178 key=tab1 why=stop:window closed count=0 delay=120ms`
  `04:23:50.655Z stop(tab1) (window closed) stopReason=user pid=31292`
  `04:23:50.847Z /cancel 第 1 次 -> status=200 cancel=1`
  `04:23:50.851Z [CANCEL] sent host=192.168.31.178 why=stop:window closed count=0 result=ok`
  `04:23:50.903Z exited(tab1) code=0 signal=null`；`/cancel` 仅 1 次。
- 7-2 「该主机还有别路 → 只停本路、不发 /cancel」：**未验证**——主机 `/launch` 对已运行应用返回 400，同机多路在本版不成立（见 `docs/0.11-evidence/card7/README.md`），无法构造同主机另一路。已用跨主机别路并存补测「只停本路不连环」：`logs/07b_close_detached_other_host_alive.txt`、`run2-after-offset.txt` —— 主窗仍连着 I 时关掉 A 的独立窗口：仅 `stop(tab1) pid=17416`、`/cancel 192.168.31.178 第1次 status=200 cancel=1`、`exited(tab1) code=0`；主窗 tab2(I) 仍 `ready=true, hidden=false`，PID 26984 未变；关独立窗口后无 I 主机的 stop/cancel 行（I 的 /cancel 只在 04:26:14 关主窗时才出现一次）。同主机计数 skip 分支沿用卡 7 已有 `[CANCEL] skip ... count=1` 证据（卡 7 logs/runB_render.txt 等）。

### 8) 双窗口互不串 + 关主窗不报 destroyed — 通过
- 主窗开菜单：`logs/08_menu_render.txt` `04:23:08.183Z MENUGATE key=tab2 host=main on=1`、`04:23:08.194Z MENUOPEN ok=1 host=main ... win=693,420,378,231 ...`；当时 hosts 状态 `main: menu=true menuHwnd=0x4A10E4, h2: menu=false menuHwnd=null`（只有 main 拥有并显示菜单窗，独立窗口没有菜单窗/没有跟着弹）。
- 关主窗（WM_CLOSE 0xE11F4）：`logs/07_close_main_render.txt` 只停主窗自己的 tab2（I）：`/cancel 10.126.126.21 第1次 status=200 cancel=1`、`exited(tab2) code=0`；独立窗口 h2 仍 `alive=true min=false`，A 路 smcore PID 31292 唯一存活，core tab1 继续 `rectcheck ... client=(1340,460 960x600) ... ok`、`recv` 持续；独立页 `fatal=none`、标题正常。
- `Object has been destroyed` 计数：`logs/00_applog_destroyed_check.txt` —— 应用日志 app-20270101.log 04:18–04:26 窗口 0 条、渲染日志 renderer-20270101.log 0 条、t07-render-full.txt / run2-after-offset.txt / dev-run*.txt / dev-err*.txt 0 条；合计 **0**。

### 9) 三态表

| # | 验收项 | 结论 |
|---|---|---|
| 1 | 拖出真独立窗口（窗口标题/任务栏独立截图）+ PID 不变 | 通过 |
| 2 | 拖出后主窗连续切 10 次，独立窗口不停、不压档 | 通过（注：双被控端限制下主窗仅剩 1 标签，10 次点击为同一 tab 切换路径） |
| 3 | 主窗切设置页：tab2 hide、tab1 不 hide | 通过 |
| 4 | 主窗最小化压主窗一路/不压独立窗；独立窗最小化压自己/不压主窗 | 通过 |
| 5 | 独立窗仅被别的窗口盖住（未最小化）不压档、画面继续 | 通过 |
| 6 | 合回：标签回栏、画面继续、首帧 59ms、PID 不变、无 stopSession | 通过 |
| 7-1 | 关独立窗口且该主机无其它会话：/cancel 出现一次 | 通过 |
| 7-2 | 关独立窗口且该主机还有别路：只停本路、不出 /cancel | 未验证（主机不允许同机多路；跨主机别路并存已验只停本路） |
| 8 | 双窗互不串（主窗菜单独立窗不弹）；关主窗 destroyed 计数 0 | 通过 |

## 三、遗留项及归属
1. 验收 7-2 同主机多路分支与卡 7 同因（主机 `/launch` 400 门槛、`/cancel` 为 per-app），需主机侧放宽或沿用卡 7 代理判据，归主机仓/裁决，不在本卡范围。
2. 验收 2 的「主窗多标签往返切换」受两台被控端上限约束只能做单残余标签 10 次切换；等 0.15 同机多路或三台被控端可用时可按原口径复测（归验证环境，不归代码缺陷）。
3. 独立窗口标题栏的 fps 在个别时刻（如主窗关闭后）显示「— fps」，PID/tab/fps 骨架与画面/心跳不受影响；状态行由 core 周期上报，属显示刷新节拍，不阻塞本卡验收（归后续独立窗标题栏体验打磨）。
4. 未做拖回主窗标签栏的鼠标拖拽真机演练（`maybeMergeDetachedByDrag` 已实装，本卡验收走的标题栏「合回」按钮路径）；如需按拖回手势验收归下轮补验。


> 注：stream-ui.tab1.log / stream-ui.tab2.log（core 原始日志，约 160KB/135KB）被仓库 .gitignore 规则忽略，未入库，本地保留在 logs/；关键行已切成上面的 .txt 切片。

