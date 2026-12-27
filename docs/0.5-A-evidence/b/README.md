# b 项 ·「主机不支持所选编码」时客户端到底怎么走

基线同 a 项。实测路径与卡面有一处偏离，先写在前面。

## 与卡面的偏离（必须记账）

卡面 b3 要求"用 I 机（Intel 核显，无 AV1）被控 + A 机控制"。**A 机当控制端出不了退出码 24**：
`main\index.js:2833-2846` 在 `config.av1_decode_unsupported === true` 时会把显式 AV1 **改写成 h264**
（`codec = 'h264'; codecNote = '本机不支持 AV1 解码，已改用 H.264'`），`--codec av1` 根本发不出去。
A 机（RX 5700）的该字段为 true，所以卡面那组组合在客户端预检就被改掉了，测不到 24。
改用 **FROSTIX（192.0.2.2，RTX 4060，`av1_decode_unsupported=false`）当控制端**，被控端仍是 **TC572（192.0.2.21，Intel UHD 730，codecModes=0x180301，无 AV1）**。

## b1 静态：strict 分支的触发条件（逐条）

1. **必须带 `--codec` 且不带 `--codec-order`**：`main\index.js:2831-2832`（"带上 --codec 就不许再带 --codec-order"）→ `smcore_main.cpp` 里 `g_codecExplicit` 为真。
2. core 侧 `core\src\smcore_main.cpp:3505-3520`：
   - 3508-3510 按请求家族查 `<si.codecModes>` 对应位（`HOST_AV1` / `HOST_HEVC` / `HOST_H264`）；
   - 3511-3518 不支持就打印 `CODEC strict fail=<名> host_support=no (codecModes=0x…)` + `终止会话：--codec … 是显式指定的编码，主机没报这个家族，不许换成别的编码（退出码 24）`，然后 `return 24`。
   - 3501-3504 的注释把口径写死了："**不降级、不重试、不换码率**"。
3. 退出码 24 在客户端：
   - `main\index.js:729` 映射 `24 → codec_unsupported`；
   - `748-758` 从 core 日志里抠编码名；
   - `1760-1767` 走 `terminalReconnectFailure`（**终态，不自动重连**）；
   - 界面文案：`主机不支持所选编码 <名>，会话已终止（不会自动换成别的编码）`。
4. 自动档（`codecOrder`）走另一支：`smcore_main.cpp:3521-3545`，逐个 cands 查位，**3533 行 `h264` 恒 `hostOk=true`**（主机没报 H264 位也不会被跳过）；3544-3547 候选全空时兜底仍请求 h264。

## b2 官方（moonlight-qt，只读副本 `D:\dev_fork\_ref\moonlight-qt`，HEAD `15b25fa`）

- **候选表初始顺序**（`app/streaming/session.cpp:763-773`）：AV1 10bit 4:4:4 → AV1 Main10 → H265 REXT10 4:4:4 → H265 Main10 → AV1 4:4:4 8bit → AV1 Main8 → H265 REXT8 4:4:4 → H265 → H264 4:4:4 → H264。即**优先级是写死的 append 顺序**，AV1 最高、H264 最低。
- **按主机能力过滤**：`maskByServerCodecModes(m_Computer->serverCodecModeSupport & …)` + `removeByMask(...)`，出现于 1022、1118、1126、1144、1166、1173、1178（`VideoFormat` 容器方法在 `app/streaming/session.h`）。
- **显式强制编码但主机不支持时 —— 不终止，而是警告 + 移除该家族后继续**：
  - AV1：`1022-1030`，`emitLaunchWarning("Your host software or GPU doesn't support encoding AV1.")` 然后 `removeByMask(VIDEO_FORMAT_MASK_AV1)`；
  - HEVC：`1054-1060` 同构（"Your host PC doesn't support encoding HEVC."）；
  - H.264：`1085` 起（"Your client GPU doesn't support H.264 decoding." 属客户端侧）。
- **候选被清空的兜底**：`1241-1244` `m_SupportedVideoFormats.append(VIDEO_FORMAT_H264)`（注释意思：实在没得选，还是请求 H.264 让主机协商）。
- **最终选定**：取 `front()`（约 `975`），即优先级最高的那个。
- **通用告警**：`1101` `Your host PC and client PC don't support the same video codecs.`
- 主机侧对应字段：Sunshine `src\nvhttp.cpp:590` `tree.put("root.ServerCodecModeSupport", codec_mode_flags)`；主机在 RTSP 阶段拒绝非法编码时回 `No mutually supported video codec found`（口径参考 `core\src\smcore_main.cpp:3482-3484` 的实测注释）。

**口径差异一句话**：官方是"**警告一次 + 移除该家族 + 继续用剩下的候选（实在没有就 H264 兜底）**"，我们是"**显式档位主机不支持就退出码 24 终止，绝不换编码**"。

## b3 实测

### 组甲：显式 AV1（`--codec av1`，无 `--codec-order`）→ 退出码 24

日志 `FROSTIX显式AV1_连TC572_core-tab1-20261227_20261227-135209.log`：
```
17:   主机         : TC572 (appversion=7.1.431.-1, GfeVersion=3.23.0.74, codecModes=0x180301)
23: CODEC strict fail=av1 host_support=no (codecModes=0x180301)
24:   终止会话：--codec av1 是显式指定的编码，主机没报这个家族，不许换成别的编码（退出码 24）
```
主进程日志 `FROSTIX显式AV1_连TC572_app-20261227_20261227-135209.log`：
```
render:mount 退出 key=tab1 code=24
编码不被主机支持 key=tab1 codec=av1 code=24
自动重连终态 key=tab1 reason=codec_unsupported message=主机不支持所选编码 AV1，会话已终止（不会自动换成别的编码）
```
**没有自动重连**：从 mount 到终态 55 秒内只有一次 `render:mount`，没有第二次 mount、没有 `reconnect` / `retry` 行 —— 停在终态不自起重来。
界面终态截图：`FROSTIX显式AV1_连TC572_界面终态_20261227-135321.png`（窗口底部 toast 即上述文案）；连上瞬间画面：`FROSTIX显式AV1_连TC572_画面_20261227-135209.png`。

