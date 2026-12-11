# 0.2-19 判别实验 smoke 汇总（A->C，H.264 8000kbps 1080p60，1 轮 x 20s）

| round | exit | ready | frames | gap500 | gapMaxMs | dropped | stall2s | recover2s | pingN | pingMin | pingMax | pingAvg | pingMaxJitter | pingLoss | etMtu | pmtu | tcpRemotes | neg | lastStat | gapDetail | stall2sList | recover2sList |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | 0 | yes | 1174 | 0 | 0 | 0 | 0 | 0 | 6 | 5 | 15 | 8.7 | 7 | 0 | 1352 | 1320 | 127.0.0.1;192.168.192.6;38.147.105.194 | 1920x1080 60fps H.264 req8000 cap8000 | t20s recv1168 dec1168 show1168 58.0fps render0.27ms q0/pk1 | - | - | - |
