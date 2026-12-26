a 项读数汇总（正常收尾：串流 2 分钟后客户端正常退出 → 主机默认设备回到原设备）

- 被控端 FROSTIX 192.0.2.2（安装版 0.4.1）；控制端 TC572 192.0.2.21（smcore 0.4.0-beta.1，--seconds 120）。
- 三角色（console/multimedia/communications）默认播放设备同步变化，下表以 console 行为准（三行相同）。

| 轮次 | 时间（FROSTIX 时钟） | 串流前默认 | 串流中默认 | 结束后默认 | 断连→还原日志（动作耗时） | 断连→devwatch 回原设备 | 结论 |
|---|---|---|---|---|---|---|---|
| a-1（补跑） | 00:19:37–00:21:41 | 解码耳放音响(黑) | Sunshine音响 (Steam Streaming Speakers)（devwatch 00:19:55.801；CONNECTED 00:19:55.539） | 解码耳放音响(黑)（devwatch 00:21:55.893） | 00:21:55.813→00:21:55.890 = 77 ms（elapsed_ms=65，ok，parked_retry=no） | 80 ms | 通过 |
| a-2 | 23:33:08–23:35:16 | 解码耳放音响(黑) | Sunshine音响（devwatch 23:33:16.009；CONNECTED 23:33:15.852） | 解码耳放音响(黑)（devwatch 23:35:16.184） | 23:35:16.090→23:35:16.169 = 79 ms（elapsed_ms=66，ok，parked_retry=no） | 94 ms | 通过 |
| a-3 | 23:35:33–23:37:43 | 解码耳放音响(黑) | Sunshine音响（devwatch 23:35:43.014；CONNECTED 23:35:42.854） | 解码耳放音响(黑)（devwatch 23:37:43.193） | 23:37:43.068→23:37:43.145 = 77 ms（elapsed_ms=66，ok，parked_retry=no） | 125 ms | 通过 |

- 每轮证据：`a-N-host-log.txt`、`a-N-host-devwatch.tsv`、`a-N-host-screen.png`、`a-N-readings.txt`（a-2/a-3 读数合并写在 f 之外的本文件；a-1 为带日志切片的补跑，见 a-1-readings.txt 说明）。
- 说明：a-1 首次（23:31）读数 elapsed_ms=71、devwatch 80 ms，主机日志切片未留，已补跑替换；补跑轮串流期间无播放源，客户端 recv=0（主机 idle padding），不影响 a 项判据。