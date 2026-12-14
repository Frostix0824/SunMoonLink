# host 二进制基线（B / C 被控端）

> 每次做性能对比**之前**，先对一眼这张表。三台机装的必须是同一个 SHA256，否则对比数据不作数。
> 最后更新：2026-12-14（0.3-34 建清单 + 出包闸门）

> **二进制不入库，只入清单。** 300MB 的 `host/sunshine.exe` 永远不提交进 Git（`/host/` 被 `.gitignore` 排除），
> 它的身份由 `tools/host-manifest.json` 记录，出包前由 `tools/verify-host.js` 硬校验。清单才是审计依据。

## 一、当前基线（三台一致，官方发布版）

| 机器 | 角色 | host 路径 | 大小 | SHA256 | 版本标识 | 含 peercheck | 来源 |
|---|---|---|---|---|---|---|---|
| A / FROSTIX | 主力机（只记录，未改） | `C:\Program Files\SunMoonLink\Sunshine.exe` | 311,187,105 | `47576DADCA24A19D55C922EEE77FBFE34240B8B63BD7868AE4888C0EFD93D8BE` | 2026.1211.232617.47f1f4f4 | 否 | 0.2.0 安装包 |
| B / TC572 | 被控端 | `C:\Program Files\SunMoonLink\Sunshine.exe` | 311,187,105 | `47576DADCA24A19D55C922EEE77FBFE34240B8B63BD7868AE4888C0EFD93D8BE` | 2026.1211.232617.47f1f4f4 | 否 | 0.2.0 安装包 |
| C / PC-20260803HECV | 被控端 | `C:\Program Files\SunMoonLink\Sunshine.exe` | 311,187,105 | `47576DADCA24A19D55C922EEE77FBFE34240B8B63BD7868AE4888C0EFD93D8BE` | 2026.1211.232617.47f1f4f4 | 否 | 0.2.0 安装包（2026-12-13 23:40 从 `.bak-0227old` 换回） |

三台 47984 / 47989 / 47990 / 48010 均监听，`SunshineService` 均为 Running。

**结论**：B / C 已统一到 0.2.0 官方发布版，SHA256 三台完全一致。

### C 机上被换下来的那份（留档，待清理卡处理）

| 文件 | 大小 | SHA256 | 含 peercheck | 来源 |
|---|---|---|---|---|
| `C:\Program Files\SunMoonLink\Sunshine.exe.keep-0227-peercheck` | 311,208,115 | `048FA8F19E48DC6F2BA6513624CE7C6555BDF263C009C0527E3B6D42D43D67F4` | 是 | 0.2-27 手工替换（基底 `9f2ab22a` 增量编译） |
| `C:\Program Files\SunMoonLink\Sunshine.exe.bak-0227old` | 311,187,105 | `47576DAD…`（= 官方版） | 否 | 官方 0.2.0 原文件备份 |

> 两份内容其实是一旧一新同一份的拷贝：`.bak-0227old` 就是官方版本体，`.keep-0227-peercheck` 是 0.2-27 实验版。清理卡可以把这份实验版挪走或删掉。

## 二、处置选择与理由

选了「统一回 0.2.0 官方版」：

1. 后续所有性能对比要以**已发布版本**为基准，B/C 一台旧版一台实验版没法比。
2. 0.2-27 那版只是为验证 `/sml/peercheck` 临时替换的，不是发布产物，也不在安装包里。
3. A 机（主力机）本来就是官方版、且卡面禁止改动，统一回官方版后三台天然对齐。

**代价（已知，留记录）**：换回官方版后 `/sml/peercheck` 又回到 **404**（2026-12-13 23:44 实测：`PROBE /sml/peercheck -> 404 | <root status_code="404"/>`）。客户端的「对方已删除」探活因此拿不到结论（404→unknown，不改字段），配对状态只能靠实际串流验证。要等正式发布版把 peercheck 打进 host 才会恢复——这是「安装包与仓库不同步」那条要治的事，由残留清理/出包卡承接。

## 三、0.2.0 安装包里的 host 从哪来（比对结论）

链路：

```
package.json  build.extraFiles
  { "from": "host/sunshine.exe", "to": "sunshine.exe" }
        ↓ electron-builder 打包
dist/win-unpacked/sunshine.exe（安装包载荷）
        ↓ NSIS 安装
C:\Program Files\SunMoonLink\Sunshine.exe
```

实测比对（全部 SHA256，同一台 A 机内计算）：

