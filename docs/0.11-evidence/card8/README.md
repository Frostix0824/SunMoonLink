SunMoonLink 0.11-G（卡 8/11）隐藏压档下限实测 + /bitrate 404 真因修复
==========================================================================
仓：D:\dev\SunMoonLink（客户端仓，main 分支；基线 HEAD=356f321，0.11-F 卡 7 收口）
提交前缀：0.11-G
主机仓 D:\dev_fork\Sunshine-Foundation、子模块 moonlight-common-c 均未改动。

一、改动文件（只客户端仓）
1. core/src/smcore_main.cpp
   - 新增 static std::string g_launchClientName;（main() 解析完 deviceName / PlanBitrate 后赋值）。
   - StartStream 的 launchPath 显式追加 "&clientname=" + UrlEncode(g_launchClientName)。
   - printf 独立行 "LAUNCHCLIENT clientname=<urlencoded>" 回报主进程。
2. main/index.js
   - 新增 HIDE_TIERS=[1000,500,200,100]（kbps），最终 HIDE_KBPS=100；UI 可选档 BW_TIERS=[2000,5000,10000,20000,40000,80000] 未动。
   - sess 初始化加 launchClientName:''、hidden:false；解析 core stdout 的 LAUNCHCLIENT 并落 sess.launchClientName。
   - render:session-bitrate 的 hide/rehide 置 sess.hidden=true，show 置 false；hide/rehide/show 与 runQualityItem 的 bps 分支调 /bitrate 只用 sess.launchClientName；为空写 reason=no_client_name，不回退猜设备名。
   - recordBwHistory 开头：sess.hidden 时写 AUTOPICK history-skip reason=hidden 并 return，不落盘。
3. app/index.html
   - 仅改 4040–4044 行注释（隐藏压档改为“主进程 HIDE_KBPS，四档实测后为 100 kbps；不再写死 UI 最低档 2000”），并删掉未被引用的 const SESS_HIDE_BPS = 2000;。行为无变化。

二、/bitrate 404 真因与修复证据
真因：主机 nvhttp::dynamic_params::change_bitrate 用 clientname 精确匹配 session->client_name；匹配不上返回 HTTP 200 + XML root.status_code=404，消息 "No active streaming session found for client: <名字>"。主机 /launch?clientname= 非空且不是 unknown 就作为会话名（client_family.cpp:489）。旧客户端用设备卡片名 "A" 调 /bitrate，而会话名来自配对证登记名 "Frostix"，所以一直 404。
修复：core 在 /launch 显式带 clientname=SunMoonLink-FROSTIX（设备实际名，UrlEncode 后），并回报主进程；/bitrate 只用该值。

改前（logs/before_404_app.txt）：
[2027-01-01T01:49:42.004Z] [INFO] QUALITY apply key=tab1 type=bps old=10000 new=2000 source=sesshide priority=- via=bitrate_api result=fail kbps=2000 clientname="A" http=200 xml=404 root.bitrate=0 old_pid=11156 session_kept=1 fallback=none reason=rejected:<?xml version="1.0" encoding="utf-8"?> <root status_code="404" status_message="No active streaming session found for cli note=会话内改码率失败，保持原码率，未重连
改前 A 主机日志（logs/hostA_404_to_200.txt）：
[2027-01-01 09:44:19.293]: Warning: No active session found for client: "A"（另 09:47:28.608、09:49:29.317）

改后（logs/after_200_t07.txt）：
2027-01-01T02:06:38.074Z [render] LAUNCHCLIENT key=tab1 clientname="SunMoonLink-FROSTIX"
2027-01-01T02:07:33.787Z [render] QUALITY apply key=tab1 type=bps old=10000 new=1000 source=sesshide priority=- via=bitrate_api result=ok kbps=1000 clientname="SunMoonLink-FROSTIX" http=200 root.bitrate=1 old_pid=29148 session_kept=1 elapsed_ms=6 note=会话内即时生效，未重连
改后 A 主机（logs/hostA_404_to_200.txt）：
[2027-01-01 10:07:21.108]: Info: Updated session total bitrate for client "SunMoonLink-FROSTIX": 1000 Kbps (including FEC)
每次 hide/rehide/show 的 QUALITY 行均为 http=200 root.bitrate=1，clientname 均为 "SunMoonLink-FROSTIX"。

