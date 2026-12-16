# 0.3-06 证据目录说明

测试形态：本机回环。A 机（同一台机器）跑 `sunshine` 服务当被控端，客户端用 `smcore.exe --host 127.0.0.1 --appid 1191261554 --init-stress 1 --seconds N`（缺 `--child-of` 时必须带 `--init-stress`）。每次串流前先用 `smcore --cancel` 释放主机上一次应用，否则 `/launch` 会不回会话。

| 文件 | 对应项 | 内容要点 |
| --- | --- | --- |
| `V1-audio-run.log` | V1 / V3（开） | 60 s 开音频 + 播放 `tone.wav`（660 Hz 颤音）。5 个 ASTAT 窗口全部 `recv=512 pkt=2000 lost=0 plc=0 dec=2000 buf≈45–70 ms`，同期 VSTAT `帧率=59.9–60.0`、`dec=0.1/0.1/0.2` |
| `V1-host-window.log` | V1 主机侧 | 12:46:53 主机 `RTSP SETUP streamid=audio` → `CLIENT CONNECTED` → `Audio capture initialized` → `Opus initialized: 48 kHz, 2 channels, 512 kbps (total), LOWDELAY` |
| `V2-noaudio.log` | V2 客户端侧 | `--no-audio` 22 s：无 `AUDIO device`、无 `ASTAT`、`Audio stream disabled for this session`、`Stopping audio stream... done`、VSTAT 仍 `帧率=60.0–60.1` |
| `V2-host-window.log` | V2 主机侧 | 12:45:40 主机 `Opus initialized: ... 96 kbps (total)`：**主机仍会编码**（本卡未解项） |
| `V3-audio-off.log` | V3（关） | 60 s `--no-audio`：`帧率=60.1/59.9/60.0/60.0`，`dec=0.1/0.1/0.2`，无音频行 |
| `V4-cutoff.log` | V4 断流 | 串流中停 `SunshineService`：客户端 exit=0、`ml: Stopping audio stream... done`、无残留进程；断前 ASTAT 正常、断后两窗 `recv=0` |
| `V4-restart.log` | V4 重启 | 服务重启后 15 s 串流：`AUDIO device` 重新打开，`ASTAT recv=0 ...`（无声音输入时的基线），无历史统计遗留 |
| `V5-ui-audio-panel.png` | V5 文案（历史记录，已被 T2 取代） | 设置 → 音频 面板：标题仍标「(部分功能)」，副标题「声音输出与音质…下面四项暂不生效（下一刀）」；说明句已是「声音已经能在本机播放…可用 --no-audio 关掉」；「音质」三档（高/中/低）标「暂不生效（下一刀）」；全页无「当前无效」字样。渲染方式：Edge headless + `--virtual-time-budget` 直接渲染 `app/index.html`（dev 版受单实例锁限制无法启动），脚本自动点进设置-音频页 |
| `tone.wav` | 测试音 | 660 Hz + `tremolo f=1.5 d=0.9`，30 s，48 kHz/2 ch，5,760,078 B |
| `V1-audio-tone.log` / `V1-audio-tone2.log` | 中间记录 | 早期两次带音跑（第二次修完中文设备名打印），保留作对照 |

补充说明：

- 主机日志原始位置 `C:\Program Files\SunMoonLink\config\sunshine.log`（服务模式，按 100 MB 轮转；`V1/V2-host-window.log` 是从 `sunshine.log.1` 按分钟窗口截取的片段）。
- 本机回环下，主机只在系统真的有声音时才产生音频包：不放音的窗口 `ASTAT recv=0`，客户端收尾会打 `No audio traffic was ever received from the host!`。这不是 bug。
- 断流测试原用"停主机服务"；物理断网（禁用承载串流的网卡）另见下方补测 T3。

## 补测（2026-12-16，跨机 + 装机版）

跨机拓扑：C = `PC-20260803HECV`（RX 5700，SunshineService）当被控，A = `FROSTIX` 当主控，ZeroTier `192.168.192.6 ↔ 192.168.192.2`。首次跨机需在主机本机 `POST 127.0.0.1:47990/api/pin`（带 `X-CSRF-Token`）批准 PIN。

