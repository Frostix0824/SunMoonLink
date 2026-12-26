# f 项对照：客户端行为未变（0.4.0-beta.1），音频面板四项与 audio_sink 两档对照 0.4 验收

判据来源：0.4-D `docs/0.4-D-收尾验证/evidence/c_panel/c_readings.txt`、`f_channels/f_channels_readings.txt`；0.4-C `docs/0.4-C-官方音频补齐.md`；本轮 e 项 6 轮（`e/e-readings.md`）。

## 一、先证「客户端没动」
- 客户端仓 60373c6..a1e0b54 的 diff 只有 `package.json`（version 0.4.0-beta.1→0.4.1，buildVersion 0.4.0.1→0.4.1.1）与 `tools/host-manifest.json`（新增 release-0.4-48 条目、active 切到它），无任何 app/、src/、core/、tools/ 代码改动。
- TC572 上控制端 `smcore.exe` 是 0.4.0-beta.1 安装件（1,296,384 B，未动），本轮 e 项 6 轮 + 断流 2 轮共 8 次会话全用它。
- 本轮每轮客户端 `AUDIO panel:` 行都是 `muteHost=on localAudioPlayMode=0 volume=100% audioChannels=stereo audioConfiguration=0x302ca`，与 0.4-D m1 行一致。

## 二、逐项对照

| 项 | 0.4 验收结果（基线） | 0.4.1 本轮观察 | 结论 |
|---|---|---|---|
| 主机静音（面板开关，两态合并 muteHost / localAudioPlayMode） | 0.4-D m1：on 时物理扬声器 0 包静音、虚拟 sink 有声；m2：off 时物理扬声器有声；面板默认 on，可点、可落盘、重启保持（c1–c3） | 默认 on；e 项 8 轮会话日志均出现虚拟 sink 接管（`Changed virtual audio sink format` / 指定档 `The captured audio device is a virtual device`），客户端回录全部有声（440 Hz、约 −13 dBFS）。off 档与界面点选本轮未重跑（界面未改，沿用 0.4-D c 组读数） | **与 0.4 一致**（默认态与运行行为一致；off 档/界面点选沿用 0.4-D） |
| 音量（滑块 + 数字输入 0–100%） | 0.4-D：默认 100；设 50 落盘重启保持；m1 vs m3 回录 RMS 差 −6.026 dB ≈ 半功率（−6.02 dB） | 默认 100%，`AUDIO session volume ... SetMasterVolume=1.00 (--volume 100%)`；本轮未重跑 50% 档 | **与 0.4 一致**（默认态一致；50% 档未重跑，沿用 0.4-D） |
| 声道（立体声 / 5.1 / 7.1，置灰口径） | 0.4-D f：本机默认播放设备 mixCh=2，立体声可选，5.1/7.1 置灰并 title 说明；5.1/7.1 出声未验证（缺多声道设备） | 本轮 `audioChannels=stereo`、`audioConfiguration=0x302ca`（2 声道）；界面未改，置灰逻辑沿用 0.4-D；5.1/7.1 仍未验证 | **与 0.4 一致**（无差异；5.1/7.1 仍为未验证） |
| audio_sink **自动档**（主机配置留空） | 0.4-C：留空=跟随系统默认播放设备，主机虚拟 sink 接管默认，有声；0.4-D 全部会话用此档 | e-a1/e-a2/e-a3 三轮：主机采集 gui 挂默认（无 `virtual device` 指定行），客户端回录 440 Hz 有声（RMS −12.86/−13.48/−13.48 dBFS），结束默认回原设备 115/58/75 ms | **与 0.4 一致** |
| audio_sink **指定设备档**（`audio_sink = Steam Streaming Speakers`） | 0.4-C d：只测了不存在的设备名（`0.4C-NoSuchAudioSink`）→ 主机报找不到并按 1/2/5/10 s 重试、无音频、客户端未收首包 | e-s1/e-s2/e-s3 三轮：合法设备名实测生效（日志 `The captured audio device is a virtual device, the stream runs on it`），客户端回录 440 Hz 有声，结束默认回原设备 81/79/59 ms；断流轮 e-brk2 断流后恢复出包 | **与 0.4 口径一致，无差异；本轮补上了「合法设备名可用」的实测**（0.4-C 只测过失败路径） |
| 主机静音→虚拟 sink 行为（配置模板四键） | 0.4-C d：模板补 audio_sink / virtual_sink / stream_audio / fec_percentage 四键，留空不动行为 | 本轮安装版 sunshine.conf 四键仍在（`config-audio_sink-restored.txt`：audio_sink=、virtual_sink=、stream_audio=true、fec_percentage=20）；测试后已恢复留空 | **与 0.4 一致** |

## 三、差异与未验证
- 差异：无。客户端代码与二进制均未变；主机换件只动默认设备还原机制，e 项 8 轮音频链路表现（Opus 512 kbps、40 ms 帧、回录 440 Hz）与 0.4 验收同口径。
- 未验证（沿用 0.4-D，本轮未重跑）：主机静音 off 档回环、音量 50% 档 dB 差、5.1/7.1 出声、面板界面点选/落盘/重启保持截图。原因：界面与客户端未改，且本轮任务只验主机还原机制与两档 audio_sink 出声。
- 结论：f 项 **通过（与 0.4 一致，无差异）**；上述 4 条沿用项标注为「本轮未重跑」。