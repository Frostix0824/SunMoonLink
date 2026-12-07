# core/ — 串流内核（占位）

本目录留给后续阶段的 C 内核，当前空的。

规划（**均未实现，T01 不写任何代码**）：

- 协议与握手：`moonlight-common-c`（GPLv3，上游 https://github.com/moonlight-stream/moonlight-common-c ）
- 视频解码：硬件优先（D3D11VA / NVDEC / AMF / QSV），软件回退
- 编码器优先级与 VRV/HDR 能力协商
- 构建方式：CMake，产物为 DLL，经 Node 原生模块或独立进程与主进程通信

约定：

- 源码放 `core/src/`，CMakeLists.txt 放 `core/`
- 本地构建目录 `core/build/`，已在 `.gitignore` 中
- 内核不得直接引用 Electron 头文件，保持可独立编译与单元测试