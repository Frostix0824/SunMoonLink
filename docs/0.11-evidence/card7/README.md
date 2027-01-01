# SunMoonLink 老包 0.11 卡 7/11：同主机多会话互不牵连（/cancel 隔离）

- 提交前缀：`0.11-F`（基线 e6a76a8 = 0.11-E 卡 6）
- 只改客户端仓（D:\dev\SunMoonLink）：`main/index.js`、`core/src/smcore_main.cpp`、`app/index.html` + 本目录证据/脚本
- 主机仓 D:\dev_fork\Sunshine-Foundation 只读未动；未动版本号、未出包、未打 tag
- **状态：客户端改动已完成并真机验过「计数归零才发 /cancel」的各条路径；但卡面验收 1~7 里依赖「同主机稳定双路/三路并存」的项被主机侧硬门槛卡住，按卡面「停步交回」条款把事实交回裁决（详见 §二、§四）**

---

## 一、主机侧 `/cancel` 语义（只读结论 + 证据）

**结论：`/cancel` 是「整机取消应用」（per-app / 全局），不认 uniqueid，也不按单会话生效。**
只要它被发到某台主机，主机上来自本客户端的所有串流会话都会被一并终止。所以同主机多路并存时，任何一路收尾去发 /cancel 都会把其它路一起踢掉。

另：`/cancel` 与 `--release`/`/release` 是两条不同入口——`smcore --release` 走的是 `/release` 路由；但 `<nvhttp>` 的 `cancel()` 在 fork 里被改成无条件 `request_global_cancel`（见下）。

### 证据（fork 源码，分支 sml-base，HEAD 23cc05cd）

| 位置 | 事实 |
|---|---|
| `src/nvhttp.cpp:1034-1065` `cancel()` | 只从 TLS 客户端证书取 client uuid、**完全不解析 uniqueid**；1062 行无条件调用 `stream::session::request_global_cancel("Global app cancel"sv)` |
| `src/nvhttp.cpp:1454` | 路由 `^/cancel$`（GET） |
| `src/stream.cpp:4712-4760` `request_global_cancel()` | 打日志 `"Global app cancel … accepted; stopping all streaming sessions asynchronously"`，然后 `rtsp_stream::terminate_sessions_async_if(stop_reason_e::client_cancel, ...)` + `proc::proc.terminate()` + `display_device::session_t::get().restore_state()`；收尾日志 `"Global app cancel cleanup finished"` |
| `src/stream.cpp:4956-4959` | 主机侧「最后一路视频会话结束」才有 `request_global_cancel("Automatic cancel after the last video session ended"sv, true)`（按主机自己的 video_session_count 判，客户端控制不了） |

### 主机日志实证（A 机 `C:\Program Files\SunMoonLink\config\sunshine.log`）

- `09:42:17.991 Automatic cancel after the last video session ended … accepted`（关掉一路后主机自己清场）
- `09:44:17.480 Automatic cancel after the last video session ended … accepted` + `Global app cancel cleanup finished`

### 为什么「确认是 per-app」但没有按 §必做 5 停步

卡面必做 5 的停步条件是「确认是 per-uniqueid 却仍然踢两路」；实际是 per-app/全局。客户端能做的规避就是卡面必做 1~4：**同主机活动会话计数归零才允许发 /cancel**，计数 >0 时只做本会话 teardown。这套已实装并真机验证（§三、§四）。

---

## 二、主机侧新发现：顺序发起第二路 `/launch` 必被 400 拒，双会话只能在竞态窗口里短暂存在

这部分是本周真机实验的额外结论，直接决定验收 1~7 里哪些能原样做、哪些不能。

