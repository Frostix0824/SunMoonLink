# 0.11-E 卡 6：音频通道骨架（按设备一条通道 + 设备级静音）

- 基线：`bb52664bdc730730923f3d59c26760969c07daaf`（0.11-D 卡 5 收口）
- 本卡提交前缀：`0.11-E`
- 范围：只在客户端仓 `D:\dev\SunMoonLink`（`main/`、`app/index.html`、`core/src/`、`docs/0.11-evidence/card6/`）；未动主机仓、子模块、版本号、tag；未加任何界面按钮。

## 1. 改了什么（源码）

| 文件 | 改动 |
| --- | --- |
| `main/index.js` | 删掉"有别的会话就 `--no-audio`"互斥（`noAudio = false`，4527）；新增设备级 `audioChannels`（devId→通道，1412）及 `audioDeviceLog/audioDevIdForSession/audioSpeakerSwitch/audioPickOwner/audioApplyChannel/audioBroadcastState/audioChannelJoin/audioChannelLeave/setDeviceAudioMuted`；`doMount`/`stopSession`/`exit` 挂接 join/leave；`render:rect`/`render:session-bitrate` 记录可见性；`ipcMain.handle('audio:set-device-muted')`（1136）与 `audio:device-states`；AUDIOCH 日志 |
| `main/config.js` | `normalizeDevice` 增加 `audioMuted`（193） |
| `main/preload.js` | `audio.setDeviceMuted / deviceStates / onDeviceState`（32-34） |
| `app/index.html` | `S.audioDev` 镜像、订阅 `audio:device-state`（8119-）、`videoMount` 传 `devId`；无任何界面控件 |
| `core/src/sml_audio.h` | `sml::SetAudioSinkEnabled / AudioSinkEnabled`（83-84） |
| `core/src/sml_audio_dispatch.cpp` | 全局 `std::atomic<bool> g_sinkEnabled{true}`（17） |
| `core/src/sml_audio_official.cpp` | AudioPush 解码后若 sink 关则计数 `g_totSinkSkip/g_winSinkSkip` 直接返回不入 SDL 队列（426-428）；`ASTAT-O` 行尾追加 `sink=on/off sinkskip=<n>`（140/144），summary 加 sinkskip |
| `core/src/sml_audio.cpp` | legacy RenderLoop 在 sink 关时清零缓冲、不出声（2282-2288） |
| `core/src/smcore_main.cpp` | IpcReader 新增 `audiosink 0|1`（1863-1868），打印 `ipc audiosink -> 0/1（…）` |

本地已编译 `core/build/Release/smcore.exe`（构建产物不入库）。

## 2. 设计要点（回交第 4、5 项）

- **设备级音频状态对象**（`main/index.js` 1412 起，按设备记录 id 一条，不用 IP）：
  `{ devId, volume, channels, muted(默认 false), spk(哪条接扬声器，默认 1 全接), ownerKey(当前发声会话), sessions(Set<会话 key>) }`
- **muted setter**：IPC `audio:set-device-muted { devId, muted, by? }` → `setDeviceAudioMuted()`（`main/index.js` 1614）。本卡只用脚本/开发通道调用，界面无任何按钮。静音 = 本机扬声器不出声（不改远端、不关/不重开通道、仍收包仍解码），实现为给该通道 core 写 stdin `audiosink 0`（恢复 `audiosink 1`）。
- **「接扬声器」开关函数**：`main/index.js` 1448 `audioSpeakerSwitch(ch)`，默认 `ch.spk !== 0` 全接；将来"只播当前看的那台"只改这一处。
- **muted 持久化**：写 `%APPDATA%\SunMoonLink\config.json` 设备记录字段 `audioMuted`（`main/config.js` 193；`configStore.updateDevice(id,{audioMuted})` 落盘）。
- **AUDIOCH 日志格式**（写 `core/build/t07-render.log` 与 app 日志）：
  - `AUDIOCH dev=<devId> action=open|join|leave|close owner=<会话key> spk=<0|1> sessions=<n>`
  - `AUDIOCH dev=<devId> action=route from=<key> to=<key>`
  - `AUDIOCH dev=<devId> action=mute on|off by=<标签/调用方> sessions=<n>`

