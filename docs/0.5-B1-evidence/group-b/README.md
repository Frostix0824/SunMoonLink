# 组B · 强制软件解码对照（I 控制端 → A 被控端，冷启动首场）

## 结论：**通过**

软件解码真的生效了（两处独立证据），本场**不黑**，三张截图齐全。
软件路径走 BGRA 单 slice，完全不碰 NV12 零拷贝池和视频处理器：**它也不黑** → 黑不在"硬件零拷贝 / 视频处理器"这一段（本组没有复现黑，所以这条只是排除，不是定位）。

## 读数

场1（本地 14:50:15 冷启动，启动时用户配置 `opts.decMode='sw'` → `main\index.js` 翻成 `--decoder-force software`，出现于 `render:mount 拉起 ... --decoder-force software`）：

| 项 | 读数 |
| --- | --- |
| 协商结果 | `CODEC order try=av1 host_support=no -> next=hevc` / `try=hevc host_support=yes -> selected=hevc`；`1920x1080@60 10000 kbps`，上限 `6988 kbps` |
| stream mode | `[0.851] I stream mode: hevc 1920x1080 (pool 1920x1088), software (CPU decode -> NV12/P010 upload)`（L112） |
| 解码器选择 | `DECODER selected=software hw=0`（L114）→ 证明**真走软件解码**，不是硬件路径 |
| hw frames context | **无此行**（软件路径不建 hw frames ctx） |
| SRV 失败 | **无**（本组日志里一条 `CreateShaderResourceView ... failed` 都没有） |
| frame path | **无** `video processor conversion ready` 行；frame path = 软件解码 → NV12/P010 upload |
| VSTAT（末行） | `recv=353 req=6988 err=0 gap=52 ses=1 host=8.3/8.5/8.5 dec=7.4/9.6/21.0 q=0.9/1.9/2.0 收到=730 解码=729 显示=729 队列峰值=1 帧率=24.0 分辨率=1920x1080`（L332）；解码耗时 `dec=7.4/9.6/21.0`（软件解码典型量级，硬件路径是 `0.4/0.8/1.5`） |
| 画面 | 不黑。窗口 `meanL=71.1 sdL=46.2 nearBlack=4.6% veryBlack=0.2%`、全屏 `meanL=40.0 sdL=27.1 nearBlack=2.6% veryBlack=0%`、退全屏 `meanL=70.7 sdL=46.0` |

## 文件

```
b1_窗口_20261227.png / b1_全屏_20261227.png / b1_退全屏_20261227.png
b1_app.log / b1_core-tab1.log
```

## 记账

- 本组按卡面预期**不会有** `SML_DUMP_CONV` 产物（转换帧存图只在走视频处理器转换时才写），缺失不算异常。
- 没有 `--dump-back` 产物，原因同组A（app 侧无注入通道）。

## 与卡面的偏离

1. `--decoder-force software` 不是命令行直传，而是靠改用户数据 `config.json` 的 `opts.decMode='sw'`（`main\index.js` 把它翻成该参数）。跑完该键已删除，配置整体按跑前备份还原。
2. 客户端为已安装 `0.4.0-beta.1` 打包版（与组A 同）。
