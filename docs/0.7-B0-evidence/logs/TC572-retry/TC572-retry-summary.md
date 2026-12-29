# TC572 0.7-B0-R 复测摘要（ZakoVDD vdd-win10 0.15.15.10 / DriverVersion 15.0.15.10）

- 日期：2026-12-30
- 机器：TC572（Windows 10 19045，用户 L），主机 exe `D93E71BF…`（311,526,666 B）保持不变，未改产品代码。
- 结论：**Win10 19045 装错 Win11 0.18.2 载荷** 是 0.7-B0 首轮 TC572 b 失败的根因；换 `vdd-win10` 0.15.15.10 后 a/b/c 全部通过。

## R1 清理本程序安装的 ZakoVDD 0.18.2（R1-clean.txt）

- 清前：`HKLM\SOFTWARE\SunMoonLink\Vdd` 为 `Stage=installed Source=ours Driver=ZakoVDD DriverVersion=100.0.18.2 DeviceInstanceId=ROOT\DISPLAY\0001`；PnP `ROOT\DISPLAY\0001 Zako Display Adapter ver=100.0.18.2 OK`；根证书 `0BDDFE6D…` 存在；`/api/vdd/status` `ready`、`monitor_active=false`；屏幕 1 屏 `DISPLAY1 1920x1080@100`（`R1-before-screens.json`、`shots/R1-before.jpg`）。
- 清理动作：停 `SunshineService` → 备份并删除记录键 → 仅删记录过的根证书指纹 `0BDDFE6D71BD7BCADBBC519D11FD883D83C0941B` → helper Uninstall 删 1 个 Zako 设备节点和 Zako 包 → 删本程序 `resources\misc\config` 与 `tools\vdd`（如存在）。
- 清后：无 `HKLM\SOFTWARE\SunMoonLink\Vdd`、无 `HKLM\SOFTWARE\ZakoTech`、无 `Root\ZakoVDD` 设备、无 `zakovdd.inf` 驱动包、根证书不存在；`GameViewer ROOT\DISPLAY\0000` 与原残留 `MTT ROOT\DISPLAY\0002` 原样未动；屏幕仍 1 屏 `DISPLAY1 1920x1080@100`（`R1-after-screens.json`、`shots/R1-after.jpg`）。

## R2 安装 vdd-win10 0.15.10（R2-install.txt）