| 文件 | 大小 | SHA256 | 与安装包一致？ |
|---|---|---|---|
| `host/sunshine.exe`（仓库工作区，**不入库**） | 311,187,105 | `47576DAD…` | 一致 |
| `dist/win-unpacked/sunshine.exe`（安装包载荷） | 311,187,105 | `47576DAD…` | 一致 |
| 三台机实装 `Sunshine.exe` | 311,187,105 | `47576DAD…` | 一致 |
| `D:\dev_fork\Sunshine-Foundation\build\sunshine.exe`（基底当前构建） | 311,208,115 | `048FA8F1…` | **不一致（差 21,010 B，含 peercheck）** |
| `D:\dev\SunMoonLink\core\build\Release\` | — | — | **该目录没有 sunshine.exe**，只有客户端核心 `smcore.exe`（1,193,472 B） |

三条要点：

1. **安装包里的 host == 仓库工作区的 `host/sunshine.exe`**，字节级一致，没有二次加工。
2. **但 `host/` 整个目录被 `.gitignore` 排除**（`.gitignore` 第 45 行 `/host/`，`git check-ignore -v host/sunshine.exe` 命中；`git ls-files host` 返回空）。也就是说安装包用的这份二进制**不在版本库里**，是手工从基底构建目录拷进去的——谁在哪台机上出包，用的就是那台机 `host/` 里当时那份，无法复现、无法审计。
3. **仓库里的 host 落后于基底当前构建**：`host/sunshine.exe` 是 2026-12-11 23:27 那次拷贝（无 peercheck），基底 `build/sunshine.exe` 是 2026-12-12 17:44 的（有 peercheck）。所以「安装包与仓库不同步」不是仓库源码层面的不同步，而是**二进制产物没跟着基底更新走，且这个产物本身不受版本控制**。

补充：B 机 `D:\software\Sunshine\Sunshine.exe`（53 MB，2026-11-23）是另装的独立 Sunshine，**不属于本项目**，别拿它对基线、也别拿它跑对比。

## 四、怎么用这张表

性能测试前在每台机上执行（PowerShell）：

```powershell
Get-FileHash 'C:\Program Files\SunMoonLink\Sunshine.exe' -Algorithm SHA256
```

三台结果应全部等于 `47576DADCA24A19D55C922EEE77FBFE34240B8B63BD7868AE4888C0EFD93D8BE`。不等就说明有人替换过二进制，先记一笔再测。

若某次真的需要 0.2-27 实验版做验证：**B 和 C 必须同时换成 `048FA8F1…` 那一份**（A 不动），并在本表上方临时加一行注明「临时实验版本，非发布版，测完换回」，测完立刻换回官方版。

## 五、清单与出包闸门（0.3-34 起）

**问题**：`host/sunshine.exe` 是手工拷进 `host/` 的预编译产物，`host/` 被 `.gitignore` 第 45 行 `/host/` 排除
（`git ls-files host` 为空），出包时 electron-builder 按 `package.json → build.extraFiles` 的
`{ "from": "host/sunshine.exe", "to": "sunshine.exe" }` 原样塞进安装包 —— 全程没有任何校验。
踩过一次：实装 / 仓库 / 出包三处一度分属 0.2.0 与 0.2-27（差别是有没有 `/sml/peercheck`），行为完全不同。

**现在有三道东西**：

| 东西 | 位置 | 作用 |
|---|---|---|
| 清单 | `tools/host-manifest.json` | 机器可读，每条记录 = 文件名 / 相对路径 / 字节大小 / SHA256 / 来源（commit + 构建日期）/ 自定义接口（peercheck 有·无）/ 适用版本 |
| 闸门脚本 | `tools/verify-host.js` | 读清单 `active` 那条，比对 `host/sunshine.exe` 的大小与 SHA256；不符或未登记就 `exit 1` |
| 出包串联 | `package.json` 的 `pack` / `dist` | `node tools/verify-host.js && electron-builder …` —— 校验不过 electron-builder 根本不会启动 |

单独跑一次校验：`npm run host:verify`（等价 `node tools/verify-host.js`）。通过时打印一行：

```
[host-check] OK host 校验通过 size=311,187,105 bytes sha256=47576DAD…3D8BE entry=official-0.2.0（0.2.0 官方基线，peercheck=无）
```

被拦时的三种报错（都是中止打包、非零退出，不是警告）：

| 情况 | 报错首行 |
|---|---|
| 大小不同 | `[host-check] FAIL host 二进制大小不符：host/sunshine.exe` + 期望/实际字节数 |
| 大小相同内容不同 | `[host-check] FAIL host 二进制哈希不符：host/sunshine.exe` + 期望/实际 SHA256 |
| 清单里没有当前版本这条 | `[host-check] FAIL 未登记的 host 二进制：清单里没有 active 指向的条目` |

### 清单里现在登记的两条

| id | 适用版本 | 大小 | SHA256 | 含 peercheck | 来源 |
|---|---|---|---|---|---|
| `official-0.2.0`（当前 active） | 0.2.0 官方基线 | 311,187,105 | `47576DADCA24A19D55C922EEE77FBFE34240B8B63BD7868AE4888C0EFD93D8BE` | 否 | 0.2.0 官方发布，版本串 `2026.1211.232617.47f1f4f4`，构建 2026-12-11 23:26:17 |
| `experimental-0.2-27` | 0.2-27 实验版 | 311,208,115 | `048FA8F19E48DC6F2BA6513624CE7C6555BDF263C009C0527E3B6D42D43D67F4` | 是 | 基底 `9f2ab22a` 增量编译，构建 2026-12-12 17:44:07（`dist/02-27-deploy/sunshine.exe`） |

要换 host 版本，走两步：把二进制拷进 `host/sunshine.exe`，再把清单里的 `active` 改成对应 `id`。
清单里没有的二进制一律出不了包 —— 先登记（新 id + 大小 + SHA256 + 来源），再出包。

### 怎么确认「包里的 host 就是清单里那份」

```powershell
Get-FileHash 'dist\win-unpacked\sunshine.exe' -Algorithm SHA256   # 安装包载荷
Get-FileHash 'host\sunshine.exe' -Algorithm SHA256                # 出包输入
```

两个都等于清单 `active` 那条的 SHA256，才算「出包没发错主机」。