1. **硬门槛**：`src/nvhttp.cpp:658-662` launch 入口：
   `auto current_appid = proc::proc.running(); if (current_appid > 0) → status 400 "An app is already running on this host"`（XML 属性形式，smcore 的 XmlTag 读不到，只打「/launch 没有给出 RTSP 会话 / 主机上还有应用没结束」）。
   用 Node + 客户端证书直连 A 机 47984 发 `/launch` 实测拿到：HTTP 200 + `<root status_code="400" status_message="An app is already running on this host">`。
   桌面应用（appid 1191261554）走 `proc.execute` → placebo=true，`_app_id` 一直挂到 terminate，所以**第一路已建立后再发起的第二路必 400**。
2. **只有并发窗口**：仅当两条 `/launch` 在第一路 `proc.execute` 完成前都进入（VDD 准备窗口实测约 300~750ms）才会出现两条会话。今天 A 机日志里 host 出现 `active sessions: 2` 的实例（09:44:05.027/.171 两条 Launch request 间隔 144ms，以及卡 6 记录的 03:10:32）都是这种竞态现场。
3. **竞态现场也不稳**：09:44 的双会话约 12 秒后两路同时 `peer-lost`（client 收到 `termCode≠0` 触发 auto-reconnect，host 日志对应时刻无 Stopping/terminate 行）；卡 6 记录里也出现过存活 2 分 49 秒和 12 秒两种。行为不稳定，不能作为可重复的验收基线。
4. **对验收的影响**：验收 1/2/3/5/6/7 都要求同机两路（或三路）同时稳定活着再去操作其中一路，在当前主机二进制下不能稳定凑出这个现场——这是主机侧限制，客户端怎么改都变不出来。
5. **A 机硬件偏差**：卡面验收 5 写「A 机两块物理屏 + 一块虚拟屏」，实际 A 只有 1 块物理屏（H27T22C `{5a4ae058-…}` DISPLAY1），所谓第二块在卡 6 里就是 ZakoVDD 虚拟屏。

---

## 三、客户端改动清单

### 1. `main/index.js`（核心：按主机计数的 /cancel 隔离）

- 新增一组函数（约 2399-2570 行）：
  - `sessionHostOf(s)`：取会话自己记录的 host（`sess.opts.host`），不按 key 前缀猜主机。
  - `mountingHostByKey`：doMount 进行中、还没 `sessions.set` 的挂载也计入（挂载中=活动）。
  - `hostSessionCount(host, excludeKey)`：遍历 `sessions`（含隐藏的、重连中的、拖出窗口的）、`reconnectJobs`、`mountingHostByKey`，按会话记录的 host 聚合，排除 `excludeKey` 自己。
  - `releaseHostNow(host, why, excludeKey)`：真跑 `smcore --host X --release` 发 /cancel；同一主机 `hostReleaseChains` 串行；执行前再判一次计数（排队期间可能又挂上了新会话）。`releaseHost` 改为 stdio 捕获日志并记录 `/cancel 第 N 次 -> status=…`、`释放前状态` 等。
  - `maybeReleaseHost(host, key, why)`：某路离开 `sessions` 后调用；计数归零→合并 120ms 定时发一次（`hostReleaseTimers`）；>0→只记一行 `[CANCEL] skip … 同主机还有 N 路：只做本会话 teardown，不发整机取消`。
  - `releaseHostIfIdle(host, key, why)`：显式等待版（重连/撞忙重试前用）：归零才立刻发一次 /cancel 并等完；还有别的路→直接返回 skipped。
  - `flushHostReleases(why)`：退出收尾时把挂着定时器还没发的 /cancel 立刻发完并等待（`stopAllSessions` 里 `Promise.all(stopSession).then(flushHostReleases)`）。
- 调用点接线：
  - `stopSession` 摘表后 `maybeReleaseHost(…, 'stop:'+reason)`
  - 退出 / 用户停流 / 意外退出等离开 `sessions` 的地方（`exit:user-stop`、`exit:*`、`quit`）都走 `maybeReleaseHost` 或 `flushHostReleases`
  - 重连 `reconnectSession`（约 2979）与撞忙重试 `doMountBody` 里的 release：改走 `releaseHostIfIdle`，日志打 `reconnect(key) manual=… release(host)=… cancel=sent|skipped(other=N) settle=…`；`SUNSHINE_SERVER_BUSY(other-sessions=N,no-cancel)` 时不再补发 /cancel，也不白等第二轮
  - 拉起 smcore 的 args 恒定追加 `--no-cancel-on-exit`
