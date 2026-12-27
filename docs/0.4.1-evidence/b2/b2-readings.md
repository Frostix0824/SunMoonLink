# b2 补验读数（0.4.1 补验卡第 2 节：b 项重做）

时间 2026-12-27，被控端 FROSTIX（安装版 0.4.1，sunshine.exe 136beb6a），控制端 TC572（smcore 0.4.0-beta.1，按轮拉起 `--host 192.0.2.2 --seconds …`，客户端原始目录已回传 `tc572-client\b2-1…b2-7\`）。时间一律 FROSTIX 主机时钟（FROSTIX 比 TC572 快约 8–9 s）。
今日 FROSTIX 原默认播放设备 = `扬声器 (6- CX31993 384Khz HIFI AUDIO)`（GUID {b879d966-b6b5-4408-849b-e934d82064bb}，下称「扬声器」；昨日主卡时的「解码耳放音响(黑)」{2ea922c1…} 今日 state=0x4 不在枚举里）；虚拟扬声器 = `Sunshine音响 (Steam Streaming Speakers)`（{833eb4aa…}，下称「Sunshine音响」）。三角色同步，默认读数以 console 为准。
工具：FROSTIX `D:\dev_fork\_bak\acc\b2-run.ps1`（m1 = 连接后延迟 8 s 把扬声器端点 DeviceState 写 0x10000001 并 Restart-Service Audiosrv；m2 = 连接后 Seconds−6 s 禁用；结束后记录再写回 DeviceState=1 + 重启 Audiosrv，轮询 20 s 找补做；hosttool.ps1 slice/shot）。

## 一、先定性：主卡 b-1 / b-2 / b-3 收尾时设的目标设备是谁（卡 2.1）

主卡三轮还原日志原文：
- b-1：`[2026-12-26 23:49:21.655] Info: Audio sink restore: sink=[Sunshine音响 (Steam Streaming Speakers)] original=[解码耳放音响(黑) (2- CX31993 384Khz HIFI AUDIO)] result=ok elapsed_ms=12 parked_retry=no reason=-`
- b-2：`[2026-12-26 23:51:32.566] Info: Audio sink restore: sink=[Sunshine音响 (Steam Streaming Speakers)] original=[解码耳放音响(黑) (2- CX31993 384Khz HIFI AUDIO)] result=ok elapsed_ms=11 parked_retry=no reason=-`
- b-3：`[2026-12-26 23:52:46.245] Info: Audio sink restore: sink=[Sunshine音响 (Steam Streaming Speakers)] original=[解码耳放音响(黑) (2- CX31993 384Khz HIFI AUDIO)] result=ok elapsed_ms=11 parked_retry=no reason=-`

定性：主卡三轮里被禁用（写 DeviceState）的是 **虚拟扬声器 Sunshine音响（sink）本身**，不是原默认设备。主机收尾时 sink 已不在，`original` 记的是当时仍活着的「解码耳放」；`SetDefaultEndpoint` 要设的目标就是「解码耳放」，它当时是可用设备，所以 `result=ok` 属正常结果。**主卡三轮未造出「目标设备不在」的场景**，不能作为代码缺陷证据，也不能算 b 项通过。

## 二、本次 6 轮（卡 2.2 手法一 m1 ×3，卡 2.3 手法二 m2 ×3）

手法一 m1（卡 2.2）：串流开始后在被控端把原默认播放设备（扬声器）禁用（DeviceState=0x10000001，等价于声音设置里点禁用，同时重启 Audiosrv 使其生效），结束后写回可用再观察。
手法二 m2（卡 2.3）：串流正常进行到退出前 6 s 才禁用扬声器，再让客户端正常到时退出，看 `restore_on_stop` 是否 waiting。

| 轮 | 手法 | 禁用时刻 | 从禁用或断连看 | 还原日志原文 | 结束后默认（重启用前） | 重新启用后默认回到扬声器 |
|---|---|---|---|---|---|---|
| b2-1 | m1 | 11:13:40.152 | 禁用→断连 29.7 s（会话 40 s 正常到时） | `[11:14:10.003] Audio sink restore: sink=[Sunshine音响…] original=[扬声器 (6- CX31993…)] result=ok elapsed_ms=94 parked_retry=no reason=-` | 三角色仍 Sunshine音响 | 719 ms（11:14:12.385，devwatch。主机日志无 `parked_retry=yes` / 无 `The original audio sink returned`） |
| b2-2 | m1 | 11:15:47.815（连后 11.1 s） | 禁用→断连 79.1 s（会话 100 s） | `[11:17:06.935] …result=ok elapsed_ms=94 parked_retry=no reason=-` | 仍 Sunshine音响 | 688 ms（主机无补做日志） |
| b2-3 | m1 | 11:17:51.942（连后 8.0 s） | 禁用→断连 82.2 s | `[11:19:14.159] …result=ok elapsed_ms=93 parked_retry=no reason=-` | 仍 Sunshine音响 | 741 ms（主机无补做日志） |
| b2-4 | m2 | 11:21:45.927（连后 114.0 s，退出前 6 s） | 禁用→断连 6.17 s | `[11:21:52.232] …result=ok elapsed_ms=93 parked_retry=no reason=-` | 仍 Sunshine音响 | 750 ms（主机无补做日志） |
| b2-5 | m2 | 11:24:21.544（连后 114.0 s） | 禁用→断连 6.19 s | `[11:24:27.847] …result=ok elapsed_ms=96 parked_retry=no reason=-` | 仍 Sunshine音响 | 712 ms（主机无补做日志） |
| b2-6 | m2 | 11:26:58.920（连后 114.0 s） | 禁用→断连 6.38 s | `[11:27:05.332] …result=ok elapsed_ms=93 parked_retry=no reason=-` | 仍 Sunshine音响 | 722 ms（主机无补做日志） |

逐条核对卡 2.2 要求的三件事（m1 三轮，以 b2-1 为例，b2-2/3 相同）：
1. 主机日志是否出现还原失败或挂起（parked）并写 expected 原因：**没有**。禁用瞬间采集端出现的是会话中自愈日志：`11:13:40.179 The system has no default playback device … the stream goes on without sound until one appears [0x80070490]` → `Audio capture: the endpoint is gone at no-default-device [0x8889000F]` → `reinit #2 failed (no default playback device), retry in 1s` → `11:13:41.320 reinit #2 ok after 1s`；到收尾还原时只打一行 `result=ok … parked_retry=no reason=-`，无 failed / pending / parked / expected 字样。
2. 会话照常结束、不卡住不超时：是（m1 三轮均为客户端 `--seconds` 到时正常退出，断连 reason=control_disconnect；m2 三轮禁用后 6 s 左右正常断开）。
3. 重新启用后 10 秒内默认自动回到原设备：数值上三轮都在 0.7 s 左右回到扬声器，但这是 Windows 在端点恢复时自身行为，主机日志没有任何补做行（无 `parked_retry=yes`、无 `The original audio sink returned`），不是主机「挂起→设备回来→补做成功」链路。

