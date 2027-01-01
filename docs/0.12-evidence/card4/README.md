# v0.12 卡 4/7 · 0.11 三条小尾巴 证据（README 写结论）

日期：2027-01-01　仓库：`D:\dev\SunMoonLink`（老包，main）　主机仓 `D:\dev_fork\Sunshine-Foundation` @ dd72860 未动

---

## 结论摘要

| 尾巴 | 结论 | 改动文件 / 行号（改后） |
|---|---|---|
| 1 · Release 版 10 秒统计日志重复写 | **VSTAT 本身不复现重复**：打包版（`dist\win-unpacked`，app.isPackaged=true，0.11-J 现成包）连跑 82 秒，10 秒一条 VSTAT，每条正好 1 次，main 里也只有 `stdout → writeCoreChunk → sess.logFd` 一处写。**真正每 10 秒重复落一行的是 `release(...) timeout=10000ms`**：`releaseHost()` 的 10 秒定时器在子进程正常 `exit=0` 后没有 `clearTimeout`，退出 10 秒后又写一条超时行（同一次释放两行：`exit=0` + `timeout=10000ms`）。已修：`finish()` 里撤定时器，退出走 exit 分支、超时走 timeout 分支，两者互斥，同一次释放只落一行；日志格式/字段顺序未改，未用去重表，未关日志/降级别。 | `main/index.js` 2568–2620（`releaseHost`：2572 `let timer=null`、2581 `clearTimeout`、2609 `timer=setTimeout`） |
| 2 · 独立窗标题栏偶尔出现「— fps」 | 根因：`fpsText()` 在无状态/帧数为 0 时返回 `'— fps'`，`updateTitle()` 无条件把它拼进 `#tbSub`。已改为「没有数就不出现这一项」：无状态或帧数不为正数时返回空串、`updateTitle()` 不拼该段；有正帧数才显示 `N fps`。chrome 状态栏那份改用独立窗 payload 的 `fpsValid` 标记：无 fps 时整个 `.cf` fps 字段 `display:none`（不写破折号占位），隐藏态点 `#cFps` 只当点面板外收起、不报错也不开帧明细；主窗 payload 不带 `fpsValid`，主窗 `#rFps/fFps` 口径未动。 | `app/detached.html` 214–220（`fpsText`）、231（`updateTitle`）、246/259–261（`syncChrome` 的 `fpsValid`）；`app/chrome.html` 157–160、171、244–253（点击隐藏字段守卫） |
| 3 · 关掉当前活动标签后切到剩余标签 | 根因：`closeTabById()` 在 `S.active===id` 分支无条件 `S.remote=false`，把刚算好的左邻 id 又退回设备页。已改：还剩标签时留在串流视图，`S.active=左邻（idx-1）`，关的是最左（idx=0）时取原右侧第一个（splice 后同下标）；只切活动项与设备上下文（同 `act==='tab'` 写法），不重新 mount/握手：该路已有会话时 `render()` 直接放回原位出画面，左邻重连中时照旧显示「重连中」弱提示不退回设备页；不剩标签才退设备页并清计时器；关非活动标签不动激活项/其余标签。 | `app/index.html` 3951–3990（`closeTabById`：3970–3987，核心 3975–3982） |

提交：
- `0.12-3` 已单独提交：`0eaff6a`（卡 3 默认窗口 1200×800 / 界面压到 125）
- `0.12-4` 本卡单独一笔（源码 + 本目录 README/screens/scripts，不含 logs）

---

## 尾巴 1：10 秒统计日志重复写

### 1) 先取证：打包版 VSTAT 每 10 秒正好一条（未复现「两次」）

打包版：`D:\dev\SunMoonLink\dist\win-unpacked\SunMoonLink.exe --remote-debugging-port=9444`，连 A 机 192.168.31.178 串流 82 秒；日志 `%APPDATA%\SunMoonLink\logs\core-tab1-20270101.log`（`VSTAT` 行本身不带时间，用紧随其后那条 `VSTAT1 ... t=<ms>` 的单调毫秒数配对）：

