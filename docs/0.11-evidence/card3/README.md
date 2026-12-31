# 0.11 卡 3/8 离开串流页不断连 + 隐藏期压最低码率

提交前缀：`0.11-B`
基线：`9fcc4e2`（main，0.11-A 卡 2 提交）
范围：只改客户端仓 `D:\dev\SunMoonLink`；未动主机仓 `D:\dev_fork\Sunshine-Foundation`；未动子模块 `core/third_party/moonlight-common-c` 的既有未提交改动；未升版本、未出包、未打 tag；未改帧率、未新增码率档位、未改标签命名/拖出真窗口/标签栏信息图标/状态栏，未新增界面控件。

## 改动文件
- `app/index.html`
  - 删除全局 `VIDEO.hostHide`，改为 `VIDEO.overlayHide`（仅保留「+」弹窗 / 本机详情页整窗遮挡语义），并挂 `window.smlSetOverlayHide(on)`。
  - 新增按会话隐藏状态与自有矩形：`SESS_HIDE_BPS=2000`、`sessVisibleBpsOf`、`sessSendRectNow`、`sessBitrateApi`（走新 IPC `renderer.sessionBitrate`）、`sessEnqueueBitrate`（同会话码率调用串行排队）、`sessSetHidden`、`syncSessionVisibility`。
  - 会话对象新增 `devId / clientName / hidden / hiddenWhy / hiddenBpsApplied / bitrateChain / lastVisibleBps / autoBitrate`。
  - 离开串流页（设置 / 设备 / 本机等）不再调用 `videoUnmount`；`render()` 只卸载标签已不存在的会话；`autoMountSoon()` 不再在切标签前卸掉其它标签会话。
  - 切回串流页：用会话自己的 `s.last` 矩形同步立即 `setRect` 回原位；码率恢复等待其它隐藏路 `hide` 调用落地后再发（矩形恢复不被阻塞），保证同一时刻只有可见路跑正码率；自动档不写死固定档。
- `app/host-view.js`：`updateHide()` 改调 `window.smlSetOverlayHide(on)`，不再写 `VIDEO.hostHide`。
- `main/index.js`
  - `SESS_HIDE_KBPS=2000`；新增 IPC `render:session-bitrate`：按内部 key / 会话自己的 host 与 clientName 走既有 `applyHostBitrate`（GET `/bitrate`）通道；隐藏压 2000、恢复回 `hideLastVisibleBps`（其次 `opts.bitrate` / 入参 bps）；不动 `sess.opts.bitrate`，自动档口径不变；失败记 `fallback=none reason=...` 与 `SESSHIDE ... api=fail reason=...`，不重挂、不停会话、不重连。
  - `doMount()` 删除停同宿主其它会话的循环，只停同 key 旧会话，使同宿主多标签会话可并存；`sess` 新增 `bpsAuto`、`hideLastVisibleBps`。
- `main/preload.js`：`renderer` 新增 `sessionBitrate`。
- `docs/0.11-evidence/card3/**`：本 README、logs、screens、scripts 取证文件。

## 验证环境
- 控制端：N 机 FROSTIX（Windows 11，本机 Electron 源码启动，`SML_DEV=1`，CDP 9333，窗口 hwnd `0xF11CC`，槽位矩形 `{x:0,y:134,w:1200,h:672}`）。
- 被控端 A：`dev_1798704562356_1` / `192.168.31.178` / clientName `A`；自动档首轮选档 10000 kbps；主冒烟会话 key `tab1`，PID `32436`；后续验收 6/7 重连会话 key `tab3`，PID `31320`/`29744`。
- 被控端 I（TC572）：`dev_1798704437590_1` / `10.126.126.21` / clientName `Frostix`；自动档首轮选档 10000 kbps；双标签会话 `tab2`，PID `24532`。
- 最终代码重启后整套重跑（main 日志 2026-12-31T17:49Z 起；以下读数均来自最终代码最终一轮）。主日志 `t07-render.log` 该段共 179 行，`render:unmount` 出现 **0** 次、`stopSession` 出现 **0** 次；仅两条 `stop(...)(unmount)` 均来自验收 5 的用户关标签（`stopReason=user`）。关键行抽取见 `logs/10_t07_key_lines.txt`（来自 t07，104 行）与 `logs/11_applog_key_lines.txt`（来自应用日志，81 行）。