### 组乙：自动顺序（`codecOrder = av1,hevc,h264`）→ 退下一个

日志 `FROSTIX自动顺序_连TC572_core-tab1-20261227_20261227-135340.log`：
```
2:   格式顺序     : av1,hevc,h264（先试谁；主机不支持就退下一个并写 CODEC 行）
18:   主机         : TC572 (appversion=7.1.431.-1, GfeVersion=3.23.0.74, codecModes=0x180301)
24: CODEC order try=av1 host_support=no (codecModes=0x180301) -> next=hevc
25: CODEC order try=hevc host_support=yes -> selected=hevc (codecModes=0x180301)
26: CODEC request=hevc order=av1,hevc,h264（主机最终用哪种看 SDP 协商）
```
即自动档确实"退下一个"。
组乙后续 mount 以 `code=3`（`host_no_app`）结束 —— TC572 的 Sunshine 没配应用列表，与编码无关，不作为本条判据。画面截图 `FROSTIX自动顺序_连TC572_画面_20261227-135340.png`。

### 附带发现（写进 d 项备注）

同一台 A 机在不同时刻 `codecModes` 报过 `0x301`（无 AV1）与 `0x1f0301`（带 AV1），随显卡/VDD 状态变化 —— **任何"按 codecModes 恒定位掩码做置灰/决策"的方案都要接受这个字段会变**，不能在客户端缓存一次当永久事实。

## b4 二选一对比（只给依据，不选边）

### 甲：显式档主机不支持时自动退下一档 + 提示一次

- **改动点**：`core\src\smcore_main.cpp:3511-3518` 把 `return 24` 换成"打一条降级日志 + 挑一个主机支持的家族继续"；`main\index.js:729/748-758/1760-1767` 的 24→终态链路改为"降级提示"（不终态）；`index.html` 文案从"不会自动换成别的编码"改成"主机不支持 AV1，本次已改用 HEVC"。
- **用户可见行为**：选 AV1 连一台只支持 HEVC 的主机，**照样连上**，画面是 HEVC，toast 提示一次"主机不支持 AV1，已改用 HEVC"。与官方 moonlight-qt 行为一致（官方就是警告 + 移除家族 + 继续，`session.cpp:1022-1030`）。
- **风险**：① 把 0.3-06y 定下的"显式＝严格"口径直接推翻（`smcore_main.cpp:3501-3504` 那四行注释要一起改，否则注释与代码打架）；② 用户以为自己选了 AV1、实际跑 HEVC，若不做显式提示就变成"静默换编码"，比现在更糟；③ 若主机报了位但 RTSP 阶段又拒绝（`No mutually supported video codec found`），会从"编码不支持"变成"协商失败"，错误分类要重做。

### 乙：设置页把主机不支持的档位置灰、默认走 auto 顺序

- **改动点**：`app\index.html:2616` 编码格式那行（`seg('codecMode',['自动','AV1','HEVC','H.264'],…)`）按**当前所选设备 `/serverinfo` 的 `codecModes` 位**（Sunshine `src\nvhttp.cpp:590` 的 `ServerCodecModeSupport`；客户端在 `main\host\index.js:272 displayStatus` 现读那一路拿）置灰不可选；`codecMode` 显式档保留但灰掉；`main\index.js:2808-2854` 的 strict 路径不动（置灰后用户在界面上选不出会被 24 的组合）。
- **用户可见行为**：连一台无 AV1 的主机时，设置页里 AV1 是灰的、点不动，默认是"自动（按顺序试）"，不会再撞 24。
- **风险**：① **codecModes 会变**（本轮实测同一台 A 机在 `0x301` 与 `0x1f0301` 之间变过），拿一次探测结果永久置灰会误灰；② 设备离线 / 探测不到时**不许默默置灰把档位藏掉**——必须保持可选并给出"未探测到，按未置灰处理"（同 `index.html:2601` 现有注释"探测不到就保持不置灰"的口径）；③ 置灰只挡界面，命令行/老配置里已有的显式档仍会撞 24，strict 分支还得留着兜底。

### 两案的共同前提（不管选哪个）

- 置灰/决策的依据字段只能是 `/serverinfo` 的 `codecModes` 位（`nvhttp.cpp:590`），不能用"本机解码能力"（`av1_decode_unsupported` 是**控制端解码**能力，不是被控端编码能力，两者混淆就会出现"我这儿能解所以要求对方能编"的错）。
- 探测不到就不置灰、不拦截，保持请求发出，让主机 RTSP 阶段去拒（错误信息更准）。

## 三态结论

**b 项：通过。**
甲/乙两案改动点、用户可见行为、风险写全；官方行为引到 moonlight-qt 具体文件行（`session.cpp:763-773 / 1022-1030 / 1054-1060 / 1241-1244`，HEAD `15b25fa`）；24 退出的 core 日志 + 主进程日志 + 界面文案截图齐，且证明无自动重连。
（偏离：控制端用 FROSTIX 而非卡面所写的 A 机，原因见文首。）