| # | VSTAT 所在行 | 紧随 VSTAT1 的 t(ms) | 与上一条间隔(ms) | 本 10 秒窗口内 VSTAT 次数 |
|---|---|---|---|---|
| 1 | L246 | 10284 | — | 1 |
| 2 | L320 | 21283 | 10999 | 1 |
| 3 | L393 | 31296 | 10013 | 1 |
| 4 | L465 | 41278 | 9982 | 1 |
| 5 | L538 | 51276 | 9998 | 1 |
| 6 | L611 | 61272 | 9996 | 1 |
| 7 | L684 | 71269 | 9997 | 1 |
| 8 | L757 | 81283 | 10014 | 1 |

改前片段（打包版，节选前三条；全文见本地 logs/packaged_before_vstat.txt，logs 不入库）：

```
L246: VSTAT recv=4238 req=6988 err=0 gap=36 ses=1 host=14.9/15.8/19.7 ... au=316 fr=315 ... 收到=316 解码=315 显示=315 帧率=31.5 分辨率=2560x1440
L320: VSTAT recv=4193 req=6988 err=0 gap=37 ses=1 host=14.9/15.8/17.0 ... au=312 fr=312 ... 收到=628 解码=627 显示=627 帧率=31.2 分辨率=2560x1440
L393: VSTAT recv=4198 req=6988 err=0 gap=36 ses=1 host=15.0/15.8/16.8 ... au=312 fr=312 ... 收到=940 解码=939 显示=939 帧率=31.1 分辨率=2560x1440
```

核对源码/产物：`main/index.js` 只有 `proc.stdout` 一个监听 → `writeCoreChunk(sess, logFd, ...)` → `fs.writeSync(sess.logFd)` 一处落盘（VSTAT 捕获 5170–5220 只更新内存统计，不再写任何日志）；spawn 参数不带 `--log`；打包产物 `app.asar` 里 `main/index.js` 与 git 7ea9295 逐行一致、`smcore.exe` SHA256 与 `core\build\Release\smcore.exe` 相同（506F1E36…782D）；core 侧只有 `smcore_main.cpp` 一处 `elapsed >= 10000` 打 VSTAT。**结论：VSTAT 通道本来就只有一处写，未改 VSTAT 相关代码（不改格式、字段顺序）。**

### 2) 真正的重复：同一次 release 落两行（退出 10 秒后又写 `timeout=10000ms`）

打包版改前（同一次关标签，`%APPDATA%\SunMoonLink\core-build\t07-render.log`，节选）：

```
2027-01-01T08:34:50.840Z [render] release(192.168.31.178) why=stop:unmount exit=0 tail=... 结果: 主机已释放应用（配对保留）
2027-01-01T08:34:50.840Z [render] [CANCEL] sent host=192.168.31.178 why=stop:unmount count=0 result=ok
2027-01-01T08:34:50.849Z [render] exited(tab1) code=0 signal=null
...
2027-01-01T08:35:00.784Z [render] release(192.168.31.178) why=stop:unmount timeout=10000ms   ← 10 秒后又写一行（重复）
```

根因：`releaseHost()` 里 `p.on('exit')` 调 `finish()` 只 `resolve`，没有清掉 `setTimeout(..., timeoutMs)`；10 秒后定时器照样触发，再写一条 `release(...) timeout=10000ms`。这与 `docs/backlog.md` 0.11 遗留 ①「release 关标签 10 秒后重复打一条 timeout=10000ms 日志」一致。

修法（`main/index.js` `releaseHost` 2568–2620）：`let timer=null`；`finish()` 内 `if (timer) { clearTimeout(timer); timer = null; }`；`timer = setTimeout(...)` 回调首行 `if (done) return;`。退出走 exit 分支、超时走 timeout 分支，同一次释放只落一行；`writeRenderLog` 行文本/字段顺序原样未改。

改后（dev 构建 `electron .`，同一路径 `core\build\t07-render.log`，关闭标签后等了 13 秒）：