---

## 验收 1：A 机出画面 → 点侧栏「设置」→ 点回串流页
读数（`logs/t1_settings_result.json`）：
- PID 前后：before `[32436]` / hidden `[32436]` / shown `[32436]`，全程不变；无 `render:unmount`、无 `stopSession`。
- 会话隐藏态：before `hidden=false`；hidden `hidden=true`、probe `rect={x:0,y:0,w:0,h:0}`；shown `hidden=false`、probe `rect={x:0,y:134,w:1200,h:672}`（原位）。
- 截图：`screens/01_settings_before.png`（meanL=22.81 sdL=40.12）、`screens/02_settings_hidden.png`（meanL=14.78 sdL=15.30）、`screens/03_settings_back_stream.png`（meanL=22.91 sdL=40.60）；`logs/12_screenshot_diff.txt`：before vs back `meanAbsRGB=0.62`、差异像素 >20 占 `0.50%`（仅时钟/图标变化），before vs hidden `meanAbsRGB=13.93`、差异像素 `14.82%`，无黑屏（back meanL≈before）。
- 隐藏/恢复主日志原文：
```
2026-12-31T17:50:11.602Z [render] QUALITY apply key=tab1 type=bps old=10000 new=2000 source=sesshide priority=- via=bitrate_api result=ok kbps=2000 clientname="A" http=200 root.bitrate=1 old_pid=32436 session_kept=1 elapsed_ms=6 note=会话内即时生效，未重连
2026-12-31T17:50:11.603Z [render] SESSHIDE key=tab1 action=hide bps=2000 prev=10000 hidden=1 clientname="A" api=ok
2026-12-31T17:50:15.433Z [render] QUALITY apply key=tab1 type=bps old=2000 new=10000 source=sesshide priority=- via=bitrate_api result=ok kbps=10000 clientname="A" http=200 root.bitrate=1 old_pid=32436 session_kept=1 elapsed_ms=6 note=会话内即时生效，未重连（自动档恢复为进隐藏前自动选档值）
2026-12-31T17:50:15.434Z [render] SESSHIDE key=tab1 action=show bps=10000 prev=2000 hidden=0 api=ok
```

## 验收 2：「设置」入口隐藏/恢复日志原文与截图
- 日志即上段（`SESSHIDE action=hide bps=2000 prev=10000 ... api=ok`、`QUALITY ... kbps=2000 ... session_kept=1`；切回 `SESSHIDE action=show bps=10000 prev=2000 ... api=ok`、`QUALITY ... kbps=10000 ... session_kept=1`）。
- 截图：隐藏态 `screens/02_settings_hidden.png`、切回态 `screens/03_settings_back_stream.png`（与 `01_settings_before.png` 比对同验收 1）。
- 证据：`logs/t1_settings_result.json`（含 `logHidden/logShown/appLines`）。

## 验收 3：「本机」「设备」两个入口各重复一次
### 设备入口
- PID before `[32436]` / hidden `[32436]` / shown `[32436]`；hidden `hidden=true`、probe `rect={0,0,0,0}`；shown `hidden=false`、probe `rect={0,134,1200,672}`。
- 截图：`screens/01_device_before.png`（meanL=22.91 sdL=40.63）、`screens/02_device_hidden.png`（15.72/16.43）、`screens/03_device_back_stream.png`（22.65/39.59）；before vs back `meanAbsRGB=0.62`、差异像素 0.42%。
- 日志原文：
```
2026-12-31T17:50:21.780Z [render] QUALITY apply key=tab1 type=bps old=10000 new=2000 source=sesshide priority=- via=bitrate_api result=ok kbps=2000 clientname="A" http=200 root.bitrate=1 old_pid=32436 session_kept=1 elapsed_ms=6 note=会话内即时生效，未重连
2026-12-31T17:50:21.781Z [render] SESSHIDE key=tab1 action=hide bps=2000 prev=10000 hidden=1 clientname="A" api=ok
2026-12-31T17:50:25.607Z [render] QUALITY apply key=tab1 type=bps old=2000 new=10000 source=sesshide priority=- via=bitrate_api result=ok kbps=10000 clientname="A" http=200 root.bitrate=1 old_pid=32436 session_kept=1 elapsed_ms=7 note=会话内即时生效，未重连（自动档恢复为进隐藏前自动选档值）
2026-12-31T17:50:25.608Z [render] SESSHIDE key=tab1 action=show bps=10000 prev=2000 hidden=0 api=ok
```
- 证据：`logs/t1_device_result.json`。

