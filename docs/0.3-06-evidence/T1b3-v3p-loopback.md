# T1b3 / V3'：60 秒输出端回环（排除换轨边界后重测）

构建：`smcore.exe` 1,230,336 B / sha256 前缀 `F0B2E30C09DF`（0.3-06c）
拓扑：C（PC-20260803HECV，ZeroTier 192.168.192.6）被控 → A（FROSTIX）主控，H.264 1080p60
源音：C 端 660 Hz 正弦、20 s 文件循环播放（`%TEMP%\tone660_20s.wav` + `c_tone_loop*.ps1`）
录音：`T1b3-v3p-60s.wav`，A 侧默认输出 `解码耳放音响(黑) (2- CX31993 384Khz HIFI AUDIO)` 的 WASAPI loopback，48 kHz / 2 ch / 60.000 s，串流起后约 25 s 开始
会话日志：`T1b3-v3p-run.log`（120 s，`trim=10` 一次，buf 135 上下）

## 一、原始指标（`t1b_rec.py` / `t1b2_fft.py`）

```
duration_s 60.0  rate 48000  channels 2
rms_dbfs -22.97   peak_dbfs -19.67
silence_ratio 0.0104   longest_silence_ms 92.3   non_silent_windows 600/600
fft_peak_hz 660.0   fft_peak_over_mean 125239.4
segment_peak_hz [660.0 ×12]
pops_gt20dB_10ms 6   pop_times_s [10.40, 10.43, 30.44, 30.53, 50.53, 50.62]
```

## 二、换轨边界口径（`t1b3_pop.py`）

判据与卡面一致：相邻 10 ms 窗口能量跳变 > 20 dB 记一次爆音；换轨边界只认"彼此相隔 20±0.7 s 的静音缝"（C 端 20 s 源文件循环），半径 ±0.5 s。

```
source_seams_s [10.42, 30.49, 50.58]
seam_silence_ms 210.0
pops_total 6
pops_at_source_seam 6
pops_excluding_source_seam 0
```

- 三道缝间隔 20.07 s、20.09 s，与源文件 20 s 循环完全对上；每道缝两个边（掉下去、回上来）各算一次，共 6 次。
- **排除 ±0.5 s 后 0 次，判据 <3 通过。**
- 源端换轨这 6 次单独报数，不计入判据。

## 三、对照组（说明爆音到底从哪来）

| 录音 | 场景 | 总爆音 | 换轨缝上 | 排除换轨 |
| --- | --- | --- | --- | --- |
| `T1b2-v3-loopback-60s.wav` | 0.3-06b 生产档（trim 因预算截断而恒为 0） | 29 | 13 | **16**（全在录音 0–5.3 s 与 10.08/10.11 s 的掉点处，对应 buf 峰值 205/210 + stall=1 的窗口） |
| `T1b3-xfade-60s.wav` | 0.3-06c 交叉淡化 + 压力档 trim（high=90/20 ms·s⁻¹） | 16 | 6 | 10（掉点缝 17.36/57.64 s 等） |
| `T1b3-raw-60s.wav` | 0.3-06c 裸删 + 压力档 trim | 17 | 13 | 4 |
| `T1b3-v3p-60s.wav` | **0.3-06c 生产档（本轮 V3'）** | **6** | **6** | **0** |

压力档把水位压到 75 ms 附近后 `buf` 最小值频繁到 0（欠载），爆音主要出在那儿；生产档 buf 稳在 114–130 ms，除源换轨外干净。裸删与交叉淡化在现场这个判据下分不出高低（10 ms 能量窗看不见单点台阶），所以交叉淡化的效果另用 `t1b3_cutfade.py` 的确定性对比证明：

```
削 48 帧:  raw max_step 0.965 -> crossfade 0.086（纯正弦自然步进 0.086）
削 240 帧: raw 1.037 -> 0.102
削 480 帧: raw 0.501 -> 0.086
削 960 帧: raw 1.037 -> 0.111
```

## 四、判定

V3' 通过：排除源换轨边界后爆音 0 次；FFT 峰值 660 Hz、逐段全 660 Hz、无源外固定音调；信号全程连续（无非静音窗，最长静音 92.3 ms 即换轨缝）。