- **本轮新增修复：关标签后自动重连「复活」出幽灵会话**
  - 新增 `reconnectClosedKeys`：`render:unmount`（关标签）时 `cancelAutoReconnect(key)` 之后 `reconnectClosedKeys.add(key)`；`render:reconnect-cancel`（用户点取消）同样封住；`startAutoReconnect` 碰到该集合直接打一行 `auto-reconnect(key) 跳过 reason=…：该路已关闭（reconnectClosedKeys）` 并返回；只有显式 `render:mount`（重新开标签）或手动 `render:reconnect` 才把它放出来。
  - 起因（runA 实证）：关掉一个正在重连的死标签后，在飞尝试挂起的进程退出 code 3 / 残留状态里的 termCode 又把自动重连任务重新拉起来，等另一路关掉、主机回落 FREE，这一路居然在界面里没有标签的情况下成功挂上并占住主机（runB 修复后同样操作 13 秒后只有 tab1 的 smcore PID 11156，主机状态仍由 tab1 正常占着 BUSY，没再冒出第二个进程）。

### 2. `core/src/smcore_main.cpp`

- 新增 `--no-cancel-on-exit` 参数（解析 + help 两处）：`g_noCancelOnExit` 置真后，`StartStream` 收尾三分支：`g_sessLost` 跳过 → `g_noCancelOnExit` 打印「本会话收尾：不发 /cancel」并只做本会话 teardown（`LiStopConnection` + quit）→ 否则保持老行为（自己发 /cancel）。手工/脚本直跑不带此参数时行为不变。
- `IpcReader` 的 quit 注释同步说明该语义。
- 二进制已重编译（`core/build/Release/smcore.exe`，不入库）；改注释后未再重编译，与当前源码仅差注释，无功能差异。

### 3. `app/index.html`（`closeTabById`，约 3862 行）

- 新增 `else` 分支：当 `!VIDEO.sessions.has(id)`（死标签/重连中标签）但 `window.sunmoon.renderer.unmount` 存在时，先 `VIDEO.reconnecting.delete(id)`，再 `await window.sunmoon.renderer.unmount({ why:'closeTab', view:S.view, remote:!!S.remote, key:sessKeyOf(id) })`，让主进程取消重连并停本路，避免留下占计数的僵尸会话。与 main 的 `reconnectClosedKeys` 配套。

### 4. 证据脚本（`docs/0.11-evidence/card7/scripts/`）

`ev.js`（CDP 小工具）、`ui.js`（真点渲染层按钮/读状态）、`race2.js`（gap 竞态双挂载取证）、`shot.ps1`、`audiometer.ps1`、`series_gap.ps1`、`click_view.js`、`t_switch.js`、`bring_app.ps1`。

---

## 四、验收 1~7 逐项结论