三、四档隐藏压档实测（单设备单会话隐藏态；FROSTIX 控制端，A 机 192.168.31.178 被控端）
操作：A 机可见会话挂 10000 kbps，点设置页隐藏触发 hide → /bitrate 压到该档；每档隐藏后连续真机挂 ≥10 分钟，sampler 采样 610 秒（60 秒一行，61 行 VSTAT）；结束后点回标签切回 10000。
读数（logs/tier<档>_summary.json、tier<档>_stream.txt、hostA_tiers.txt）：
档位 | 隐藏起止（FROSTIX 本地） | 隐藏时长 | 采样行 | recvEsKbps 中位/最小/最大 | lost/mx/mg/err 合计 | 队列峰值 | au/fr 合计 | 渲染异常命中
1000 | 10:07:21→10:18:33 | 11m12s | 61 | 581 / 525 / 639 | 0/0/0/0 | 1 | 22330/22330 | [] |
 500 | 10:19:31→10:31:02 | 11m31s | 61 | 443 / 416 / 1390（首行过渡值） | 0/0/0/0 | 1 | 22393/22392 | [] |
 200 | 10:32:32→10:43:14 | 10m42s | 61 | 416 / 402 / 435 | 0/0/0/0 | 1 | 22412/22412 | [] |
 100 | 10:44:17→10:54:54 | 10m37s | 61 | 408 / 394 / 417 | 0/0/0/0 | 1 | 22430/22430 | [] |
注：VSTAT 的 recvEsKbps 含音频等固定开销（约 384–400 kbps 底噪），所以 500/200/100 档画面静态时中位数接近 410；视频编码器实际预算以主机 Applied video budget 行（encoder=60/120/300/606 kbps）为准。500 档 au 与 fr 差 1 为采样边界值，lost/mx/mg/err 全 0。
主机 A 日志（logs/hostA_tiers.txt，全日志 Invalid bitrate 计数=0，编码器重配置行计数=0）：
 1000：10:07:21.108 Updated session total bitrate for client "SunMoonLink-FROSTIX": 1000 Kbps；10:07:21.115 AMF: bitrate dynamically changed to 606 Kbps；Applied video budget: total=1000 Kbps, encoder=606 Kbps, FEC=20%
 500 ：10:19:19.012 ... 500 Kbps；10:19:19.016 AMF: bitrate dynamically changed to 300 Kbps；Applied total=500 Kbps, encoder=300 Kbps, FEC=20%
 200 ：10:32:19.816 ... 200 Kbps；10:32:19.819 AMF: bitrate dynamically changed to 120 Kbps；Applied total=200 Kbps, encoder=120 Kbps, FEC=20%
 100 ：10:44:05.169 ... 100 Kbps；10:44:05.171 AMF: bitrate dynamically changed to 60 Kbps；Applied total=100 Kbps, encoder=60 Kbps, FEC=20%
（主机日志本地时间比 FROSTIX 慢约 12–13 秒）
判定：四档均未出现丢帧、重复帧、待播队列堆积（峰值 1）或自动重连；主机全部 HTTP 200 + root.bitrate=1，均真实应用成功（无 400 / Invalid bitrate / root.bitrate=0）。100 kbps 是四档中干净的最低档，也是 0.1 Mbps 最低试验档。最终 HIDE_KBPS=100 已写入 main/index.js。

四、切回验收（隐藏 ≥10 分钟后点标签切回 10000；100ms/帧抓屏，sdL 亮度判据）
档位（隐藏→10000） | 隐藏时长 | 点击后首帧 | 完整清晰（±1% 稳态） | 点击前/稳态 sdL 中位 | 主机 A 预算 | 主机 Invalid / 重配
100（最终） | 637s | 139ms（meanL=60.99 sdL=61.99 edge=22.52） | 4827ms | 11.01 / 62.73 | 10:54:41.950 10000 Kbps → AMF 7756 → Applied total=10000 encoder=7756 | 0 / 0
500 | 690s | 168ms（meanL=60.61 sdL=62.63 edge=22.04） | 168ms | 13.96 / 63.16 | 10:30:49.822 10000 Kbps → AMF 7756 → Applied total=10000 encoder=7756 | 0 / 0
200 | 646s | 181ms（meanL=60.81 sdL=63.77 edge=22.32） | 2270ms | 11.01 / 62.56 | 10:43:02.245 10000 Kbps → AMF 7756 → Applied total=10000 encoder=7756 | 0 / 0
日志（logs/switchback_*_summary.json / _t07.txt / _core.txt / _hostA.txt）：
100 档 t07：2027-01-01T02:54:54.604Z QUALITY apply old=100 new=10000 result=ok http=200 root.bitrate=1；02:54:54.605Z SESSHIDE action=show bps=10000 prev=100 api=ok；core：[642.892] I host restored / rect restored -> overlay shown
全 A 主机日志（含切回后到 12:00）grep "Invalid bitrate" = 0；编码器重新配置（排除 Applied video budget 的 Reconfig/重新配置 关键字）= 0。