| 文件 | 对应项 | 内容要点 |
| --- | --- | --- |
| `T1-audio-hear.md` | T1 | 跨机 C→A 60 s：主机 `Opus initialized ... 512 kbps (total), LOWDELAY`；客户端 ASTAT `328→512/512/512/512`、`pkt≈2000 lost=0 plc=0 dec≈pkt`、`buf` 峰值 120 ms；人耳结论待听者给出；反向 A→C 因主机管理面口令未知 + C 无听者未做 |
| `T1-C-to-A.log` | T1 原始日志 | 跨机 60 s 全量输出（AUDIO device / ASTAT / VSTAT / 冻结诊断） |
| `T2-audio-panel-installed.png` | T2 / 取代 V5 截图 | 真实安装版 App（`C:\Program Files\SunMoonLink\SunMoonLink.exe`，0.3.0）设置→音频：全页无「当前无效」，声音输出写"已能播"，四设备项与音质三档标「暂不生效（下一刀）」；经 Electron `--remote-debugging-port` + CDP 截图，非浏览器渲染 |
| `T3-cable-pull.txt` | T3 | 禁用 ZeroTier 网卡 25 s 模拟拔线：不崩、音频三窗 `recv=0`、`Cleaning up audio stream... done`、无残留进程；恢复网卡后 20 s 重连 60.4/59.6 fps |
| `T3-cable-pull.log` / `T3-reconnect.log` | T3 原始日志 | 断网那轮 90 s 全量 + 恢复后 20 s |

**T4（recv 首窗偏低 337/328 vs 512）**：归因为统计口径——`g_winStartMs` 在 `AudioInit()` 起算，首窗只有约 6.6 s 真有包，`512 × 6.6/10 ≈ 338`，与实测吻合；`lost=0 plc=0 dec=pkt` 说明非丢包、非重采样。详见 `docs/0.3-06-音频通路.md` 第八节。

**T5（--no-audio 时主机仍 96 kbps 采集）**：不修，已写入 `docs/0.3-06-音频通路.md` 第九节"已知限制"第 1 条。

## T1b 补测（2026-12-16，输出端回环 + 10 分钟长跑）

| 文件 | 对应项 | 内容要点 |
| --- | --- | --- |
| `T1b-loopback-10s.wav` | B1 录音 | A 侧默认输出设备（`解码耳放音响(黑) ... CX31993`）的 WASAPI loopback，10.000 s，48 kHz/2 ch/16-bit，1,920,044 B |
| `T1b-loopback.md` | B1 指标 | RMS −22.96 dBFS、峰值 −19.94 dBFS、静音段 0.67 %、最长静音 0 ms、100 个 100 ms 窗全非静音、断点 0、FFT 峰值 660.0 Hz（与源一致）；明确标注为"信号存在性证据，不是人耳结论" |
| `T1b-buf-longrun.txt` | B2 | 60 个 10 s 窗表 + drops 原文 + 汇总；buf 峰值 190 ms、5 窗贴 180+、drops=1440/480（2 次 realign）；并记录 drops 之后 dec=0（解码停摆）的缺陷 |
| `T1b-buf-longrun.log` | B2 原始日志 | 10 分钟（**--seconds 600**）全量输出 |
| `T1b-stream60.log` | B2 对照 | 同日 75 s 干净复跑：dec=1998–2004、buf avg 79–105、无 drops |

## 0.3-06b（解码停摆 + 缓冲漂移修复后复测，2026-12-16）

构建：`smcore.exe` 1,228,800 B / sha256 `6367d112def1`；host 与 manifest 未动。

| 项 | 文件 | 结论 |
| --- | --- | --- |
| V1 10 分钟长跑 | `T1b2-v1-10min.txt`（横表）、`T1b2-v1c-10min.log`（原始） | 过：drops=0、无 ring overflow、dec≈pkt（−0.069%）、stall=0 reopen=0、buf 均值 75–125 ms（峰值 140）不触 200 |
| V1 对照（链路劣化轮） | `T1b2-v1-10min.log` | 中途 recv 掉到 256–408 kbps、lost 30–75/窗，触发 26 次 realign；后半段恢复后一切正常，说明 A4 的 realign 是"劣化时按设计动作"，不是新缺陷 |
| V2 停摆自恢复 | `T1b2-v2-stall.md`、`T1b2-v2-stall.log`、`T1b2-v2-loopback-40s.wav` | 过：注入 3 s 后出现 `stall detected … flushing/reopening` → `decoder reopened` → `dec resumed`；dec 1402/2002 → 2000/2000；录音频谱纯度 23622→693→23622 |
| V3 60 s 回环 | `T1b2-v3-loopback.md`、`T1b2-v3-loopback-60s.wav`、`T1b2-v3d-run.log` | 部分：FFT 峰值 660.0 Hz、逐段全 660 Hz、无假音；爆音 29 次未达 <3，全部可归到 C 端源文件 20 s 循环换轨与录音起手抖动 |
| V4 视频不受影响 | 同 V1 日志的 VSTAT | 过：帧率均值 56.16 vs 基线 57.68（差 1.52）；dec avg 段 0.34 ms vs 基线 0.358 ms |
| V5 文档 | `docs/0.3-06b-音频稳定性.md` | 已写：「为什么不用加大缓冲解决漂移」、目标水位、削峰速率、stall 阈值、400 ms 兜底上限的理由 |