### 本机入口（串流页点主页面 → 设备页 → 本机卡）
- PID before `[32436]` / hidden `[32436]` / shown `[32436]`；hidden `hidden=true`、probe `rect={0,0,0,0}`；shown `hidden=false`、probe `rect={0,134,1200,672}`。
- 截图：`screens/01_self_before.png`（meanL=22.66 sdL=39.69）、`screens/02_self_hidden.png`（15.41/15.87）、`screens/03_self_back_stream.png`（22.78/40.02）；before vs back `meanAbsRGB=0.57`、差异像素 0.19%。
- 日志原文：
```
2026-12-31T17:50:31.747Z [render] QUALITY apply key=tab1 type=bps old=10000 new=2000 source=sesshide priority=- via=bitrate_api result=ok kbps=2000 clientname="A" http=200 root.bitrate=1 old_pid=32436 session_kept=1 elapsed_ms=5 note=会话内即时生效，未重连
2026-12-31T17:50:31.748Z [render] SESSHIDE key=tab1 action=hide bps=2000 prev=10000 hidden=1 clientname="A" api=ok
2026-12-31T17:50:37.010Z [render] QUALITY apply key=tab1 type=bps old=2000 new=10000 source=sesshide priority=- via=bitrate_api result=ok kbps=10000 clientname="A" http=200 root.bitrate=1 old_pid=32436 session_kept=1 elapsed_ms=7 note=会话内即时生效，未重连（自动档恢复为进隐藏前自动选档值）
2026-12-31T17:50:37.012Z [render] SESSHIDE key=tab1 action=show bps=10000 prev=2000 hidden=0 api=ok
```
- 证据：`logs/t1_self_result.json`。

## 验收 4：两个标签来回切 10 次
- 会话：tab1=A(PID `32436`)，tab2=TC572/I(PID `24532`)；两路均为自动档首轮 10000。
- PID 读数：`logs/06_switch10_result.json` → `pidsBefore=[24532,32436]`，每次 cycle `pids=[24532,32436]`，`pidsAfter=[24532,32436]`；全程不变。
- 每次切换状态：可见目标标签 `hidden=false`、`budget=10000`、`ready=true`；另一路 `hidden=true`、`ready=true`；probe 可见路 `{0,134,1200,672}`、隐藏路 `{0,0,0,0}`。
- 日志：10 次 cycle 每次 4 行（1 条被隐藏路 hide QUALITY/SESSHIDE + 1 条可见路 show QUALITY/SESSHIDE），全部 `api=ok` / `result=ok` / `session_kept=1`，且 **hide 行严格早于 show 行**（两遍顺序 + show 等 hide 落地；校验脚本结果 `ALL_OK true`）。摘录：
  - 第 1 次（→tab1）：`17:50:44.887Z SESSHIDE key=tab2 action=hide bps=2000 prev=10000 ... api=ok`；`17:50:44.894Z SESSHIDE key=tab1 action=show bps=10000 prev=2000 hidden=0 api=ok`（QUALITY 行 `kbps=2000`/`kbps=10000` 各一，`session_kept=1`）。
  - 第 2 次（→tab2）：`17:50:48.218Z SESSHIDE key=tab1 action=hide bps=2000 prev=10000 ... api=ok`；`17:50:48.298Z SESSHIDE key=tab2 action=show bps=10000 prev=2000 hidden=0 api=ok`。
  - 第 3~9 次：交替同型（hide `kbps=2000`、show `kbps=10000`，全 `api=ok`）。
  - 第 10 次（→tab2）：`17:51:14.185Z SESSHIDE key=tab1 action=hide bps=2000 prev=10000 ... api=ok`；`17:51:14.265Z SESSHIDE key=tab2 action=show bps=10000 prev=2000 hidden=0 api=ok`。
  - 全部 10 次原始 40 行与各 cycle 读数在 `logs/06_switch10_result.json`，完整抽取在 `logs/10_t07_key_lines.txt`。