| # | 卡面要求 | 结果 | 说明 / 读数 |
|---|---|---|---|
| 1 | A 机两屏同时连，关显示器1标签：显示器2 PID 不变、画面不停、码率不跳 | **未达成（被主机限制阻塞）** | 主机顺序第二路 /launch 400（§二.1），只能靠 ~150-750ms 竞态窗口凑双路，且双路寿命约 10~12 秒就会双 peer-lost（§二.3）。今天多次尝试（`exprun_r1_poll.jsonl` / `exprun_r1_render.txt`、runA/runB）均未能在双路存活期内稳定完成关一路观察另一路；未取得「显示器2 PID/码率前后」读数与截图。 |
| 2 | 两屏同时连，kill 显示器1 的 smcore：显示器2 不动，被 kill 那路按重连回来，不出现两路一起掉 | **未达成（同上）** | 同上，双路现场不稳定。 |
| 3 | 单路重连 3 次：另一路 PID 与画面不动，3 次重连不出现 /cancel | **部分达成** | 「同主机还有别的路时，重连不发 /cancel」已验：runA/runB/smoke 日志里 `[CANCEL] skip … why=reconnect count=1`、`reconnect(tab3) manual=false release(…)=false cancel=skipped(other=1) settle=SUNSHINE_SERVER_BUSY(other-sessions=1,no-cancel)` 反复出现（smoke 单文件 198 条 skip，覆盖 exit:3 / busy-retry / reconnect 三种 why）。但「另一路 PID/画面全程不动」的对照观测缺稳定双路现场。 |
| 4 | 关掉该主机最后一路：这时才出现 /cancel 一次 | **已达成** | runB（单路）：`2027-01-01T01:50:06.327Z [CANCEL] armed host=192.168.31.178 key=tab1 why=stop:unmount count=0 delay=120ms` → `01:50:06.525Z … /cancel 第 1 次 -> status=200 cancel=1` → `01:50:06.538Z [CANCEL] sent host=192.168.31.178 why=stop:unmount count=0 result=ok`；关完主机 `/serverinfo` 从 BUSY 变 `SUNSHINE_SERVER_FREE`。runA 同款：01:47:22.534 armed → 22.737 `/cancel 第 1 次 -> status=200 cancel=1` → 22.751 sent。 |
| 5 | 三路并行，随机关一路 10 次，其余两路 PID 全部不变 | **未达成（主机限制 + 硬件偏差）** | A 只有 1 块物理屏（§二.5），且留一路都难稳定凑出，三路更不可能。 |
| 6 | 回验卡 6 被卡的四项 | **未转通过** | 见 §五。 |
| 7 | BUSY 兜底：两路都关后再开一路，不因不发 /cancel 而 /launch 拿 busy 起不来 | **部分达成（单路版已验）** | runB：关掉最后一路 → 发一次 /cancel → 主机 FREE；再开标签能正常挂上并出画面（runB 里 tab1 重启成功，状态 ready=true fps=60；主机 BUSY 恢复为 tab1 在串流）。「两路都关后再开一路」的完整两路版因双路现场不稳未能原样跑。 |

### 卡 6 被卡四项的归因回顾

- 验收 3（关发声那屏另一路持续出声）：需要同机两路并存 ≥30 秒 —— 今天双路最多活约 12 秒。
- 验收 5（同机两路 kill 一路另一路不出哑音）：需要双路并存。
- 验收 8（muted=true 同机两路切标签保持静音）：需要双路并存。
- 验收 11（20 次切标签无一次互踢）：卡 6 记录里同机双会话最短只活 12 秒，今天更凑不齐 20 次。

客户端侧的「自己发 /cancel 踢同伴」已经被堵住（skip 日志 198 条、零 sent）；但主机侧不接受顺序第二路 /launch、竞态双路又不稳定，这四项**没有被真实转为通过**，仍挂在「需主机侧放宽多会话门槛」或「另行裁决验收口径」上。

---

## 五、证据文件清单（本目录）

| 文件 | 内容 |
|---|---|
| `logs/runB_render.txt` | 本轮最后一次干净单轮（含 `reconnectClosedKeys` 修复后）主进程 render 日志：单路建立 → 第二路撞主机 busy 全路径 skip /cancel → 关死标签后无幽灵 → 关最后一路 count=0 发 /cancel 一次 |
| `logs/runB_unmount.txt` | 同轮 unmount 记录 |
| `logs/runA_render.txt` | 修复前一轮：单路关→/cancel、双标签撞忙 skip 日志、以及关死标签后自动重连「复活」出幽灵会话（fix 的起因现场） |
| `logs/runA_unmount.txt` | 同轮 unmount 记录 |
| `logs/smoke_earlier_render.txt` | 更早一次撞忙冒烟：198 条 `[CANCEL] skip`（why=exit:3 / busy-retry / reconnect） |
| `logs/exprun_r1_render.txt` + `exprun_r1_poll.jsonl` | 竞态双挂载实验 r1：两路在 ~10 秒后双 peer-lost 的 client 侧记录 |
| `screens/s1_01_single_ready.png` | 单路连上 A 出画面时的系统级截图（2560x1440） |

