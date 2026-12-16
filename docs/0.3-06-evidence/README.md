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
| `V5-ui-audio-panel.png` | V5 文案 | 设置 → 音频 面板：标题仍标「(部分功能)」，副标题「声音输出与音质…下面四项暂不生效（下一刀）」；说明句已是「声音已经能在本机播放…可用 --no-audio 关掉」；「音质」三档（高/中/低）标「暂不生效（下一刀）」；全页无「当前无效」字样。渲染方式：Edge headless + `--virtual-time-budget` 直接渲染 `app/index.html`（dev 版受单实例锁限制无法启动），脚本自动点进设置-音频页 |
| `tone.wav` | 测试音 | 660 Hz + `tremolo f=1.5 d=0.9`，30 s，48 kHz/2 ch，5,760,078 B |
| `V1-audio-tone.log` / `V1-audio-tone2.log` | 中间记录 | 早期两次带音跑（第二次修完中文设备名打印），保留作对照 |

补充说明：

- 主机日志原始位置 `C:\Program Files\SunMoonLink\config\sunshine.log`（服务模式，按 100 MB 轮转；`V1/V2-host-window.log` 是从 `sunshine.log.1` 按分钟窗口截取的片段）。
- 本机回环下，主机只在系统真的有声音时才产生音频包：不放音的窗口 `ASTAT recv=0`，客户端收尾会打 `No audio traffic was ever received from the host!`。这不是 bug。
- 断流测试用的是"停主机服务"，不是拔网线。
