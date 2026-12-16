# T1b3 / 压测档 trim 证据（0.3-06d）

构建：`smcore.exe` 1,230,336 B / sha256 前缀 `F8E9430E9BAF`（0.3-06d）
档位：`SML_AUDIO_TRIM_TEST=1`（high=90 ms / target=75 ms / rate 960 samples·s⁻¹ = 20 ms·s⁻¹），裸删关闭（`SML_AUDIO_TRIM_RAW` 未设）
拓扑：C = PC-20260803HECV（ZeroTier 192.168.192.6）→ A = FROSTIX，1080p60，Opus 512 kbps，源为 C 端 660 Hz 20 s 循环
会话：`smcore.exe --host 192.168.192.6 --appid 1191261554 --fps 60 --init-stress 1 --seconds 170`（20:37:48 起）

## 数字

- `AUDIO: trim stress mode enabled（high=90 ms, target=75 ms, rate=960 samples/s, raw=0）` 一行确认档位生效。
- 170 s 内 `AUDIO: trim` **36 条**；窗口 `trim=` 依次 73 / 73 / 0 / 89 ms，buf 峰值在 98–198 ms 之间来回，回落清晰 —— 说明"破水位就削、削完往下走"这条路在高频触发下也没卡住。
- 同一窗口 `realigns` 累计到 102/123/156，`lost` 40–83、`plc` 85–172：这一轮**同时被 A 侧 WLAN 掉包打中**（见 `T1b3-ping5min.log`：5 分钟 300 ping 丢 17、最大 740 ms），所以这组数字只能当"trim 高频工作"的证据，不能当稳态水位结论。

## 录音（`T1b3-v1c-trimstress.wav`，55 s）

- RMS −26.0 dBFS、静音比 **38.9%**、最长静音 2.25 s、`breakpoints_gt6dB` 199 —— 掉点污染明显。
- 只能取"确实在出声"的样本量台阶：max_step **0.0547**（相对幅度；正弦 660 Hz 自然步进 0.0864），超过 0.15 的 **0 次**。即这 36 次削采样期间，出声部分没有留下能量台阶。
- 整段不可用于换轨缝分析：静音缝不具备 20 s 周期，属于链路掉点而非源循环。

## 判定

- 压力档 trim 机制：**工作正常、高频触发、会回落**（本条不当作生产水位结论）。
- 接缝台阶：本录音只能算"侧证"（非静音段 0 次越阈值）；确定性对照与生产档干净录音在 `docs/0.3-06d-realigns出口与V1复测.md` 第二节。
- 待补：链路干净时录一段"确知包含 trim"的 60 s，直接量接缝台阶。