- 将 `build\_driver_deps\vdd-win10` 六个文件放入 `resources\misc\vdd\driver\win10\`（INF `DriverVer = 09/22/2026,15.0.15.10`），保留 `driver\latest`（0.18.2），刷新 helper。
- helper 输出：`Detected Windows build: 19045` → `Using VDD payload: ...\resources\misc\vdd\driver\win10` → `Bundled VDD version: 15.0.15.10`；导入根证书 `0BDDFE6D…`；`pnputil` 添加 `ZakoVDD.inf` 发布名 `oem65.inf`；nefcon 创建设备节点 `ROOT\DISPLAY\0001`。
- 安装后：PnP `ROOT\DISPLAY\0001 Zako Display Adapter OK ver=15.0.15.10`；`pnputil /enum-drivers`：`oem65.inf / zakovdd.inf / ZakoTech / 09/22/2026 15.0.15.10`；`HKLM\SOFTWARE\ZakoTech\ZakoDisplayAdapter\VDDPATH=C:\Program Files\SunMoonLink\resources\misc\config`；契约记录 `Stage=installed Source=ours Driver=ZakoVDD HardwareId=Root\ZakoVDD InfName=ZakoVDD.inf DriverVersion=15.0.15.10 DeviceInstanceId=ROOT\DISPLAY\0001 AddedRootCertThumbs=0BDD… InstalledBy=0.7-B0-R-manual-test-harness`；启动服务后 `/api/vdd/status` `{"control_available":true,"installed":true,"monitor_active":false,"state":"ready","status":true}`；屏幕仍 1 屏 `DISPLAY1 1920x1080@100`（`R2-after-screens.json`、`shots/R2-after.jpg`）。

## R3 复测（R3-tests.log / R3-c-retest.log）

### a 守卫四拒态 + ours 通过（R3-tests.log）

- 四拒态分别写记录：缺失、旧 MTT 无 Source、`Source=ours + InfName=MttVDD.inf`、`Source=external`；每次 `/launch?useVdd=1` 均返回 XML `status_code=503`（`gamesession=0`），主机日志均有 `[VDD-OWNER] 拒绝 set session mode：...` 明确拒绝原因，`/api/vdd/status` 保持 `ready/monitor_active=false`，屏幕保持 1 屏 `DISPLAY1`（截图 `shots/R3-a-after-*.jpg`）。
- 恢复 ours 完整记录（`DriverVersion=15.0.15.10`）后，T0 为 **1 屏、无 Zako 显示器**（`monitor_active=false`），launch 时 `[VDD-OWNER] set session mode 判据通过`、`本机尚无 Zako 显示器（允许准备驱动模式表）`、`SETMODES 36 modes`、`create monitor 判据通过`、`创建虚拟显示器完成 (IOCTL)`。

### b 按会话创建/销毁（R3-tests.log）

- launch HTTP 200 `<gamesession>1</gamesession>`；T1 `/api/vdd/status` `monitor_active=true`，屏幕 2 屏：`DISPLAY1 1920x1080@100` + `DISPLAY17 1920x1080@60 x=1920`（`Zako HDR`）；`logs/TC572-retry/screens-R3-T1.json`、`shots/R3-T1-created.jpg`。
- 等 12s 后 `/cancel` HTTP 200；日志：`非常驻模式，销毁VDD` → `[VDD-OWNER] destroy monitor 判据通过` → `销毁虚拟显示器完成 (IOCTL)` → `[VDD-OWNER] 已销毁本会话创建的虚拟屏并清除会话创建状态` → `正在恢复显示设备设置` → `显示设备配置已恢复`。
- T2 `/api/vdd/status` `monitor_active=false`，1 屏 `DISPLAY1 1920x1080@100`，`display_devices` 与 T0 完全一致（`T0_vs_T2 config_equal=True`）；`screens-R3-T2.json`、`shots/R3-T2-restored.jpg`。

### c 外部既有 Zako 屏（R3-c-retest.log）

- 先由管理员 `vddctl.ps1 CREATEMONITOR` 造外部 Zako 屏：`monitor_active=true`，2 屏 `DISPLAY1 1920x1080@100` + `DISPLAY30 2048x1152 x=-2560`（`modeWidth=2560, modeHeight=1440, hz=60`）；`screens-R3-C1-external-created.json`、`shots/R3-C1-external.jpg`。
- 启动 `useVdd=1` 会话被拒：launch XML `status_code=503`、`gamesession=0`；日志 `[VDD-OWNER] 拒绝 destroy monitor：本会话没有创建过该虚拟屏…不执行 DESTROYMONITOR，不改模式、不接管`（launch、异常残留清理、cancel 各出现）与 `[VDD-OWNER] 拒绝 set session mode：目标 Zako 显示器不是本会话创建的…不接管、不销毁、不改模式`；`[VDD-OWNER] set session mode 判据通过` 后仍拒绝。
- launch 后与 `/cancel` 后外部屏均在、参数未变（2 屏、`monitor_active=true`、DISPLAY30 `modeWidth=2560x1440@60` 位置 `x=-2560`）；`screens-R3-C2-after-launch-reject.json` / `screens-R3-C3-after-cancel.json`、截图同名。
- 最后 vddctl `DESTROYMONITOR` 清理外部屏：`result=success command=DESTROYMONITOR`，`monitor_active=false`，回 1 屏 `DISPLAY1 1920x1080@100`；`screens-R3-C4-after-external-cleanup.json`、`shots/R3-C4-after-cleanup.jpg`。
- 备注：`R3-tests.log` 中同一脚本内首次调用 `CREATEMONITOR` 出现 `open_failed_err=5` 未造出外部屏（该次 launch 因无外部屏而正常创建了本会话屏），不作为 c 判定；随后独立脚本 `R3-c-retest.ps1` 成功造出外部屏并完成 c 判定；`vddctl-elev-test.txt` 记录提权后 `PING result=success`、`CREATEMONITOR result=success`。

## 最终态（R3-final-state.txt）

- `HKLM\SOFTWARE\SunMoonLink\Vdd` 保持 ours 完整记录（`DriverVersion=15.0.15.10`、`DeviceInstanceId=ROOT\DISPLAY\0001`、`InstalledBy=0.7-B0-R-manual-test-harness`）；PnP `ROOT\DISPLAY\0001 Zako Display Adapter OK ver=15.0.15.10`，`ROOT\DISPLAY\0000 GameViewer` 与 `ROOT\DISPLAY\0002 MTT Error` 原样；`/api/vdd/status` `ready/monitor_active=false`；屏幕 1 屏 `DISPLAY1 1920x1080@100`。