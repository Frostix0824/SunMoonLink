# T1 双机人耳测试（0.3-06 补测）

日期：2026-12-16
拓扑：**C = `PC-20260803HECV`（RX 5700，Windows 服务模式 host）→ A = `FROSTIX`（RTX 4060 Laptop，客户端 `smcore.exe`）**
链路：ZeroTier 虚拟内网 `192.168.192.6` ↔ `192.168.192.2`（RTT 8.7–10.6 ms，见 VSTAT `host=`）
视频：H.264 1080p60，ANNOUNCE 预算 20000 kbps；跑满 60 秒。

## 0. 前置：跨机配对（此前从未做过）

两台机器此前是"各自能跑、互相连不上"，原因不是网络，是没配对：

- `smcore --host 192.168.192.6 --pin 1234 --pair` 第一次跑 → `SMLPAIR result=no_response detail=pair_timeout`（exit 11），
  主机日志里**没有任何配对记录**——主机把 `/pair?phrase=getservercert` 挂起等 PIN 批准，没人批准就一直挂着。
- 端口是通的：`http://192.168.192.6:47989/serverinfo` → 200；`/pair?...` 无参 → `400 Invalid uniqueid`（说明接口活着）。
- 批准确认：在 C 的本机管理面 `POST https://127.0.0.1:47990/api/pin`（需登录 cookie + `X-CSRF-Token`）递入 `{"pin":"1234","name":"SunMoonLink-FROSTIX"}` → `{"status":"true"}`。
- 再跑一次配对：`[+15945ms] 配对第 1 步 OK：已收到主机证书` → `配对第 2 步 OK：主机已接受 PIN` → `配对复核 OK：HTTPS /serverinfo 用我们的证书访问，PairStatus=1` → **`SMLPAIR result=ok`**。

结论：跨机配对可用，但**必须有人在主机侧批准 PIN**（主机管理面只监听回环，没有网页入口），这是操作事实，不是 bug。

## 1. 正向：C 被控 → A 主控（能听见？）

- C 侧播放：`C:\Windows\Media\Ring05.wav` 循环（`System.Media.SoundPlayer.PlaySync()`），音量正常，整段 60 秒都在响。
- A 侧客户端：`smcore.exe --host 192.168.192.6 --appid 1191261554 --init-stress 1 --seconds 60`
- 日志：`docs/0.3-06-evidence/T1-C-to-A.log`

主机侧（C，`sunshine.log`）：

```
[2026-12-16 14:30:40.466]: Info: RTSP SETUP streamid=audio/0/0: handled in 0 ms, ...
[2026-12-16 14:30:40.579]: Info: CLIENT CONNECTED
[2026-12-16 14:30:41.021]: Info: Audio capture initialized successfully, entering sampling loop
[2026-12-16 14:30:41.021]: Info: Opus initialized: 48 kHz, 2 channels, 512 kbps (total), LOWDELAY
```

客户端侧（A）：

```
AUDIO device: 解码耳放音响(黑) (2- CX31993 384Khz HIFI AUDIO) (shared, 4800 frames / 100 ms engine buffer)

ASTAT recv=0   pkt=0    lost=0 plc=0 dec=0    buf=0/0/0 ms
ASTAT recv=328 pkt=1284 lost=0 plc=0 dec=1284 buf=0/47/70 ms
ASTAT recv=512 pkt=2002 lost=0 plc=0 dec=2002 buf=0/75/90 ms
ASTAT recv=512 pkt=2000 lost=0 plc=0 dec=2000 buf=0/84/110 ms
ASTAT recv=512 pkt=2000 lost=0 plc=0 dec=2000 buf=20/105/110 ms
ASTAT recv=512 pkt=2002 lost=0 plc=0 dec=2002 buf=10/112/120 ms
dev=解码耳放音响(黑) (2- CX31993 384Khz HIFI AUDIO)
```

同期视频：`帧率=60.4 → 60.0`，`dec=0.3–0.4`，`lost=0`，`q=1.8–1.9`。

**人耳结论：未取。** 这次跑的是远程机器，执行方没有耳朵在场，按任务卡"不许用回环+日志替代、不许用波形替代"的口径，
这一栏必须由在 A 机前的人给出（能听到 / 断续 / 完全无声）。客观链路已经全绿：

- 主机发了：`Opus initialized ... 512 kbps (total), LOWDELAY`，且 `Audio capture initialized`；
- 客户端收了：`recv=512 kbps`、`pkt=2000/10s`、`lost=0`、`plc=0`；
- 客户端解了：`dec=2000/10s`（5 ms 一帧，满速）；
- 客户端打开了设备：`AUDIO device ... (shared, 4800 frames / 100 ms engine buffer)`，`dev=` 与真机一致；
- 缓冲：`buf` 峰值 120 ms（跨机链路 RTT ~9–10 ms），未触及 200 ms 上限，也没有 `drops/realigns` 行。

主观补充（待听者补）：延迟感、有无爆音、铃声循环是否连成一片。

## 2. 反向：A 被控 → C 主控（未完成）

按任务卡要再跑一次作对照，**没跑成**，两个原因都不在音频通路：

1. **配对批不了**：反向需要 A 的 host 管理面批准 C 的证书，但 A 机 `POST /api/pin` 登录失败（`Invalid username or password`），
   A 机 `C:\Program Files\SunMoonLink` 下也没有 `local-auth.token`；而主机管理面只监听回环，无法从 C 侧代批。
   这不是 0.3-06 的音频问题，是"跨机首次配对必须有人在被控机旁"的既有约束。
2. **没有人耳**：C 是无人值守的被控机，没有扬声器也没有人在场；即使跑通，也只能拿到 C 侧的 ASTAT，拿不到"听感"。

因此反向结论记为 **未做（阻塞点：被控机侧配对批准 + 无听者）**，不作为 0.3-06 的通过依据。

## 3. 这份证据能支持什么

- 音频通路在**真实两台机器、真实局域网（ZeroTier）**上跑通：主机编码 512 kbps、客户端 2000 包/10 s、零丢包、零 PLC、满速解码、共享模式设备打开。
- 不能支持的：人耳"能不能听见"。这一条仍挂在任务卡 V1 上，需要有人在 A 机前听一次。