五、隐藏期自动档历史污染
逻辑：recordBwHistory 开头 sess.hidden 时写 AUTOPICK history-skip reason=hidden 并 return，不落盘。
验收两次：
1) 1000 档隐藏态关闭隐藏标签（10:18:33）：关闭前 key "192.168.31.178|2560x1440@60" 条目数=3（logs/history_before_close.json），关闭后仍=3；t07：2027-01-01T02:18:33.629Z [render] AUTOPICK history-skip reason=hidden key=192.168.31.178|2560x1440@60
2) 最终 100 kbps 隐藏的 A 在 11:59:35.562 关闭：关闭前=3（history_before_close_final.json），关闭后=3（history_after_close_final.json）；t07：2027-01-01T03:59:35.684Z [render] AUTOPICK history-skip reason=hidden key=192.168.31.178|2560x1440@60
关闭后文件各 key 条目：192.168.31.178|2560x1440@180=3、10.126.126.21|1920x1080@100=3、192.168.31.178|2560x1440@60=3、10.126.126.21|2560x1440@60=1；隐藏期没有新增。

六、双设备交叉（FROSTIX 同一个 app 两个独立宿主窗口；A=PC-20260803HECV 192.168.31.178，I=TC572 10.126.126.21）
每轮 waitedSec=1815（30m15s），两边各自独立会话与采样（60s 一行）：
轮次 | 时段（FROSTIX） | A 角色/读数 | I 角色/读数
第一轮 cross1 | 10:57:12→11:27:27 | A 可见正常档：rows=182，recv 中位 4940.5（4777–5172），lost/mx/mg/err=0/0/0/0，qPeak=1 | I 隐藏 100：rows=181，recv 中位 252（252–253），lost/mx/mg/err=0/0/0/0，qPeak=1
第二轮 cross2 | 11:28:53→11:59:08 | A 隐藏 100：rows=181，recv 中位 401（340–422），lost/mx/mg/err=0/0/0/0，qPeak=1 | I 可见正常档：rows=181，recv 中位 243（242–244），lost/mx/mg/err=0/0/0/0，qPeak=3
证据：logs/cross1_A_stream.txt / cross1_I_stream.txt / cross1_summary.json；cross2_A_stream.txt / cross2_I_stream.txt / cross2_summary.json；logs/cross_reconnect_grep.txt。
角色切换证据：
 - 02:56:34.234Z SESSHIDE key=h1|tab1 action=hide bps=100 prev=10000 hidden=1 api=ok（I 隐藏）；主机 TC572 10:56:21.652 100 Kbps、Applied total=100 Kbps encoder=60。
 - 03:27:43.266Z SESSHIDE key=tab1 action=hide bps=100 prev=10000 hidden=1 api=ok（A 隐藏）；03:27:44.658Z SESSHIDE key=h1|tab1 action=show bps=10000 prev=100 hidden=0 api=ok（I 显示）；主机 TC572 11:27:32.093 10000 Kbps、11:27:32.130 Applied total=10000 encoder=7756；主机 A 11:27:30.632 100 Kbps、Applied total=100 Kbps encoder=60。
第二轮 I 可见时 recv 中位 243 的原因：TC572 被控桌面全程静态，可见端编码器实际输出很低；主机预算已恢复 10000/encoder=7756，且期间在 TC572 上摆动鼠标 8 秒时 I 侧 VSTAT 立刻出现 recv=515、帧率=50.0 一段，随后静态回落 243——证明可见端未停在 100 档。I 的 qPeak=3（峰值 3 帧）未伴随任何 lost/mx/mg/err。
重连核查（t07-render.log，logs/cross_reconnect_grep.txt）：两轮 30 分钟窗口内 `remount|reconnect|rehide|mount(|exited(|stop(|release(|LAUNCHCLIENT` 计数均为 0；第一轮窗口内只有初始 h1 隐藏一次（窗口前 02:56:34），第二轮窗口内只有 03:27:43/44 角色对调两条 QUALITY/SESSHIDE 与两条 displays 行。无自动重连、无重新挂载。