```
2027-01-01T08:36:44.251Z [render] release(192.168.31.178) why=stop:unmount exit=0 tail=... 结果: 主机已释放应用（配对保留）
2027-01-01T08:36:44.251Z [render] [CANCEL] sent host=192.168.31.178 why=stop:unmount count=0 result=ok
2027-01-01T08:36:44.261Z [render] exited(tab1) code=0 signal=null
（13 秒内无 timeout=10000ms 行）
```

### 3) 改后 60 秒以上计数（VSTAT 仍每 10 秒正好一条）

dev 构建改后串流 71 秒，`core\build\stream-ui.tab1.log`：

| # | VSTAT 所在行 | 紧随 VSTAT1 的 t(ms) | 与上一条间隔(ms) | 本 10 秒窗口内 VSTAT 次数 |
|---|---|---|---|---|
| 1 | L246 | 10323 | — | 1 |
| 2 | L320 | 21320 | 10997 | 1 |
| 3 | L393 | 31318 | 9998 | 1 |
| 4 | L466 | 41315 | 9997 | 1 |
| 5 | L538 | 51312 | 9997 | 1 |
| 6 | L611 | 61310 | 9998 | 1 |
| 7 | L684 | 71306 | 9996 | 1 |

> 说明：本卡禁止打包，改后 60 秒读数是源码 dev 构建（`electron .`）实测；打包版现成包（0.11-J）改前 82 秒 VSTAT 已是每 10 秒 1 条（上表 1），且本次改动只在 `releaseHost` 的定时器清理，不碰 VSTAT/会话日志落盘通道。

---

## 尾巴 2：独立窗标题栏「— fps」不出现 + chrome 状态栏无 fps 隐藏

### 连开 10 次独立窗（真弹窗 → 读标题栏 → 合回，脚本 `tail2_rounds.js`，读数 `logs/tail2_rounds.json`）

| 次 | 刚弹出时 `#tbSub` | 等 1.6 秒后 `#tbSub` | 含「—」 |
|---|---|---|---|
| 1 | PID 4536 · tab2 · 60 fps · 键盘：远端 | 同左 | 否 |
| 2 | PID 4536 · tab2 · 60 fps · 键盘：远端 | 同左 | 否 |
| 3 | PID 4536 · tab2 · 60 fps · 键盘：远端 | 同左 | 否 |
| 4 | PID 4536 · tab2 · 60 fps · 键盘：远端 | 同左 | 否 |
| 5 | PID 4536 · tab2 · 键盘：远端 | 同左（无 fps 段） | 否 |
| 6 | PID 4536 · tab2 · 键盘：远端 | 同左（无 fps 段） | 否 |
| 7 | PID 4536 · tab2 · 键盘：远端 | 同左（无 fps 段） | 否 |
| 8 | PID 4536 · tab2 · 键盘：远端 | 同左（无 fps 段） | 否 |
| 9 | PID 4536 · tab2 · 键盘：远端 | 同左（无 fps 段） | 否 |
| 10 | PID 4536 · tab2 · 键盘：远端 | 同左（无 fps 段） | 否 |

**10 次开窗「—」出现次数 = 0**（第 5–10 次正好是无 fps 状态：旧代码这里会显示「— fps」，新代码整段不出现）。截图：`screens/tail2_detached_open01.png`（有帧数：`PID 4536 · tab2 · 60 fps · 键盘：远端`）、`screens/tail2_detached_open05.png`（无帧数：`PID 4536 · tab2 · 键盘：远端`，无「—」）。

### 真无状态场景（新起一路后立刻弹出独立窗，脚本 `tail2_nostatus.js`，读数 `logs/tail2_nostatus.json`）