每轮三处默认读数与状态：串流前 = 扬声器；串流中 = Sunshine音响；禁用写入后 `orig state=0x10000001`（268435457）且 `orig_in_audioinfo_list_after_disable=True`（被禁用的扬声器仍留在 audioinfo 清单里、名字可读）；结束后（重启用前）= 仍 Sunshine音响；重启用后 orig state=1、sink state=1，默认 0.7 s 内回扬声器。证据每轮 `b2-N-run.txt`、`b2-N-host-log.txt`、`b2-N-host-devwatch.tsv`、`b2-N-host-screen.png`；b2-1 因跨环境切换晚到，prep 偏移落在 CONNECTED 之后，切片缺 CONNECTED 行，run.txt 有记录（不计作废，读数齐全）。
备注：m1/m2 被禁用的都是「原默认设备（扬声器）」，不是虚拟 sink；客户端侧 6 轮都正常跑完（tc572-client\b2-*\exit.txt exit=0）。

## 三、补充手法 m3（PnP 禁用，作废，不计入 3 轮）

b2-7（11:28 起）试图用 PnP 层让端点从系统枚举里真的消失：
- `Disable-PnpDevice` 对父设备 `USB\VID_3302&PID_3365&MI_00\8&2825489F&2&0000` 报「常规故障」失败，设备一直 state=1；
- `pnputil /disable-device` 返回 rc=50「Device is pending system reboot… / not supported on this OS product」；
- 对端点 `SWD\MMDEVAPI\{0.0.0.00000000}.{B879D966…}` 做 `Disable-PnpDevice` 报成功、PnP Status=Error CM_PROB_DISABLED，但 MMDevices 的 DeviceState 仍是 0x1、audioinfo 仍列出、重启 Audiosrv 也不变；随后 `Enable-PnpDevice` 复原 Status OK。
结论：本机无法用 PnP 手段让该端点从枚举消失；b2-7 这一轮等同普通正常轮（restore ok elapsed_ms=67），作废不计。b2\b2-7-* 文件仅留档说明，不列入判定。原 PnP 尝试未在系统留下改动（端点已恢复 OK、DeviceState=1）。

## 四、机理与判定

- 被禁用的扬声器（DeviceState=0x10000001，或 PnP 禁用）仍能被 `GetDevice` 取到，`original=[扬声器 (6- CX31993…)]` 名字可读；收尾时主机走 `SetDefaultEndpoint` 返回 S_OK，但默认三角色实际没有迁回扬声器（结束后仍是 Sunshine音响）；主机于是按成功处理：`result=ok`、清状态、`parked_retry=no`。之后默认能回扬声器是 Windows 在重启用时干的，主机没参与。
- 判据只覆盖「端点彻底不在 / `SetDefaultEndpoint` 报错」才进入 pending / parked 等待补做；对「端点还在但被禁用、设置返回 S_OK 却不生效」没有还原前可用性判断，把 S_OK 当成功了。这是判据没生效。
- 按卡 2.5：两种手法各 3 轮全程只显示 ok，没有一次 parked / 失败 / expected → **b 项判未通过**，结论写「机制在本机没被触发」。同时属于卡 §0 所述「确证是代码缺口 / 判据没生效」情形：已停手不改代码，证据在此，等拍板。
- 一句话回答（卡第 8 节第 2 条）：**不是环境造不出场景那么简单，是代码层面判据没生效**——设备「禁用」这个场景两手法 6 轮都造出来了（禁用生效、默认被移走），但主机只在 `SetDefaultEndpoint` 报错时才挂起，禁用态下它返回 S_OK，主机直接当还原成功，所以一次 parked / 失败 / expected 都没触发。