- 截图与亮度：`screens/06_switch_01_tab1.png`（meanL=23.02 sdL=40.85）、`screens/06_switch_02_tab2.png`（31.67/43.46）、`screens/06_switch_10_tab2.png`（31.67/43.46）；其余 cycle 临时截图读数由脚本记录在 JSON（tab1 meanL≈22.8~22.9、tab2 31.67），无黑屏。

## 验收 5：关标签仍真卸载
读数（`logs/07_close_tab_result.json`）：
- before：PIDs `[24532,32436]`，tabs `[1,2]`，sessions `tab1(hidden=true), tab2(visible)`，probe `{0,134,1200,672}`。
- 关 tab2 后：PIDs `[32436]`，tabs `[1]`，sessions 仅 `tab1(hidden=true)`，probe `{0,0,0,0}`（关活动标签回主页面，剩余 tab1 保持隐藏）。
- 再关 tab1 后：PIDs `[]`，tabs `[]`，sessions `[]`，probe `{0,0,0,0}`，无残留。
- 日志原文（含码率实证 AUTOPICK history recvEsKbps）：
```
2026-12-31T17:51:25.731Z [render] AUTOPICK history-saved key=10.126.126.21|1920x1080@100 asked=10000 recvEsKbps=401 reqCapKbps=6988 damage=0.001 lost=0 n=3
2026-12-31T17:51:25.731Z [render] stop(tab2) (unmount) stopReason=user pid=24532
2026-12-31T17:51:25.973Z [render] exited(tab2) code=0 signal=null
2026-12-31T17:51:27.509Z [render] AUTOPICK history-saved key=192.168.31.178|2560x1440@180 asked=10000 recvEsKbps=2169 reqCapKbps=6988 damage=0.000 lost=0 n=3
2026-12-31T17:51:27.510Z [render] stop(tab1) (unmount) stopReason=user pid=32436
2026-12-31T17:51:27.680Z [render] exited(tab1) code=0 signal=null
```
说明：A 会话 majority 时间处于隐藏 2000 kbps，`AUTOPICK history-saved ... asked=10000 recvEsKbps=2169` 实测接收码率明显低于 10000、贴近隐藏档；与 `QUALITY ... kbps=2000/10000 ... session_kept=1` 互为实证。

## 验收 6：隐藏期间 A 机断网再恢复（非硬门禁）
### 6a. 防火墙临时阻断尝试（事实：本机防火墙未开启，规则未生效）
- 尝试：新建临时规则 `SML_card3_tmp_block_A_out` / `SML_card3_tmp_block_A_in`（RemoteAddress `192.168.31.178`，Action Block，Profile Any），采样 20s，随后删除；规则创建/删除返回见 `logs/08_t6_disconnect_result.json` 的 `fw` 字段。
- 实测限制：`Get-NetFirewallProfile` 显示 Domain / Private / Public 三个 profile 均 `Enabled=False`（`logs/13_firewall_profiles.txt`，同时确认临时规则已删除、无残留）。因此阻断期间会话未被真正断网：tab3 PID `31320` 全程 `ready=true`、`prompt=null`、无 hide 追加日志；切回正常 `SESSHIDE key=tab3 action=show bps=10000 prev=2000 hidden=0 api=ok`（`logs/08_t6_disconnect_result.json`，截图 `screens/07_t6_hidden_before_block.png`、`screens/08_t6_back_stream.png`）。未开启系统防火墙以免改本机系统状态，此项按卡片仅如实记录。
### 6b. 补充模拟：隐藏期间本地 smcore 被杀（模拟链路断）
- `logs/08b_t6_sim_connection_drop_result.json`：隐藏态 PID `31320` 被终止 → `exited(tab3) code=4294967295` → `auto-reconnect(tab3) 启动 reason=peer-lost` → `reconnect(tab3) manual=false release(192.168.31.178)=true settle=SUNSHINE_SERVER_FREE` → `mount(tab3) pid=29744` → `auto-reconnect(tab3) 成功 attempt=1`。期间 `prompt` 仅在第 2 秒出现一次 `{"text":"已恢复","kind":"info"}`、第 3 秒消失，无重连风暴、无崩溃；12 个采样点 `hidden=true`、PID `[29744]`、第 2 秒起 `ready=true`。切回串流页后 `hidden=false`、出画面（`screens/08b_t6_sim_back_stream.png`，meanL=22.80 sdL=40.04）。
- 现象继续记录：自动重连在隐藏态重新挂载时使用 `--bitrate 10000`（见 `args(tab3)=... --bitrate 10000 ...`），隐藏期间未重新压回 2000；切回时仍正常 `show bps=10000 prev=2000 ... api=ok` 并出画面。该现象列入下方遗留/待裁决，本卡不作硬门禁。