- 无 status 时标题栏：`#tbName = A·显示器1`，`#tbSub = PID 24764 · tab3`（无 fps 段、无破折号）；`document.title = SunMoonLink · A·显示器1 · 独立窗口`。截图 `screens/tail2_detached_nostatus_titlebar.png`。
- 同一时刻 chrome 状态栏（`app/chrome.html` 页面）：`statShow=true`、fps 字段 `display:none`、`#cFps` 文本为空串、`offsetParent=false`；状态栏可见文本 `A·显示器1 — 0:00:00`（fps 整格消失，没有破折号）。截图 `screens/tail2_chrome_nofps_hidden.png`。
- 隐藏态点 `#cFps`：`clickRet=ok`、无 `window.onerror`（`windowError=""`），只走 dismiss，不开帧明细。
- 1.5 秒后 status 到达：标题栏 `PID 24764 · tab3 · 60 fps`；chrome fps 字段 `display:flex`、文本 `60 fps`（有数就正常显示）。

---

## 尾巴 3：关掉当前活动标签后切到剩余标签

脚本 `tail3_close_active.js`，原始读数 `logs/tail3_close_active.json`、`logs/tail3_t07_diff.txt`（logs 不入库）。
测试形态说明：0.11 主机侧同一主机同时只允许一路真实会话，故用「A 机真实串流（tab3，PID 24764）」+「离线设备 I 的占位标签（标 `VIDEO.dead`，不会触发 mount）」凑三标签；关标签真调 `closeTabById()`（与点标签 × 同一入口）。

| 场景 | 操作前 | 操作后读数 | 结论 |
|---|---|---|---|
| ① 三个标签关中间（活动） | tabs=[A·显示器1(id3,真实), I(id8,active), I(id9)]；active=8；sessions=[3]（被隐藏）；active 标签文字 `I·显示器` | tabs=[A·显示器1(id3), I(id9)]；active=3；onTab=`A·显示器1`；remote=true；view=host；sessions=[3]；`sameSessionObj=true`、`mounted=true`、`hidden=false`、`ready=true`；mounting=[]；t07 日志行数 141→141（无新 mount） | 切到左邻、原会话直接出画面、未重新握手/挂载 |
| ② 三个标签关最左（活动） | tabs=[I(id10,active), A·显示器1(id3), I(id9)]；active=10 | tabs=[A·显示器1(id3), I(id9)]；active=3（原右侧第一个）；onTab=`A·显示器1`；remote=true；sessions=[3]；`sameSessionObj=true`、`hidden=false`、`ready=true` | idx=0 无左邻 → 切原右侧第一个，留在串流视图 |
| ③ 只剩最后一个（活动）关它 | tabs=[A·显示器1(id3)]，active=3；真实会话 PID 24764 在跑 | tabs=[]；active=null；remote=false；view=host；onTab=`主页面`；sessions=[]；raf=false；reconnecting=0；`timerAtClose=16 / 1.5s 后=16`（计时器已停）；smcore 进程数 1→0；t07 新行仅 `stop(tab3) ... pid=24764` + `exited(tab3) code=0` | 回设备页、清计时器、无幽灵会话/残留进程 |
| ④ 关非活动标签（补口径5） | tabs=[A(id3,active), I(id9), I(id11)]；active=3 | tabs=[A(id3), I(id9)]（只少 id11）；active=3；remote=true；sessions=[3]；live ready=true | 其他标签顺序与当前激活项不变 |
| ⑤ 左邻正在重连中（补口径3） | tabs=[A(id3,重连模拟: reconnecting=[3], ready=false, tabWarn=重连中), I(id9,active)] | tabs=[A(id3)]；active=3；onTab=`A·显示器1`；remote=true；view=host；tabWarn=`{3:"重连中"}`；画面仍停在该路 | 不退回设备页，按既有弱提示显示重连中 |

截图（OS 窗口真实画面，含原生视频层）：
- ① `screens/tail3_s1_after_close_middle_to_left.png` —— 关中间后「A·显示器1」激活、A 机桌面画面直接可见，标签栏剩 `A·显示器1` + `I·显示器`，右上「2 个会话」。
- ② `screens/tail3_s2_after_close_leftmost_to_right_first.png` —— 关最左后切到原右侧第一个「A·显示器1」并出画面。
- ③ `screens/tail3_s3_after_close_last_to_device_page.png` —— 关最后一个后回设备页（主页面 0 个会话，无远程画面）。
- ⑤ `screens/tail3_s4_after_close_active_neighbor_reconnecting.png` —— 左邻重连中：标签显示「A·显示器1 · 重连中」，仍停串流视图。