## 0.3-06c（削采样交叉淡化，V3 重测）

构建：`smcore.exe` 1,230,336 B / sha256 `F0B2E30C09DF`；host 与 manifest 未动，未出包。

| 项 | 文件 | 结论 |
| --- | --- | --- |
| V1 10 分钟长跑 | `T1b3-v1d-10min.txt`（逐窗表）、`T1b3-v1d-10min.log` | 过：64 窗 lost=0 plc=0、drops=0、stall=0、reopen=0、dec≡pkt（0.000%）、buf 均值 113.6（峰值 140 不触 200）；trim=0（本轮 buf 未破 150，无需削） |
| V1 对照（A 侧掉链路的轮次） | `T1b3-v1c-10min.log` | 前 410 s 全绿，随后 WLAN 掉链路：lost 35–106/窗、`Network dropped audio data`、`Waiting for IDR frame`；A2/A4 按设计自愈 —— 属网络事件，不是音频通路 |
| V3' 60 s 回环 | `T1b3-v3p-loopback.md`、`T1b3-v3p-60s.wav`、`T1b3-v3p-run.log` | 过：总爆音 6 次全在源换轨 3 道缝，排除 ±0.5 s 后 0 次；FFT 660 Hz、逐段全 660 Hz |
| C1 A/B（压力档 trim） | `T1b3-xfade-60s.wav`（交叉淡化）、`T1b3-raw-60s.wav`（裸删）、`T1b3-trim-xfade.log`、`T1b3-trim-raw.log` | 现场判据分不出（16 vs 17，爆音被欠载主导）；交叉淡化有效性由 `t1b3_cutfade.py` 的 max_step 证明（裸删 1.037 → 交叉淡化 0.086–0.111） |
| V4' 视频 | 同 V1 日志 VSTAT | 帧率均值 59.94 vs 基线 57.68；dec 三段 0.308 ms vs 基线 0.358 ms，未恶化 |

## 0.3-06d（realigns 出口 + 压测证据 + 欠载口径）

构建：`smcore.exe` 1,230,336 B / sha256 `F8E9430E9BAF`；只改统计输出一行，未出包。

| 项 | 文件 | 结论 |
| --- | --- | --- |
| D1 realigns 出口 | `T1b3-v1f-10min.txt`、`T1b3-v1f-10min.log` | ASTAT 主行新增 `realigns=<本窗>/<累计>`；最佳轮 64 窗累计 1（仅首窗启动一次） |
| V1' 最佳轮 | 同上 | drops=0、realigns=1、buf 均值 133.9/峰 155、dec 偏差合计 0.066%、stall=1（单包丢失触发 flush 后恢复）、reopen=0 |
| D2 压测档 | `T1b3-v1c-trimstress.md/.log/.wav` | high=90 档 170 s 内 36 次 trim，buf 98–198 来回；录音被掉点污染，只作侧证 |
| D3 buf 触 0 归因 | `T1b3-v1f-10min.txt` + 文档第三节 | 三类：首窗预填充、掉链路同窗 realigns 暴涨、采样点空档（realigns=0） |
| V3'（新构建） | `T1b3-v1e-60s.wav` | 6 次爆音全在 3 道源换轨缝（12.26/32.35/52.45），排除后 0；FFT 660 Hz 全 12 段；排除换轨后 max_step 0.0865 = 正弦自然斜率 |
| 链路证据 | `T1b3-ping5min.log` | 5 分钟 300 ping 丢 17（5%）、最大 740 ms，成簇掉包 |
