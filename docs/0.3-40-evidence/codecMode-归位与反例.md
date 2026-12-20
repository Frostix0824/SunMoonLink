# 0.3-40 三尾巴 · codecMode 归位与两条反例（实测记录）

日期：2026-12-20　真机：FROSTIX（本机）　客户端：仓库内 `electron .`（main/config.js 改后），CDP 9222 驱动真实页面

规则（main/config.js `load()` 内新增）：**仅当 config.json 没有 `codecMode`，且 `codecOrder` 为空或恰好等于默认
`["av1","hevc","h264"]` 时，才补 `"codecMode": "auto"`**；用户手排过顺序的不补、不覆盖；`codecMode` 已存在的直接不动。

## 0. 单元级（临时目录，不碰真配置）

脚本：`codecmode-migration.test.js`（本目录），`node codecmode-migration.test.js` 的输出：

```
SMLCodec: codecMode 缺省 + codecOrder=av1,hevc,h264（空/默认）→ 归位 auto
== 1 缺 codecMode + 默认顺序 ==
  before : codecMode=undefined  codecOrder=["av1","hevc","h264"]
  after  : codecMode="auto"  codecOrder=["av1","hevc","h264"]
SMLCodec: codecMode 缺省 + codecOrder=(空)（空/默认）→ 归位 auto
== 2 缺 codecMode + 没有 codecOrder ==
  before : codecMode=undefined  codecOrder=undefined
  after  : codecMode="auto"  codecOrder=["av1","hevc","h264"]
SMLCodec: codecMode 缺省但 codecOrder=h264,hevc,av1 是用户排的 → 不补、不改
== 3 反例 缺 codecMode + 手排顺序 h264,hevc,av1 ==
  before : codecMode=undefined  codecOrder=["h264","hevc","av1"]
  after  : codecMode="auto"  codecOrder=["h264","hevc","av1"]
== 4 反例 codecMode=h264 + 默认顺序 ==
  before : codecMode="h264"  codecOrder=["av1","hevc","h264"]
  after  : codecMode="h264"  codecOrder=["av1","hevc","h264"]
SMLCodec: codecMode 缺省 + codecOrder=av1,hevc,h264（空/默认）→ 归位 auto
== 5 二次启动 ==
  codecMode="auto"  内容相同=true
```

注意第 3 组：写盘值最终是 `auto`，但那是 `normalize()` 的默认档补进来的（缺省 ≡ auto，语义完全一样），
**顺序一个字没动**；`load()` 自己的日志是「不补、不改」。

## 1. 反例一：手工把顺序改成 h264,hevc,av1，重启客户端

改前（`node setcfg.js --mode none --order h264,hevc,av1`）：

```
before={"codecMode":"hevc","codecOrder":["av1","hevc","h264"]}
after ={"codecOrder":["h264","hevc","av1"]}
```

启动 App（`app-a.log`）：

```
SMLCodec: codecMode 缺省但 codecOrder=h264,hevc,av1 是用户排的 → 不补、不改
```

页面读数（CDP `drive40.js check`）：

```json
{"codecMode":"auto","codecOrder":["h264","hevc","av1"],
 "req":{"width":1920,"height":1080,"label":"1080P","bitrate":20000,"codecOrder":["h264","hevc","av1"]}}
```

→ 顺序没被改回默认，实际下发也是 `h264,hevc,av1` 这条用户顺序。

## 2. 反例二：codecMode 写成 h264，重启客户端

改前：`after ={"codecMode":"h264","codecOrder":["av1","hevc","h264"]}`（`app-b.log` 里没有 SMLCodec 迁移行，说明没触发归位）

页面读数：

```json
{"codecMode":"h264","codecOrder":["av1","hevc","h264"],
 "req":{"width":1920,"height":1080,"label":"1080P","bitrate":20000,"codec":"h264"}}
```

文件读数：`{"codecMode":"h264","codecOrder":["av1","hevc","h264"]}` —— 没被改成 auto。

## 3. 正向：老配置（缺 codecMode + 默认顺序）归位

改前：`after ={"codecOrder":["av1","hevc","h264"]}`（无 codecMode）

启动 App（`app-c.log`）：

```
SMLCodec: codecMode 缺省 + codecOrder=av1,hevc,h264（空/默认）→ 归位 auto
```

文件读数（启动后立刻，不是退出时才写）：`{"codecMode":"auto","codecOrder":["av1","hevc","h264"]}`

## 4. 跑完把现场配置还原

实验前的真配置备份回写（`codecMode: "hevc"`，顺序默认，`opts.decMode` 缺省），本卡不改用户的编码选择。