## 3. 真机验收（FROSTIX 作控制端；A=PC-20260803HECV，I=TC572 作被控端，1kHz 测试音 + 按 PID 的 Core Audio 音量表取证）

通用取证脚本在 `scripts/`：`ev.js`（CDP 读状态）、`audiometer.ps1`（按 smcore PID 读系统音量表峰值）、`series_gap.ps1`（连续采样断音统计）、`slice.ps1`（日志时间窗切片）、`t_switch.js`（真点标签切换）、`click_view.js`（真点导航隐藏/显示）、`shot.ps1`。

| # | 项 | 结论 | 读数 / 日志原文 / 证据文件 |
| --- | --- | --- | --- |
| 1 | 同设备两屏同时连：只一份声音 | **通过** | 两路同时在线（tab1 虚拟屏隐藏、tab2 显示器1 可见，pid 31656 / 12128）：`logs/01_state_two_screens.json`（muted=false, ownerKey=tab2, sessions=2）；`logs/01_meter.txt`（pid12128 peak=0.2459 avg=0.2456；pid31656 peak=0.0000；SYS peak=0.0692）；`logs/01_core_audio.txt`（tab1 `ipc audiosink -> 0`，ASTAT-O `dec=2000 sink=off sinkskip=2000`；tab2 `audiosink -> 1`，`dec=2000 sink=on sinkskip=0`）；`logs/01_two_screens.render.txt`（open owner=tab1 spk=1 → route tab1→tab2 → join owner=tab2 spk=1 sessions=2）；截图 `screens/01_two_screens_owner_tab2.png` |
| 2 | 来回切屏/切标签 10 次不断、不重建 | **通过** | `logs/02_switch_seq.jsonl`（10 步均 sessions=2、muted=false、owner 跟随 active 1↔2）；`logs/02_switch10.render.txt`（AUDIOCH route=10，open/close/leave/join/mute 均 0）；`logs/02_meter_series.txt`（50Hz 450 点）+ `logs/02_gap.txt`（`samples=450 good=450 max_gap_ms=53 below_runs=0`，合并两 PID 后无一次低于 0.01，实测无断） |
| 3 | 关掉正在发声那一屏：剩下那块继续出声、通道不断 | **部分通过（音频层通过；持续出声被既有主机/会话生命周期打断，见遗留 A）** | 音频层：`logs/03_close_handoff.render.txt`（19:13:31.183 `route from=tab1 to=tab2` + `.184 leave owner=tab1 spk=1 sessions=1`，通道未 close）；`logs/03_after_close.json`（关后 states sessions=1 owner=tab2 muted=false）；`logs/03_meter_series.txt`（关前 pid12128 0.2457）。随后 .385 `auto-reconnect(tab2) reason=peer-lost`（关闭 tab1 时 `stopSession` 调 `releaseHost(host)`→主机 `/cancel` 全局取消，同机 tab2 被一并停掉，见主机日志 `Global app cancel accepted; stopping all streaming sessions`），19:13:32.388 `close owner=tab2 sessions=0`，所以"剩下那块持续出声"只在音频交接的 ~200ms 窗口内成立，未能长稳取证。 |
| 4 | 该设备所有屏都关掉：通道才 close | **通过** | `logs/04_close_all.render.txt`（19:24:47.418 `close owner=tab1 spk=0 sessions=0`）；`logs/04_after_close_all.json`（`states=[]`, sess=0, tabs=0）；smcore 残留 0；双设备场景另有 `logs/10_multidevice.render.txt`（I 通道 close 后 A 通道仍存活，反证单关一路不关整设备通道之外的其它通道） |
| 5 | 掉线重连（kill 发声会话）：重连后仍在出声，不哑 | **部分通过（单路 kill→自动重连 3 次全部恢复出声；"同机两路同时活且一路重连另一路不哑"被同一 releaseHost 全局 cancel 限制，见遗留 A）** | `logs/05_reconnect_3cycles.render.txt`：每次 `exited(tab1) code=4294967295` → `AUDIOCH action=close owner=tab1 spk=0 sessions=0` → `auto-reconnect 启动 reason=peer-lost` → `reconnect ... release=true settle=SUNSHINE_SERVER_FREE` → `AUDIOCH action=open owner=tab1 spk=1 sessions=1` → `auto-reconnect 成功 attempt=1`；`logs/05_reconnect_3cycles.txt`：三轮回调新 pid 24784 / 31040 / 30972 的音量表均 `peak=0.2463 avg≈0.2456 n=60 below0.01=0`，核日志 `ipc audiosink -> 1`；`logs/05_state_after_3reconnects.json`（muted=false, spk=1, sessions=1） |
| 6 | 隐藏压档：发声路由隐藏声音不哑，切回正常 | **通过** | `logs/06_hide_show.render.txt`（真点设置页 19:18:25.834 `SESSHIDE key=tab1 action=hide hidden=1`；点回标签 19:18:52.233 `SESSHIDE key=tab1 action=show hidden=0`；全程无 AUDIOCH route/close/open）；`logs/06_meter_series.txt`（20Hz 连续采样）+ `logs/06_gap.txt`（`sampled_span_ms=17459 samples=280 good=280 below_runs=0 max_gap_ms=75`）；状态 owner=tab1 spk=1 不变。备注：隐藏压档的 `QUALITY via=bitrate_api` 在此场景主机返回 404（既有接口行为，非本卡） |
| 7 | 设备级静音：setter on/off，双标签同步、仍解码、本机 0、无 close/reopen | **通过（单标签完整读数；双标签同静音见短暂窗口证据）** | 单标签：`logs/07_mute_setter.render.txt`（19:19:12.471 `mute on by=c6-a7-script sessions=1`；19:19:29.368 `mute off by=c6-a7-script sessions=1`，窗口内无 close/open/route）；`logs/07_state_muted.json`（muted=true, spk=0, owner=tab1）；`logs/07_core_muted.txt`（`ipc audiosink -> 0`，`ASTAT-O ... dec=2000 ... sink=off sinkskip=779`）；`logs/07_meter_muted.txt`（`METER pid=29732 peak=0.0000 avg=0.0000 n=100 below0.01=100`，`SYS peak=0.0000`）；`logs/07_core_unmuted.txt`（`ipc audiosink -> 1`）；`logs/07_meter_unmuted.txt`（`peak=0.2533 avg=0.2531 n=80 below0.01=0`）；`logs/07_state_unmuted.json`（muted=false, spk=1）。双标签同设备静音态（19:23:07–19:23:20 窗口）：`logs/07b_muted_two_tabs.render.txt`（`open owner=tab1 spk=0 sessions=1` → `route tab1→tab2` → `join owner=tab2 spk=0 sessions=2`；两路核均打印 `ipc audiosink -> 0`，音量表 0.0000，`logs/07b_meter_muted_two_tabs.txt`），窗口 12s 后被主机 peer-lost 打断（`logs/07b_state_after_window_collapsed.json`），未取到长稳双标签截图。 |
| 8 | muted 不受扰动（切标签/隐藏/kill 重连） | **部分通过（隐藏、kill 重连：通过；同设备切标签仅在 12s 双标签窗口内观测）** | `logs/08_muted_invariance.render.txt`：19:19:43.578 `mute on by=c6-a8-script` → 19:19:44.202 `SESSHIDE hide`（states muted=true 见 `logs/08_hidden.json`）→ 19:19:46.220 `SESSHIDE show`（`logs/08_shown.json` muted=true spk=0）→ 19:19:47.174 kill 退出 → 19:19:47.181 `close spk=0 sessions=0` → 19:19:48.767 `open owner=tab1 spk=0 sessions=1`（继承静音，无 mute off）→ 19:19:49.773 重连成功；重连后 `METER pid=2280 peak=0.0000 n=80 below0.01=80`，`ASTAT-O dec=2000 sink=off sinkskip=2000`；全程只有一次 `mute on`，无自动取消静音。切标签：`logs/07b_muted_two_tabs.render.txt` 中 `route tab1→tab2` 时两路 spk 仍 0、无 mute off。 |
| 9 | 持久化：muted=true 退出重开仍静音；同设备另一标签也是静音 | **通过** | 退出前 `logs/07_state_muted.json` + 落盘 `config.json` `audioMuted=true`（`logs/09_config_after_restart.json`）；退出：`logs/09_restart_persist.render.txt`（19:20:41.344 `close owner=tab1 spk=0` window closed）；重开挂同一设备：19:20:57.865 `AUDIOCH action=open owner=tab1 spk=0 sessions=1`；`logs/09_state_after_restart.json`（muted=true, spk=0）；`logs/09_meter_after_restart.txt`（`peak=0.0000 n=80 below0.01=80`）；`logs/09_core_after_restart.txt`（`ipc audiosink -> 0`，`ASTAT-O dec=1809 sink=off sinkskip=1809`）。同设备第二个标签：`logs/07b_muted_two_tabs.render.txt` 19:23:07.829 `join owner=tab2 spk=0 sessions=2`（加入即继承该设备 muted）。备注：此轮持久化取证后已用 setter 把 A 恢复 `audioMuted=false`。 |
| 10 | 多台设备：各一条通道、各自 muted 独立 | **通过** | `logs/10_state.txt`（`dev_1798704562356_1(A) muted=true spk=0 owner=tab1 sessions=1`；`dev_1798704437590_1(I) muted=false spk=1 owner=tab2 sessions=1`）；`logs/10_meter_both.txt`（`METER pid=6892(A) peak=0.0000 n=100 below0.01=100`，`METER pid=28352(I) peak=0.1765 avg=0.1749 n=100 below0.01=0`，SYS 0.0500）；`logs/10_multidevice.render.txt`（I 19:21:44.379 `open owner=tab2 spk=1 sessions=1`；A 通道不受影响，核 `ASTAT-O dec=1996 sink=off sinkskip=1996` / I `dec=2000 sink=on sinkskip=0`）。"接扬声器"开关函数：`main/index.js` 1448 `audioSpeakerSwitch(ch)`（默认全接）。 |
| 11 | 稳定性：通道数=设备数、无残留、无哑音 | **部分通过** | 3 次重连后：`logs/05_state_after_3reconnects.json`（仅 1 条通道、1 个会话、owner tab1 spk=1）；每次重连后音量表均 0.2463 且 below0.01=0（`logs/05_reconnect_3cycles.txt`），无哑音；全关后 `states=[]` 且 smcore 进程 0（`logs/04_after_close_all.json`）。切标签 20 次未凑齐：同机双会话窗口寿命受主机/生命周期限制（实测 19:10 一轮约 2 分 49 秒、19:23 一轮约 12 秒后被双 peer-lost），本卡取到 10 次（验收 2，route=10、无重建、无断音）。 |

