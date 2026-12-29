# TC572（10.126.126.21，Windows 10 19045）0.7-B0 执行事实摘要

> 说明：以下为本次会话在 TC572 上实测得到的结论摘录。原始日志与截图保存在 TC572 本机 `C:\sml_b0\`；2026-12-30 01:46 左右为尝试让新装 ZakoVDD 100.0.18.2 重新加载而重启 TC572 后，该机的豆包执行环境变为离线（网络仍可达，47984/3389 端口可连，主机 SunshineService 自动启动），因此无法把本机原始文件拷回仓库。本文件只记录已实际看到的事实，不替代原始日志，也不伪造读数。

## 清理与全新安装（已完成，原始文件仍在 TC572）

- `C:\sml_b0\T-01-before-clean.txt` / `T-01-before.jpg`：清理前旧 exe 313,322,537 B SHA256 `549B886E…`；SunshineService/SMLVddAssistant Running；旧 VDD 记录 `Source=external Stage=external DeviceInstanceId=ROOT\DISPLAY\0003`；PnP Display 有 Intel×2、GameViewer ROOT\DISPLAY\0000 OK、Zako ROOT\DISPLAY\0001 OK（15.0.15.10）、MTT ROOT\DISPLAY\0003 OK（12.24.2024 11.30.4.434）；`C:\VirtualDisplayDriver` 不存在；1 屏 DISPLAY1 1920x1080@60 primary（24B1XH2）；另有 `D:\software\Sunshine` 独立 Foundation Sunshine，未动。
- `C:\sml_b0\T-02-clean.txt`：提权运行 `clean.ps1`；运行官方 `Uninstall SunMoonLink.exe /S`；旧 helper 报 `Removing VDD device nodes (1 found)`、`Device and driver removed successfully`、`VDD_DRIVER_PACKAGE_COUNT=0`；手工 `pnputil` 删除残留 MTT `ROOT\DISPLAY\0003` rc=0；最终 PnP 仅 Intel×2 + GameViewer ROOT\DISPLAY\0000；`C:\Program Files\SunMoonLink`、ProgramData/LocalAppData Roaming SunMoonLink 目录删除；`C:\VirtualDisplayDriver` 不存在；HKLM Vdd/ZakoTech 删除；服务与防火墙规则已无；驱动包无 Zako/MTT；GameViewer 保留。此阶段未重启。
- `C:\sml_b0\T-03-install-clean.txt`：提权运行 `install-clean.ps1`；解压共享 `host_payload`/`zako_root`/`sunshine-0.4-50.exe`（D93E71BF…）；铺 `C:\Program Files\SunMoonLink`；config 来自 config-template 加 `sml_client_cert`；官方 helper 安装 ZakoVDD 100.0.18.2（设备 `ROOT\DISPLAY\0001` OK，hwid `Root\ZakoVDD`；ZakoTech VDDPATH=`C:\Program Files\SunMoonLink\resources\misc\config`）；写入 ours 契约记录（含 Schema/Stage/Source/Driver/HardwareId/InfName/DriverVersion/DeviceInstanceId/InstalledAt/InstalledBy/AddedRootCertThumbs）；注册 SunshineService Running 与防火墙规则；`/api/vdd/status` ready installed/running/control_available true/monitor_active false；`/api/config` 1 屏 DISPLAY1 1920x1080@100 primary（24B1XH2）、active_encoder quicksync；配对接口成功，客户端 uuid `FA5935BE-81C2-4E6A-9F73-780102603A0E`，主机名 `B0TestHost`；PnP 仅 Intel×2 + GameViewer ROOT\DISPLAY\0000 + Zako ROOT\DISPLAY\0001，无 MTT。

## 测试与失败记录（未通过 / 未验证）

- 第一次 `C:\sml_b0\T-04-tests.ps1`（非管理员 Medium shell，日志存 `C:\sml_b0\T-04-tests.firstrun-medium-failed.log`）：
  - 写 `HKLM:\SOFTWARE\SunMoonLink\Vdd` 全部报 `Requested registry access is not allowed`，记录未切换，一直保持 ours，四个拒态实际未测到（a 项 TC572 **未验证**）。
  - ours 会话 `/launch?useVdd=1`：日志显示 `[VDD-OWNER] set session mode 判据通过`、`本机尚无 Zako 显示器（允许准备驱动模式表）`、`SETMODES 36 modes`、`create monitor 判据通过`、`创建虚拟显示器完成 (IOCTL)`、记录本会话 GUID `{1f90cec2-9ad8-5fd0-a7ae-1b74eef86550}` identifier `FA5935BE-…`；随后 `wait_for_vdd_device` 找不到 Zako 屏，`VDD设备初始化失败，尝试通过 IOCTL DESTROY+CREATE 恢复`，重试 3 次均 `VDD设备检测失败`，最终 `VDD设备最终初始化失败` / `Failed to prepare the VDD device`；launch 返回 XML status_code=503 `VDD_CREATE_FAILED`；T1 仍 1 屏 1920x1080@100，monitor_active=false（b 项 **未通过**）。
  - c 项：vddctl 在 Medium shell 打开设备接口 `open_failed_err=5`；提权包装脚本因参数含空格路径未写输出，外部 Zako 屏未创建（c 项 TC572 **未验证**）。
  - e 项：七条 `/sml/vdd/*` 均返回 HTTP 404 `<root status_code="404"/>`；官方 `/api/vdd/status` ready。
  - T2 与 T0 读数一致（1 屏）。
- 修复提权包装、给测试脚本加整体自提权后，曾执行 `shutdown /r /t 3 /f` 重启 TC572 期望重新加载新驱动；重启后豆包执行环境离线，无法再进机读取 `setupapi.dev.log`/`sunshine.log` 或跑提权测试。
- 重启后从 FROSTIX 远程用已配对客户端证书复测 TC572 `/launch?...useVdd=1`（日志 `logs/TC572/TC572-b-remote-post-reboot.txt`）：launch 仍返回 HTTP 200 XML status_code=503 `VDD_CREATE_FAILED`，随后 `/cancel` 返回 200；说明重启未解决 TC572 创建 Zako 屏失败（b 仍 **未通过**）。
- 已观察到的平台差异（未做最终因果定论）：A 机（通过）为 Windows 11 build 22631；TC572 为 Windows 10 build 19045。TC572 安装 ZakoVDD 100.0.18.2 时 `setupapi.dev.log` 有 `Using WDF schema version 2.0 when section requires version 2.25`、`Existing files modified, may need to restart related services`、`WUDF\Services\ZakoVDD\(Default) is missing` 等记录；驱动设备状态 OK、控制接口 ping/IOCTL 返回 success，但 CREATEMONITOR/DESTROYMONITOR 后 PnP Monitor 与屏幕枚举均未出现 Zako 屏。按卡要求未改守卫判据凑通过。
- a（TC572）、c（TC572）因上述原因未完成，均已由 A 机覆盖验证；TC572 的 a 项四拒态与 b 项仍需后续在可进入该机时用管理员权限重测/定位。