## 验收 7：2000 kbps 是否压断流 / 码率实证 / 失败路径
- 未压断流：全部隐藏态会话保持 `ready=true`、`smcore` PID 不变；隐藏期间探针 `rect={0,0,0,0}`，`SESSHIDE hide bps=2000` 与 `QUALITY ... via=bitrate_api result=ok kbps=2000 ... session_kept=1` 成对；未新增档位（`SESS_HIDE_KBPS=2000` 复用既有最低档 2000），未用重连凑。`logs/09_t7_2000_hidden_alive.json`：隐藏期间 PID `29744` 存活、UDP 端口 `64010/64011/64012` 与可见态一致保持绑定，切回 probe 回 `{0,134,1200,672}`。
- 码率实证：`QUALITY ... kbps=2000/10000 ... session_kept=1` 行见上述各条；AUTOPICK history `recvEsKbps` 行：
  - 隐藏期间断链模拟：`AUTOPICK history-saved key=192.168.31.178|2560x1440@180 asked=10000 recvEsKbps=1573 ...`（`logs/08b_t6_sim_connection_drop_result.json`）
  - 关闭 A 标签：`AUTOPICK history-saved key=192.168.31.178|2560x1440@180 asked=10000 recvEsKbps=2169 ...`（`logs/07_close_tab_result.json`）
- 失败路径：对不存在会话 key 调 `renderer.sessionBitrate`（不改真实会话）：返回 `{"ok":false,"reason":"no_active_session",...}`；日志 `SESSHIDE key=failtest action=hide ... api=fail reason=no_active_session` / `action=show ... api=fail reason=no_active_session`，同时 `QUALITY ... result=no_active_session kbps=2000 fallback=none note=无活动会话，保持原状`；真实会话 tab3 PID `29744` 不受影响（`logs/14_bitrate_fail_path.json`）。代码中 `applyHostBitrate` 失败路径同样记 `fallback=none reason=...` + `SESSHIDE ... api=fail reason=...`，不重挂/不停会话/不重连；真实主机不可达因 6a 的防火墙限制未单独制造。

## 帧率项状态
未做，理由：帧率仅开局可设（`--fps` 只能开局设，本版不做；本卡禁止为降帧率重挂会话）。

## 遗留项及归属
1. 隐藏期间自动重连的新会话按原 `--bitrate 10000` 挂载，隐藏期未重新压回 2000（见 6b，`logs/08b_t6_sim_connection_drop_result.json`）。归 0.11 后续/卡 4 视需要处理；本卡验收 6 明确不作硬门禁。
2. 真实「A 机断网」未在本次做成：FROSTIX 三个 Windows 防火墙 profile 全禁用，未启用防火墙以免改系统状态；本次以规则创建/删除 + 采样 + 本地 smcore kill 模拟留证（`logs/08_t6_disconnect_result.json`、`logs/08b_t6_sim_connection_drop_result.json`、`logs/13_firewall_profiles.txt`）。归后续真断网验收安排。
3. 本卡真机两路均为自动档（`autoBitrate=true`，10000 kbps）；固定档会话的隐藏/恢复未单独真机覆盖（代码同一路径，非本卡验收项）。
