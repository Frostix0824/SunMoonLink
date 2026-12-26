# e 项读数汇总（无回归：自动档 3 轮 + 指定设备档 3 轮 + 采集中断退避 2 轮）

- 被控端：FROSTIX 192.0.2.2，安装版 0.4.1（sunshine.exe = 136beb6a 新编件）。控制端：TC572 192.0.2.21，smcore 0.4.0-beta.1（--seconds 30 / 100，--child-of 0x100902，SlotRect 0,0,640,360）。
- 测试音：FROSTIX 本地 `D:\dev_fork\_bak\acc\tone.wav`（440 Hz、2 s、单声道 16 bit 48 kHz、幅度 10000），`play-tone.ps1` 循环 `SoundPlayer.PlaySync()` 播放（每 2 s 重开一次，跟随默认设备）。
- 客户端回录：`SML_AUDIO_DUMP=<ev>\<轮>\pcm.dump`，落盘为送进 SDL 队列的 float32 交织立体声 48 kHz PCM；摘要由 TC572 `e-excerpt.ps1` 计算（RMS / 峰值 / 非零比 / 主频 Goertzel 300–600 Hz）。
- 主机证据：`hosttool slice -KeepAudio`（保留 AOUT/ACAP 行）+ devwatch.exe（100 ms 轮询三角色默认播放设备）+ 截图。
- 两机时钟：FROSTIX 比 TC572 快约 6–7 s，时间一律取 FROSTIX 主机时钟。
- 配置切换：自动档 = `audio_sink =`（留空，主机跟系统默认设备走）；指定设备档 = `audio_sink = Steam Streaming Speakers`（精确设备名，主机按 wcscmp 对 device_id/friendly/desc/adapter 四字段精确匹配，见 src/platform/windows/audio.cpp 2015–2110）。改完 `Restart-Service SunshineService -Force`，日志出现 `The captured audio device is a virtual device, the stream runs on it` 确认生效。备份/快照：`config-before-audio_sink.bak`、`config-audio_sink-specified.txt`、`config-audio_sink-restored.txt`（本轮结束后已恢复留空并重启服务）。
- 注意：`e-s4brk` 是一次 100 s 指定档预跑（中断脚本未触发，主机日志未切片），不计入读数表，仅作废轮保留在 TC572 端。

## 一、自动档（audio_sink 留空）—— 3 轮，每轮 30 s

| 轮次 | 串流前默认 | 串流中默认 | 结束后默认 | 断连→还原日志(动作耗时) | 断连→devwatch 回原设备 | 主机采集/编码 | 客户端回录与收包 | 客户端退出 |
|---|---|---|---|---|---|---|---|---|
| e-a1 | 解码耳放音响(黑) 00:00:44.551 | Sunshine音响 00:01:12.008（CONNECTED 00:01:11.624） | 解码耳放音响(黑) 00:01:42.015 | 00:01:41.881→00:01:42.007 = 126 ms（elapsed_ms=115，ok，parked_retry=no） | 134 ms | ACAP win1 cb=1000 maxgap=11；Opus 512 kbps | recv=5728 dec=5816 decfail=0 plc=88；pcm 11,166,720 B 29.08 s rms 0.227611（-12.86 dBFS）主频 440 Hz | exit=0，elapsed 33850 ms |
| e-a2 | 解码耳放音响(黑) 00:04:43.894 | Sunshine音响 00:04:52.679（CONNECTED 00:04:52.604） | 解码耳放音响(黑) 00:05:22.962 | 00:05:22.855→00:05:22.922 = 67 ms（elapsed_ms=58，ok，parked_retry=no） | 107 ms | ACAP win4 cb=1002 maxgap=27 | recv=5858 dec=5858 decfail=0 plc=0；pcm 11,247,360 B 29.29 s rms 0.21172（-13.48 dBFS）440 Hz | exit=0，elapsed 32150 ms |
| e-a3 | 解码耳放音响(黑) 00:05:44.864 | Sunshine音响 00:05:53.453（CONNECTED 00:05:53.311） | 解码耳放音响(黑) 00:06:23.655 | 00:06:23.571→00:06:23.652 = 81 ms（elapsed_ms=75，ok，parked_retry=no） | 84 ms | ACAP win7 cb=1001 maxgap=20 | recv=5540 dec=5540 decfail=0 plc=0；pcm 10,636,800 B 27.7 s rms 0.211921（-13.48 dBFS）440 Hz | exit=0，elapsed 32146 ms |

