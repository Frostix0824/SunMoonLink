# T1b2 / V2：解码停摆自恢复（故障注入）

构建：`smcore.exe` 1,228,800 B，sha256 前缀 `6367d112def1`（2026-12-16 15:38:07）
拓扑：C（PC-20260803HECV，ZeroTier 192.168.192.6）被控 → A（FROSTIX）主控，H.264 1080p60
命令：`set SML_AUDIO_STALL_TEST=1` 后 `smcore.exe --host 192.168.192.6 --appid 1191261554 --fps 60 --init-stress 1 --seconds 70`
注入口径：音频跑满 20 s 起，人为让 3000 ms 的包全部解码失败（`kStallTestStartMs=20000` / `kStallTestDurMs=3000`）
原始日志：`T1b2-v2-stall.log`；回环录音：`T1b2-v2-loopback-40s.wav`（A 侧默认输出 解码耳放音响(黑) (2- CX31993 384Khz HIFI AUDIO) 的 WASAPI loopback，录音在串流起后约 6 s 开始）

## 一、日志原文（按出现顺序）

```
AUDIO: stall fault injection enabled（20 s 起人为让 3000 ms 的包解码失败）
AUDIO: decoder stall detected (packets=81, since=461 ms), flushing decoder
AUDIO: decoder stall detected (packets=81, since=334 ms), reopening decoder
AUDIO: decoder reopened
AUDIO: decoder stall detected (packets=81, since=399 ms), reopening decoder
AUDIO: decoder reopened
AUDIO: decoder stall detected (packets=81, since=400 ms), reopening decoder
AUDIO: decoder reopened
AUDIO: decoder stall detected (packets=81, since=400 ms), reopening decoder
AUDIO: decoder reopened
AUDIO: decoder stall detected (packets=81, since=400 ms), reopening decoder
AUDIO: decoder reopened
AUDIO: decoder stall detected (packets=81, since=397 ms), reopening decoder
AUDIO: decoder reopened
AUDIO: decoder reopened, dec resumed
```

`packets=81` 就是连续兜底 81 包（≈405 ms @5 ms/包）触发的 A2 升级；第一次只 flush，第二次起才会重建解码上下文（`g_flushed` 在真解出帧后复位，所以注入期间会再走一遍）。

## 二、ASTAT 原文（注入所在窗口前后）

```
ASTAT recv=464 pkt=1814 lost=0 plc=0 dec=1814 stall=0 reopen=0 trim=0 buf=0/66/80 ms dev=解码耳放音响(黑) (2- CX31993 384Khz HIFI AUDIO)
ASTAT recv=512 pkt=2000 lost=0 plc=0 dec=2000 stall=0 reopen=0 trim=0 buf=0/90/100 ms dev=解码耳放音响(黑) (2- CX31993 384Khz HIFI AUDIO)
ASTAT recv=512 pkt=2002 lost=0 plc=0 dec=1402 stall=7 reopen=6 trim=0 buf=0/81/130 ms dev=解码耳放音响(黑) (2- CX31993 384Khz HIFI AUDIO)   <- 注入窗
ASTAT recv=512 pkt=2000 lost=0 plc=0 dec=2000 stall=0 reopen=0 trim=0 buf=40/124/130 ms dev=解码耳放音响(黑) (2- CX31993 384Khz HIFI AUDIO)
ASTAT recv=511 pkt=2000 lost=0 plc=0 dec=2000 stall=0 reopen=0 trim=0 buf=40/125/130 ms dev=解码耳放音响(黑) (2- CX31993 384Khz HIFI AUDIO)
```

- 注入窗 `pkt=2002 / dec=1402`：正好少 600 帧 = 3000 ms ÷ 5 ms，与注入时长一一对应；下一窗立刻回到 `dec=2000/2000`，说明恢复是真的恢复到"正常解码"，不是"停止解码"。
- `lost=0 plc=0` 全程：注入期间包的到达是正常的，问题只在解码侧，符合 A1 的判定前提。

## 三、回环录音时间线（每 2 s 一段，2 s 窗口 FFT 峰值 + 峰值/均值纯度）

```
 2s- 4s rms= -23.0 dB  peak=   660 Hz  purity=  23622
 8s-10s rms= -23.0 dB  peak=   660 Hz  purity=  23622
12s-14s rms= -23.0 dB  peak=   660 Hz  purity=  23622
14s-16s rms= -26.3 dB  peak=   600 Hz  purity=    693   <- 注入段（录音内 14–18 s 对应音频时间 20–24 s）
16s-18s rms= -29.1 dB  peak=   660 Hz  purity=   3318
18s-20s rms= -23.1 dB  peak=   660 Hz  purity=   4522
20s-22s rms= -23.0 dB  peak=   660 Hz  purity=  23622   <- 已恢复
22s-24s rms= -23.0 dB  peak=   660 Hz  purity=  23622
38s-40s rms= -23.0 dB  peak=   660 Hz  purity=  23622
```

整段 40 s 的统计：RMS −23.27 dBFS、峰值 −14.63 dBFS、最长静音 2540.9 ms（就是注入段那段"宁可不放也不重复"的空档，A2 的设计结果）。

**判定**：stall 日志有、`dec` 重新增长、录音频谱纯度在注入段塌到 693 后回到 23622 —— 声音从"冻结重复"恢复成正常输出。V2 过。