### 关键日志原文（runB）

```
2027-01-01T01:49:48.613Z [render] [CANCEL] skip host=192.168.31.178 key=tab2 why=exit:3 count=1 -> 同主机还有 1 路：只做本会话 teardown，不发整机取消
2027-01-01T01:49:48.615Z [render] auto-reconnect(tab2) 跳过 reason=peer-lost：该路已关闭（reconnectClosedKeys）
2027-01-01T01:49:49.006Z [render] [CANCEL] skip host=192.168.31.178 key=tab2 why=busy-retry count=1 -> 同主机还有 1 路：只做本会话 teardown，不发整机取消
2027-01-01T01:50:06.327Z [render] [CANCEL] armed host=192.168.31.178 key=tab1 why=stop:unmount count=0 delay=120ms
2027-01-01T01:50:06.524Z [render] release(192.168.31.178) why=stop:unmount | 释放前状态: SUNSHINE_SERVER_BUSY
2027-01-01T01:50:06.525Z [render] release(192.168.31.178) why=stop:unmount |   /cancel 第 1 次 -> status=200 cancel=1
2027-01-01T01:50:06.538Z [render] [CANCEL] sent host=192.168.31.178 why=stop:unmount count=0 result=ok
```

### 关键日志原文（smoke：同主机有别的路时全路径 skip）

```
2027-01-01T01:33:18.295Z [render] [CANCEL] skip host=192.168.31.178 key=tab2 why=exit:3 count=1 -> 同主机还有 1 路：只做本会话 teardown，不发整机取消
2027-01-01T01:33:18.688Z [render] [CANCEL] skip host=192.168.31.178 key=tab2 why=busy-retry count=1 -> 同主机还有 1 路：只做本会话 teardown，不发整机取消
2027-01-01T01:33:19.299Z [render] [CANCEL] skip host=192.168.31.178 key=tab2 why=reconnect count=1 -> 同主机还有 1 路：只做本会话 teardown，不发整机取消
2027-01-01T01:33:24.445Z [render] reconnect(tab2) manual=false release(192.168.31.178)=false cancel=skipped(other=1) settle=SUNSHINE_SERVER_BUSY(other-sessions=1,no-cancel) slot={"x":0,"y":134,"w":1200,"h":672}
```

---

## 六、遗留项与归属

1. **主机侧不放宽 `/cancel`（per-app）也不放宽 `/launch` 的 already-running 门槛** —— 归属主机仓（0.8 主机侧收口之后还没排期），本卡按卡面不许动主机，交回裁决。
2. **验收 1/2/3/5/6/7 里依赖稳定双/三路并存的项**（含卡 6 被卡的 3/5/8/11）—— 卡在主机限制上，需裁决：等主机放宽后再验，或改验收口径（例如以「客户端确实没发 /cancel、另一路进程未收到任何 /cancel 或断链」作为代理判据）。
3. **竞态双会话约 10~12 秒后两路同时 peer-lost（host 无 Stopping 日志）** —— 主机侧行为待查（分支 sml-base，nkhttp/stream/rtsp 多会话路径），本卡未修改主机、未定因。
4. **auto-reconnect 被外力连续拉起的问题** —— 本卡用 `reconnectClosedKeys` 堵住了「关标签/用户取消」这两个入口；若之后发现其它入口的无限重启，属于重连调度整体课题，不在本卡范围。
5. **客户端强杀后主机有时卡 BUSY 需 `smcore --host X --release` 清场** —— 既有人工兜底流程，沿用。