结论：自动档 3 轮两档均有声（回录 440 Hz、RMS 约 -13 dBFS 量级），每轮结束默认设备均 100 ms 量级回到原设备。

## 二、指定设备档（audio_sink = Steam Streaming Speakers）—— 3 轮，每轮 30 s

| 轮次 | 串流前默认 | 串流中默认 | 结束后默认 | 断连→还原日志(动作耗时) | 断连→devwatch 回原设备 | 主机采集/编码 | 客户端回录与收包 | 客户端退出 |
|---|---|---|---|---|---|---|---|---|
| e-s1 | 解码耳放音响(黑) 00:07:17.329 | Sunshine音响 00:07:27.512（CONNECTED 00:07:27.222；`virtual device` 行 00:07:27.330） | 解码耳放音响(黑) 00:07:57.553 | 00:07:57.461→00:07:57.545 = 84 ms（elapsed_ms=81，ok，parked_retry=no） | 92 ms | ACAP win1 cb=1001 maxgap=20 | recv=5666 dec=5666 decfail=0 plc=0；pcm 10,878,720 B 28.33 s rms 0.212318（-13.46 dBFS）440 Hz | exit=0，elapsed 33561 ms |
| e-s2 | 解码耳放音响(黑) 00:08:16.922 | Sunshine音响 00:08:25.488（CONNECTED 00:08:25.019；`virtual device` 00:08:25.338） | 解码耳放音响(黑) 00:08:55.308 | 00:08:55.230→00:08:55.314 = 84 ms（elapsed_ms=79，ok，parked_retry=no） | 78 ms | ACAP win4 cb=1001 maxgap=24 | recv=5590 dec=5591 decfail=0 plc=1 penddrop=4 pendmax=45；pcm 10,727,040 B 27.94 s rms 0.211687（-13.49 dBFS）440 Hz | exit=0，elapsed 32312 ms |
| e-s3 | 解码耳放音响(黑) 00:09:10.348 | Sunshine音响 00:09:18.860（CONNECTED 00:09:18.713；`virtual device` 00:09:18.717） | 解码耳放音响(黑) 00:09:48.993 | 00:09:48.914→00:09:48.978 = 64 ms（elapsed_ms=59，ok，parked_retry=no） | 79 ms | ACAP win7 cb=1001 maxgap=22 | recv=5516 dec=5516 decfail=0 plc=0；pcm 10,590,720 B 27.58 s rms 0.210703（-13.53 dBFS）440 Hz | exit=0，elapsed 32086 ms |

结论：指定设备档 3 轮照常有声（回录 440 Hz），主机日志确认采集挂在虚拟设备上（`The captured audio device is a virtual device, the stream runs on it`），每轮结束默认设备回到原设备（64–84 ms）。

## 三、人为断采集设备：退避重试 1s→2s→5s→10s 并最终恢复出包（指定设备档，100 s 轮）

做法：串流中把虚拟扬声器端点 DeviceState 写 0x10000001（禁用）并重启 Audiosrv，24 s 后写回 1 并重启 Audiosrv 恢复。

