# 验收 1 · 默认值（捕获系统快捷键缺省「总是」）

- 卡面原文：用一个干净的 userData（或清掉配置）启动，设置页「捕获系统快捷键」缺省必须显示「总是」；配置文件落盘缺省也必须是它；重启一次，仍是「总是」。
- 结论：**通过**
- 日期：2027-01-02（UTC+8）
- 机器：FROSTIX（N 机，控制端，`electron .` dev 方式，未出包、未改版本号 0.12.0-beta.1）
- 环境：干净 userData `C:\sml13\ud_clean1`（首次启动前为空）

## 做法

1. 用干净 userData 启动 dev 客户端：`electron.exe . --user-data-dir=C:\sml13\ud_clean1 --remote-debugging-port=9333`（工作目录 `D:\dev\SunMoonLink`）。
2. 进入「设置 → 键盘」，查看「捕获系统快捷键」缺省高亮；读取渲染器 `S.opts.captureSysKeysMode`。
3. 退出/重启同一 userData，再查设置页与 `C:\sml13\ud_clean1\config.json`。

## 关键读数

- 设置页缺省高亮：**总是**（截图 `screens/A1_settings_default_always.png`）。
- 渲染器：`S.opts.captureSysKeysMode = "CSK_ALWAYS"`。
- 首次落盘 `C:\sml13\ud_clean1\config.json` 第 4 行原样：

```
  "opts": {
    "captureSysKeysMode": "CSK_ALWAYS"
  },
```

（整文件开头：`{` / `"version": 1,` / `"opts": {` / `"captureSysKeysMode": "CSK_ALWAYS"`）

- 重启后设置页仍高亮 **总是**（截图 `screens/A1_settings_after_restart_always.png`），`S.opts.captureSysKeysMode` 仍为 `CSK_ALWAYS`。

## 证据编号

| 编号 | 内容 | 文件 |
|---|---|---|
| E1-1 | 干净 userData 首启设置页缺省「总是」 | `screens/A1_settings_default_always.png` |
| E1-2 | 落盘配置第 4 行 `captureSysKeysMode: CSK_ALWAYS` | 本文读数；原始 `C:\sml13\ud_clean1\config.json` |
| E1-3 | 重启后设置页仍「总是」 | `screens/A1_settings_after_restart_always.png` |

## 一句话结论

干净启动、配置落盘、重启后三处都缺省为「总是」（`CSK_ALWAYS`），与卡面一致。
