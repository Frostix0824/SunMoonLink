# f2 补验读数（0.4.1 补验卡第 3 节：f 项重跑）

时间 2026-12-27，被控端 FROSTIX（安装版 0.4.1，sunshine.exe 136beb6a），控制端 TC572（smcore 0.4.0-beta.1）。
本机当前原默认播放设备 = `扬声器 (6- CX31993 384Khz HIFI AUDIO)`；虚拟扬声器 = `Sunshine音响 (Steam Streaming Speakers)`。
数据来源全部为本轮实跑（`f2\` 目录）加 0.4-D 原文对照（只作对照，不作本轮读数）。

## 1. 界面（安装版 SunMoonLink.exe，CDP 真实点击/输入）

- 初始态 `f2-panel-initial.json/.png`：静音开关 class=`switch on`；音量 range/num=100；声道：立体声 on 可用，5.1 与 7.1 `disabled=true`，title=「本机默认播放设备当前输出 2 声道，不支持 5.1」（7.1 为 …不支持 7.1）。
- 点开关 → 音量输入 50：`f2-panel-after-change.png`，muteCls=`switch`（无 on）、range/num=50；%APPDATA%\SunMoonLink\config.json 落盘 `"muteHost": false, "vol": 50`（`f2-config-after-change-excerpt.txt`）。
- 杀进程后重启再进 设置→音频（`f2-panel-after-restart.json/.png`）：muteCls=`switch `（保持关闭）、range/num=50（保持）；以 eval `.click()` 尝试点 5.1 / 7.1：`clickSegAttempt` 立体声→on、5.1→空、7.1→空（置灰不可选）。
- 改回默认：mute 再点、vol 回 100 → config `"muteHost": true, "vol": 100`（`f2-config-restored-excerpt.txt`）。
- 对照 0.4-D c1/c2/c3/c4：开关 on→off→重启保持→改回、音量 100→50→保持→回 100、立体声可选、5.1/7.1 置灰与置灰文案全部一致（截图字节数亦与 0.4-D c1/c2 相同：52330 / 52305）。结论：**与 0.4 一致**。

## 2. 声道能力探测（`--audio-probe`，实际执行）

`f2-audio-probe.txt`（exit 0）：
- `AUDIOCAP probe=start sdl=2.32.75 mixCh=2`
- stereo config=0x302ca channels=2 result=ok cap=ok
- surround51 config=0x3f06ca channels=6 result=ok cap=no
- surround71 config=0x63f08ca channels=8 result=ok cap=no
- driver=wasapi

对照 0.4-D f_channels（mixCh=2，stereo ok/cap=ok，51/71 result=ok cap=no）：**与 0.4 一致**。5.1/7.1 出声在 0.4-D 即为未验证（缺多声道输出设备），本轮同样 **未验证**。

## 3. 静音 off 档（f2-1 实跑串流，`--mute-host off --volume 50`，60 s）

- 客户端日志（`tc572-client\f2-1\smcore.out.log`）：`AUDIO panel: muteHost=off localAudioPlayMode=1 volume=50% audioChannels=stereo audioConfiguration=0x302ca`；`AUDIO session volume: pid=10464 sessions=3 matched=1 SetMasterVolume=0.50 (--volume 50%)`；`AUDIO official summary: total_win=60195 recv=1632 plc=0 dec=1632 decfail=0 penddrop=0 dropwin=0 stall=0 reinit=0 pendmax=15`。
- 主机日志（`f2-1-host-log.txt`）：11:33:43.547 CLIENT CONNECTED；11:33:43.512 Audio mixer 32-bit 48000；11:33:43.516 `Audio capture format is [F32 48000 2.0]`；**无** `Virtual audio device…` / `Changed virtual audio sink format` / `The captured audio device is a virtual device` 行；11:34:24.532（主机播 440 Hz 测试音后）`Audio encryption status: enabled`；之后测试音持续期间无 `host audio unavailable`；测试音停（11:34:33.2）后 11:34:35.205 起再报 idle；11:34:43.834 CLIENT DISCONNECTED，**无** `Audio sink restore` 行（本轮未指派 sink，无需还原）。
- 默认设备：串流前/串流中（11:34:11 读）/结束后均为 扬声器 (6- CX31993 384Khz HIFI AUDIO)，未被切到 Sunshine音响。
- 客户端收包：`[audio] where=exit … first_packet_ms=41521 first_play_ms=41521 last_packet_ms=49687`，即主机测试音开播（11:34:24.5）起才出包，音停即断——音频取自物理默认设备。
- 对照 0.4-D m2（off：默认=物理扬声器；无 virtual sink 行；物理扬声器回环有声）：**与 0.4 一致**。（0.4-D 的物理环回 dBFS -15.053 本轮无环回录音工具，未复测。）

## 4. 音量 50%（f2-1 与 f2-v100 / f2-v50 实跑）

| 轮 | 命令 | 客户端日志读数 | 主机日志读数 | 回录 PCM（客户端落盘，混音前） |
|---|---|---|---|---|
| f2-1 | `--mute-host off --volume 50`（60 s） | `volume=50%`；`SetMasterVolume=0.50`；recv=1632 dec=1632 plc=0 | 物理默认设备出流，无 sink 切换 | 无 dump |
| f2-v100 | `--mute-host on --volume 100`（45 s，dump） | `muteHost=on localAudioPlayMode=0 volume=100%`；`SetMasterVolume=1.00`；recv=5753 dec=5753 plc=0 | 11:39:39.296 CLIENT CONNECTED；`Changed virtual audio sink format to [S32 48000 2.0]`；11:40:24.575 断开；restore ok elapsed_ms=55 ok parked_retry=no | pcm 11,045,760 B = 28.76 s，rms=0.210379（-13.54 dBFS），peak=0.31386，主频 440 Hz |
| f2-v50 | `--mute-host on --volume 50`（45 s，dump） | `muteHost=on localAudioPlayMode=0 volume=50%`；`SetMasterVolume=0.50`；recv=2768 dec=2768 plc=0 | 11:40:44.914 CLIENT CONNECTED；`Changed virtual audio sink format to [S32 48000 2.0]`；11:41:30.200 断开；restore ok elapsed_ms=56 ok parked_retry=no | pcm 5,314,560 B = 13.84 s，rms=0.211632（-13.49 dBFS），peak=0.30709，主频 440 Hz |

- 轮次说明：f2-v100 / f2-v50 由 TC572 `vol-run.ps1`（副本 `vol-run.ps1.txt`）拉起，带 `SML_AUDIO_DUMP` 回录；主机在会话开始后播 440 Hz 测试音（FROSTIX `play-tone.ps1`）：f2-v100 音 11:39:46.11–11:40:15.7，f2-v50 音 11:41:15.36–11:41:37.36。首轮 f2-v100 第一次拉起（11:38:03）因包装脚本参数带空格被拆坏未连上主机（无 cmd.txt/日志，不计）；改写 vol-run.ps1 后 11:39:20 重拉才是上表这轮。
- 读数解释：客户端 `SML_AUDIO_DUMP` 落盘的是「送进 SDL 队列的 PCM 原样」，在 Windows 会话音量施加之前，所以两档 RMS 差 +0.05 dB（-13.54 vs -13.49）**不能**用来判音量衰减；本轮实测到的是：面板/配置 50%、客户端 `SetMasterVolume=0.50`（与 100% 的 1.00 对应）、两档均正常出流 440 Hz（plc=0）。
- 对照 0.4-D m3 / n_vol100 vs n_vol50（SetMasterVolume=1.00 vs 0.50；端点环回 RMS 0.064889 / -23.757 dBFS vs 0.032424 / -29.783 dBFS，差 -6.026 dB）：参数层（面板 50% 落盘保持、`SetMasterVolume=0.50`）**与 0.4 一致**；**dB 衰减本轮未复测**（FROSTIX 当前无可用回环录音端点：`recmix.exe list` 只列 8 个麦克风，无「立体声混音」），0.4-D 的 -6.026 dB 读数保持原文，不冒充本轮实测。

## 5. 结论

| 项 | 是否本轮实跑 | 与 0.4-D 对照 | 结论 |
|---|---|---|---|
| 静音 off 档 | 是（f2-1） | 一致（默认=物理扬声器、无虚拟 sink 切换行、测试音起才出包、结束无 restore 行） | 一致 |
| 音量 50% | 是（f2-1 / f2-v50，另 f2-v100 对档） | 一致（面板/落盘/SetMasterVolume=0.50/两档均出流）；dB 衰减未复测 | 一致（dB 未复测） |
| 5.1 / 7.1 | 是（界面置灰 + `--audio-probe`） | 一致（置灰与文案一致、probe 51/71 result=ok cap=no）；出声未验证（0.4-D 即未验证） | 一致（出声未验证） |
| 界面点选 | 是（初始/点开关/音量 50/重启保持/改回） | 一致 | 一致 |

四项均已实跑、逐项与 0.4-D 一致，f 项按「通过」记；「5.1/7.1 出声」与「音量 50% 的端点环回 dB」两条为未验证（不拿 0.4-D 旧读数冒充本轮读数）。