### e-brk（第一次，恢复动作没把默认角色指回虚拟扬声器、也没重启测试音 → 退避梯子完整但恢复后未出包）
- 时间 00:13:49–00:15:31（TC572 端 start 00:13:49.110，exit=0，elapsed 102213 ms）。
- 主机日志：00:14:05.317 `virtual device`；CONNECTED 00:14:05.339；reinit #1 ok 00:14:05.944；00:14:13.547 `endpoint is gone at get-device [0x80070490], opening the chain again` → `reinit #2 failed (no default playback device), retry in 1s`（00:14:13.577）→ `retry in 2s`（00:14:14.639）→ `retry in 5s`（00:14:16.644）→ `retry in 10s` → `retry in 10s` → 00:14:41.663 `reinit #2 ok after 28s`。之后持续 `host audio unavailable: no packet for 2004ms ... padding silence, not rebuilding (rebuild is proven ineffective)`。
- 客户端：recv=1398、last_packet_ms=8227、exit=0（会话不掉）；pcm 2,684,160 B 6.99 s rms 0.212523 主频 440 Hz（只有断流前那段）。
- 原因：恢复时 Audiosrv 重启把默认设备带回 解码耳放音响(黑)，旧测试音实例不再向虚拟扬声器写数据 → 采集端无数据，属于测试音源未跟随。

### e-brk2（第二次，恢复时把默认三角色指回虚拟扬声器并重启测试音 → 恢复后出包成功）
- 时间 00:16:34–00:18:24（TC572 端 start 00:16:27.241，exit=0，elapsed 102599 ms）。
- devwatch：00:16:34.725 解码耳放音响(黑) → 00:16:44.051 Sunshine音响（Audiosrv 重启后 devwatch 停更，之后默认状态以主机日志与客户端收包为准）。
- 主机日志：00:16:43.900 `virtual device`；CONNECTED 00:16:43.905；reinit #1 ok 00:16:44.370；00:16:51.993 `endpoint is gone at get-device [0x80070490]` → `reinit #2 failed (no default playback device), retry in 1s`（00:16:52.021）→ `retry in 2s`（00:16:53.079）→ `retry in 5s`（00:16:55.083）→ `retry in 10s`（00:17:00.089）→ `retry in 10s`（00:17:10.094）→ 00:17:20.121 `reinit #2 ok after 28s` → 00:17:20.327 `reinit opened but no samples in 300ms, treating as failure` → `reinit #3 failed (the capture client could not be rebuilt), retry in 1s` → 00:17:21.635 又 `no samples in 300ms` → `retry in 2s` → 00:17:23.640 Audio capture format F32 48000 2.0 / mmcss ok → 00:17:23.641 `reinit #3 ok after 3s` → 之后 ACAP 窗连续正常（00:17:33.643 win=21 cb=995、00:17:43.650 win=22 cb=1000、00:17:53.650 win=23 cb=1001）。
- CLIENT DISCONNECTED 00:18:24.154（reason=control_disconnect）→ 00:18:24.223 `Audio sink restore: ... result=ok elapsed_ms=59 parked_retry=no reason=-`（断连→还原 69 ms）。
- 客户端：recv=13314 dec=13314 decfail=0 plc=0；last_packet_ms=100120（100.12 s 内持续有包，断流窗口约 31 s 00:16:52→00:17:23）；pcm 25,562,880 B 66.57 s rms 0.208442（-13.62 dBFS）peak 0.57582 主频 440 Hz；exit=0，elapsed 102599 ms。
- 结论：退避 1s→2s→5s→10s→10s 走完并恢复出包，会话全程不掉（exit=0），结束后默认回到 解码耳放音响(黑)。**判为通过（恢复出包；e-brk 的失败原因已定位为测试音源未跟随，e-brk2 修正后通过）。**

## 四、证据文件
- 每轮：`<轮>-client-excerpt.txt`（客户端日志摘录与 PCM 回录摘要）、`<轮>-host-log.txt`（主机日志切片）、`<轮>-host-devwatch.tsv`（默认设备轮询）、`<轮>-host-screen.png`（主机桌面截图）。
- 配置：`config-before-audio_sink.bak`、`config-audio_sink-specified.txt`、`config-audio_sink-restored.txt`。
- TC572 端原始文件：`C:\Users\L\Desktop\0.4.1-C\ev\<轮>\`（smcore.out.log、pcm.dump、cmd.txt、exit.txt 等）。