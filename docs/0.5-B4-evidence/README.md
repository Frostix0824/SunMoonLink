# 0.5-B4 证据目录

显式编码不支持时自动退下一档并提示一次（甲案）。改动落在 `core/src/smcore_main.cpp`、`main/index.js`、`app/index.html`（app 只同步口径文案）；未出包、未打 tag、未升 buildVersion。

- 结论、口径变更原文、逐条判定：`结论.md`

| 文件 | 用途 |
| --- | --- |
| `修前_codec-av1_core.log`、`修前_codec-av1_app.log` | 修前（装机版 0.4.1）显式 AV1 对无 AV1 主机：`strict fail=av1`、`code 24`、界面「主机不支持所选编码 AV1，会话已终止」 |
| `修后_codec-av1_场1_core.log`、`…场1_app.log` | 修后场1：`strict fallback from=av1 to=hevc`、协商 HEVC、VSTAT 帧率 60.2 |
| `修后_codec-av1_场2_core.log`、`…场2_app.log` | 修后场2：同样退 hevc，启动参数仍是 `--codec av1`（不记住上次） |
| `修后_codec-av1_界面提示.png` | 界面一次性提示「主机不支持 AV1，本次已自动改用 HEVC（H.265）；下次仍按你的设置请求 AV1」 |
| `修后_codec-hevc_core.log`、`…_app.log` | 显式 HEVC 对支持 HEVC 的主机：`strict ok=hevc`、无 fallback、无提示 |
| `自动档_修前_core.log`、`自动档_修后_core.log` | `--codec-order av1,hevc,h264` 回归，两侧 try/next/selected 逐字一致 |
| `I机_codec-av1_core.log` | 卡外发现：TC572（0x180301）的 AV1 位不在现有掩码内，显式 AV1 被退到 HEVC，`/launch` 未给 RTSP 会话（未归因） |
| `修后_设置页_编码格式说明.png` | 设置页「编码格式」与固定档说明已改成新口径 |