七、幽灵会话回归
关闭前：main（A）tabs=[1]、sessions=[{key:'tab1',hidden:true}]、view=settings、remote=false；host2（I）tabs=[1]、sessions=[{key:'tab1',hidden:false}]、view=settings、remote=true；dev smcore PID=7160（A/tab1）与 16196（I/h1），count=2（logs/ghost_before.txt）。
11:59:35.562（FROSTIX 本地）在 main 调 closeTabById(1)：
 - 3 秒后 main：tabs=[]、sessions=[]、view=settings、remote=false；host2 不变：tabs=[1]、sessions=[{key:'tab1',hidden:false}]、ready=true。
 - smcore PID 立查只剩 16196，count=1（7160 已随 stop exit=0 退出，无新派生）。
 - 30 秒到点 12:00:11.427 复核：smcore 仍只有 16196，count=1，无新增 PID；host2 I 会话 VSTAT 持续输出（recv=243、显示=46310、帧率=23.6、显示计数持续增长），未被影响。
 - t07 关闭后新增行：03:59:35.684Z AUTOPICK history-skip reason=hidden key=192.168.31.178|2560x1440@60 → stop(tab1) (unmount) stopReason=user pid=7160 → release /cancel 第1次 status=200 cancel=1、结果: 主机已释放应用（配对保留）→ [CANCEL] sent result=ok → exited(tab1) code=0 signal=null → displays count=1。30 秒内无 mount/LAUNCHCLIENT/新 spawn 行。另有 03:59:45.826Z 一条 `release(192.168.31.178) why=stop:unmount timeout=10000ms` 重复日志（见遗留项）。
 - 主机 A（logs/ghost_hostA.txt）：11:59:23.066 SmlControl: release [client=6F29AC87..., name="Frostix"]；11:59:23.262 Cancel request from IP 192.168.31.111 → Global app cancel accepted → Stopping streaming session 16 reason=client_cancel → CLIENT DISCONNECTED → 恢复显示设备 → 11:59:23.447 Global app cancel cleanup finished。之后到 12:00 再无 launch/session 建立，主机上没有无标签会话。
 - 主机 TC572：11:59–12:00 会话事件 0 条，I 会话仍在原会话内（最后一次预算变更 11:27:32 10000/7756），无新会话。
结论：关掉隐藏标签后 30 秒内不再派生新 smcore 进程，A 主机无残留/无标签会话；回归通过。

八、切片验收三态表
1. 单设备单会话隐藏态四档各 ≥10 分钟 + 结论写入 HIDE_KBPS → 通过。证据：tier1000/500/200/100_summary.json、_stream.txt、hostA_tiers.txt；main/index.js HIDE_KBPS=100。
2. /bitrate 改前 404 原文 + 改后 http=200 root.bitrate=1 的 QUALITY 行，两次 clientname 可辨 → 通过。证据：before_404_app.txt、before_404_t07.txt、after_200_t07.txt、hostA_404_to_200.txt（改前 "A"/404，改后 "SunMoonLink-FROSTIX"/200）。
3. 切回验收：首帧时间、恢复清晰时间、主机日志 Invalid bitrate/编码器重配 → 通过。证据：switchback_100_summary.json/_frames.csv/_t07.txt/_core.txt/_hostA.txt（100 最终档：139ms / 4827ms / 0 / 0；500、200 参考同目录）。
4. 历史污染堵住：`AUTOPICK history-skip reason=hidden` 且历史条目数隐藏期不增 → 通过。证据：history_before_close.json、history_before_close_final.json、history_after_close_final.json（3→3）、t07 两处 skip 行。
5. 双设备交叉两轮各连续 30 分钟互不影响 → 通过。证据：cross1_*/cross2_* stream 与 summary、cross_reconnect_grep.txt。说明：I 第二轮可见但被控桌面静态，吞吐读数低，主机预算 10000/编码器 7756 + 鼠标摆动旁证正常档生效；两边零丢帧/零重连。
6. 幽灵会话回归：关标签后 30 秒无新 smcore、主机无不带标签会话 → 通过。证据：ghost_before.txt、ghost_regression.txt、ghost_hostA.txt、t07 关闭后新增行。
7. 三态汇总 → 本表即验收 7；1–6 均为通过，无未通过、无未验证。

九、遗留项及归属
1. t07 在关标签 10 秒后仍打印一条 `release(192.168.31.178) why=stop:unmount timeout=10000ms`，但同次释放已 `/cancel status=200 cancel=1`、exit=0、主机已 cleanup；无新进程/无新会话，纯日志重复，归后续 0.11 收尾/日志清理（不影响本卡验收，卡 7 幽灵行为未复发）。
2. 第二轮交叉 I 可见但被控桌面静态导致 recv 读数低（243 中位、qPeak=3）；非压档 bug，环境内容原因，已在第六节写明旁证。若后续要求“可见端吞吐”类验收，需在有动态画面负载的被控桌面上复测（归验证方法/环境，不归代码缺陷）。
3. 四档 VSTAT recvEsKbps 含音频底噪（约 384–400 kbps），读数接近是因画面静态而视频流很小；真实档位以主机 `Updated session total bitrate` / `Applied video budget` 为准（归读数口径说明）。
4. 100 档实测只到 0.1 Mbps 最低试验档，未再试低于 100 kbps（卡内约定 100 为最低试验档）；HIDE_KBPS=100 即本卡最终值。