t07 全场景新增行只有最后关会话的两行（证明切换过程没有重新 mount/重启会话）：

```
2027-01-01T08:43:27.575Z [render] stop(tab3) (unmount) stopReason=user pid=24764
2027-01-01T08:43:27.786Z [render] exited(tab3) code=0 signal=null
```

---

## 全量冒烟（开/切/关标签各若干次，无异常弹窗）

脚本 `smoke_tabs.js`（真点 UI：「开始串流」按钮 → 点标签来回切 → 点标签 × 关非活动 → 点活动标签 × 关最后），连跑 3 轮；读数 `logs/smoke_tabs.json`：

| 轮 | 开标签（真点开始串流） | 切到占位标签/切回真会话 | 关非活动标签 | 关最后活动标签 | 关后 smcore 进程 |
|---|---|---|---|---|---|
| 1 | tabs=[12] active=12 remote=true sessions=1 ready=true | toDummy: active=13 remote=true；backLive: active=12 hidden=false ready=true | tabs=[12] active=12 remote=true liveStillReady=true | tabs=0 active=null remote=false view=host sessions=0 reconnecting=0 raf=false | 0 |
| 2 | tabs=[14] active=14 remote=true sessions=1 ready=true | toDummy: active=15 remote=true；backLive: active=14 hidden=false ready=true | tabs=[14] active=14 remote=true liveStillReady=true | tabs=0 active=null remote=false view=host sessions=0 reconnecting=0 raf=false | 0 |
| 3 | tabs=[16] active=16 remote=true sessions=1 ready=true | toDummy: active=17 remote=true；backLive: active=16 hidden=false ready=true | tabs=[16] active=16 remote=true liveStillReady=true | tabs=0 active=null remote=false view=host sessions=0 reconnecting=0 raf=false | 0 |

页面异常采集：`errs=[]`、`alerts=0`、`modalDialogs=0`（0 个异常弹窗）。

---

## 边界确认

- 主机仓 `D:\dev_fork\Sunshine-Foundation`（dd72860）、`core`（仅既存脏子模块 `core/third_party/moonlight-common-c` 未提交未还原）、协议、installation：**未动**。
- 卡 2（分辨率/帧率逻辑）与卡 3（`UI_BASE_H=800`、`.tabs 40`、`.rtop 45`、1.5dppx 0.5px）：**未改**（diff 仅 `main/index.js` 2568–2620、`app/detached.html` 214–261、`app/chrome.html` 157–253、`app/index.html` 3951–3990）。
- 版本号未改，未打包；`docs/0.12-evidence/card2/logs`、`card3/logs`、`card4/logs` 不入库。

## 本目录文件

- `README.md`（本文）
- `screens/`：`tail2_detached_open01.png`、`tail2_detached_open05.png`、`tail2_detached_nostatus_titlebar.png`、`tail2_chrome_nofps_hidden.png`、`tail3_s1_after_close_middle_to_left.png`、`tail3_s2_after_close_leftmost_to_right_first.png`、`tail3_s3_after_close_last_to_device_page.png`、`tail3_s4_after_close_active_neighbor_reconnecting.png`
- `scripts/`：`cdp.js`、`do_stream.js`、`tail2_rounds.js`、`tail2_nostatus.js`、`tail3_close_active.js`、`smoke_tabs.js`、`win_shot.ps1`
- `logs/`（本地保留，不提交）：`packaged_before_vstat.txt`、`packaged_before_release.txt`、`dev_after_vstat.txt`、`dev_after_release.txt`、`tail2_rounds.json`、`tail2_nostatus.json`、`tail3_close_active.json`、`tail3_t07_diff.txt`、`smoke_tabs.json`
