# 第三方依赖与许可证

本仓库不内联任何第三方源码，全部通过 git submodule 引入，版本钉死。构建时静态链接，运行时不产生额外 DLL。

| 路径 | 版本 / 提交 | 许可证 | 用途 |
| --- | --- | --- | --- |
| `core/third_party/mbedtls` | `mbedtls-3.6.8`（LTS，提交 `82e6999`，含 `framework` 子模块） | Apache-2.0 **或** GPL-2.0-or-later（双许可，本项目按 Apache-2.0 使用） | moonlight 的 PSA 加密后端（AES-GCM/CBC、随机数） |
| `core/third_party/moonlight-common-c` | 提交 `f007641`（2026-11-30，master） | GPL-3.0 | GameStream/Sunshine 协议栈：握手、配对、RTSP、RTP 解包、FEC |
| └ `.../enet` | 提交 `dc2b340` | MIT | moonlight 专用 ENet 版本（IPv6 与重传行为与上游不兼容，不可替换） |
| └ `.../nanors` | 提交 `5438d0e` | MIT | Reed-Solomon FEC |

## 许可证兼容性说明

- 本项目自身为 GPL-3.0。moonlight-common-c 为 GPL-3.0，同许可，直接兼容。
- Mbed TLS 采用 Apache-2.0 / GPL-2.0-or-later 双许可。我们选择 **Apache-2.0** 分支使用：Apache-2.0 与 GPL-3.0 兼容（非 copyleft、无附加限制条款），因此静态链接进 GPL-3.0 程序没有问题。
- enet、nanors 为 MIT，兼容。
- 各库的完整许可证原文随 submodule 一起存在（`LICENSE` / `LICENSE.txt`），本文件只做索引，不复制正文。

## 随包第三方二进制（非 submodule，不入库）

随安装包分发、但不参与链接、也不进 Git 的两份第三方二进制（0.3-39 起）：

| 路径 | 版本 | 许可证 | 用途 |
| --- | --- | --- | --- |
| `installer/vdd/MttVDD.inf|cat|dll`（打包到 `resources/vdd/`） | Virtual Display Driver 26.12.3（`VirtualDrivers/Virtual-Display-Driver`） | MIT | 虚拟显示器驱动（UMDF2 + IddCx 用户态）。cat 由 SignPath Foundation 签，非微软 WHQL |
| `installer/vdd/tools/nefconw.exe` | NefCon v1.21.1（`nefarius/nefcon`） | MIT | 创建 `Root\MttVDD` 枚举设备节点（`pnputil` 只能装进 DriverStore，不能造设备实例） |

两份许可证原文随包提交：`installer/vdd/VDD-LICENSE.txt`、`installer/vdd/tools/nefcon-LICENSE.txt`。二进制本身按 host 二进制的同样口径处理——
放在 `.gitignore` 里、不进 Git，只由 `tools/vdd-manifest.json` 记录大小与 SHA256 供安装时校验。

## 更新方式

```powershell
git submodule update --init --recursive     # 首次拉取后初始化
cd core\third_party\mbedtls; git checkout mbedtls-3.6.8   # 换版本＝改这里的指针
```

升级任何一个库都要同步改本表的版本号与提交号。