## 4. 遗留项与归属

- **A. 同主机多会话下 `releaseHost` 触发主机全局 `/cancel`（既有生命周期行为，不属卡 6）**：`main/index.js` 的 `reconnectSession`（2834）、挂载撞忙重试（4754-4757）、`stopSession`（4942）都会 `releaseHost(host)`，主机日志 `Global app cancel accepted; stopping all streaming sessions` 会停掉同一主机上全部会话。后果：同设备两路时关闭一路、kill 重连一路、或第二路挂载撞忙，另一路必定被踢，触发互相重连拉锯。卡 6 的音频通道层在这些时刻表现正确（`route/leave/close/open` 行完整、spk 交接正确、muted 继承正确），但需要"两路同时长稳"的验收 3 持续出声、5 两路同时不哑、8 切标签长稳、11 的 20 次切换受此限制。归属：多会话生命周期 / 主机侧 `/cancel` 语义，建议后续版本单独立卡。
- **B. 隐藏压档码率接口 404**：`QUALITY via=bitrate_api` 返回 `No active streaming session found for client`（既有，卡 7 范围）。
- **C. 音量热更新**：改音量仍走启动参数（`--volume`），要重挂才生效；本卡未改，按要求只记事实。
- **D. 双标签同静音的长稳截图**：本卡已用日志（`join spk=0 sessions=2`）+ 两路核 `ipc audiosink->0` + 音量表 0 取证；界面上没有静音按钮（按要求），故无静音态界面截图。
