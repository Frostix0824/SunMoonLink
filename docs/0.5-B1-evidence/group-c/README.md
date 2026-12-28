# 组C · 内容哈希 + 转换帧存图 + 呈现帧回读（I 控制端 → A 被控端）

## 结论：**通过**（三段分开判：解码有内容、转换有内容、呈现有内容）

三样证据齐全：哈希行、`conv_0/1/2.bmp`、`back_*.bmp`。分开判：

| 段 | 判据 | 读数 | 判定 |
| --- | --- | --- | --- |
| 解码出来的画面 | `SML_HASH_FRAMES=1` 的 `画面重复` 行 | `122/122`、`243/243`、`363/363`、`483/483`、`603/603`、`723/723` 全是 `100.0%（同一张解码图送了两遍）`（core L183/215/249/280/314/359） | **不是全黑帧**。这是静态桌面（A 机被控端桌面不动），相邻帧本就应当量化相同，100% 重复是"静态桌面"的正常结果，不是"黑帧哈希恒 0"。若解码出的是黑帧，下面的 conv 图会全黑，实测不是 |
| 转换出来的帧 | `SML_DUMP_CONV` 的 `conv_0/1/2.bmp`（全 1920×1080，各 8,294,454 B） | `conv_0 meanL=37.6 sdL=22.2 nearBlack=4% veryBlack=0%`、`conv_1 meanL=37.6 sdL=22.3 nearBlack=4%`、`conv_2 meanL=37.7 sdL=22.3 nearBlack=4%` | **有内容，不是全黑** |
| 呈现到屏的帧 | `--dump-back` 的 `back_*.bmp`（25 张，1920×1080，各 8,294,454 B） | `back_001 meanL=0 sdL=0 nearBlack=100% veryBlack=100%`；`back_002` 起全部 `meanL=37.6~37.7 sdL=22 nearBlack=4% veryBlack=0%`（含 118-128、238-248、359 各段） | **只有第 1 帧全黑，第 2 帧起都有内容**。core 自己的回读日志同口径：`[1.070] dump[backbuffer] 1920x1080: luma mean=0.0 min=0 max=0`、`[1.090] ... luma mean=36.7 min=1 max=255`、之后一路 `mean=36.9` |

三段的共同结论：**解码 → 转换 → 呈现 这条链每一段都有非黑内容**，唯一的黑帧是 `back_001`（第一帧，符合 flip-discard 交换链起始空帧的时序，不是"整场黑"）。

## 本组日志读数（app 内直接跑的那一场，本地 14:51:17 冷启动）

| 项 | 读数 |
| --- | --- |
| 协商结果 | `CODEC order try=av1 host_support=no -> next=hevc` / `try=hevc ... -> selected=hevc`；`1920x1080@60 10000 kbps`，上限 `6988 kbps` |
| stream mode | `[0.846] I stream mode: hevc 1920x1080 (pool 1920x1088), d3d11va (NV12, zero-copy)`（L113）；`DECODER selected=d3d11va hw=1`（L115） |
| hw frames context | `[0.917] I hw frames context: 1920x1152, sw_format=nv12, is NOT our pool`（L150）；SRV 行给 `array=28` |
| SRV 失败 | `[0.998] W CreateShaderResourceView(mode=0 plane=0 slice=27 first=54 fmt=103) failed: 0x80070057 (E_INVALIDARG) [tex 1920x1152 array=28 bind=0x208]`（L153）；`mode=1 ... fmt=61` 同（L154） |
| frame path | `[1.009] I video processor conversion ready: NV12 1920x1080 -> BGRA (video engine, no CPU copy)`（L156） |
| VSTAT（末行） | `recv=358 req=6988 err=0 gap=53 ses=1 host=8.5/8.5/8.5 dec=0.4/0.8/1.4 q=1.0/1.9/8.3 收到=728 解码=726 显示=726 队列峰值=1 帧率=24.2 分辨率=1920x1080`（L363） |
| 画面 | 不黑。窗口 `meanL=72.0 sdL=46.2`、全屏 `meanL=40.5 sdL=25.4`、退全屏 `meanL=70.8 sdL=45.6` |

## 文件

```
c1_窗口_20261227.png / c1_全屏_20261227.png / c1_退全屏_20261227.png
c1_app.log / c1_core-tab1.log
conv_0.png（该截图含敏感信息，已移除） / conv_1.png（该截图含敏感信息，已移除） / conv_2.png（该截图含敏感信息，已移除）（conv_0/1/2.bmp 的无损转换）
dumpback\back_001..002 / 118..128 / 238..248 / 359 的 .png 共 25 张
dumpback\core_stdout.log（含 core 自己的 luma 回读行）/ core_stderr.log（0 B）
```

**BMP 原件未入库**：`conv_0/1/2.bmp` 与 25 张 `back_*.bmp`（各 8,294,454 B，1920×1080 32 位，合计约 232 MB）按仓库既有规则 `.gitignore:103-104`（"docs 下取证用的 8MB 级裸 BMP 帧只留本机，不入库"）留在本机，入库的是同名无损 PNG。原件路径：
- 控制端 I 机（TC572）：`C:\Users\L\sml05b1\group-c\conv_0/1/2.bmp`、`C:\Users\L\sml05b1\group-c\dumpback\back_*.bmp`（HTTP 取证服务 `http://192.0.2.21:8899/group-c/`）
- 本仓工作副本（FROSTIX）：`D:\dev\SunMoonLink\docs\0.5-B1-evidence\group-c\`、`…\group-c\dumpback\`（文件仍在，只是被 ignore）

要把原件也入库，在仓库根执行一条即可：`git add -f docs/0.5-B1-evidence/group-c`（约 +232 MB，需同步把 `.gitignore` 例外写清；提交后按既有"不改写历史"口径不可回退，故本卡默认不入库，等回话）。


## 与卡面的偏离（重要，如实记账）

1. **`conv` 图和哈希来自 app 内跑的真实串流**（I → A 冷启动首场，`SML_HASH_FRAMES=1` + `SML_DUMP_CONV`），这部分完全按卡面。
2. **`back_*.bmp` 不是 app 内跑出来的**：`--dump-back` 只能由 core argv 传入，而 `main\index.js` 的挂载参数是写死列表，不透传 `--dump-back`；asar 内可注入的环境变量里也没有能带 `--dump-back` 的。因此这一臂改成**"core 独立运行 + 自建宿主窗口"**：同机同主机（A 机 192.0.2.22）、同样 `d3d11va` 零拷贝 + 视频处理器兜底、`--dump-back` 直传，跑 26 秒收到约 636 帧，落 25 张 back bmp。它证明的是"同样这条渲染链下，呈现回读有内容"，**不是**"客户端进程冷启动首场"的完整流水。
3. 每 60 帧一次的 back 采样点由 core 固定（`presented≤2`、118-128、238-248、359），所以文件名不是连续的。
