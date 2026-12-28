# ③ 真实 revoked 后 C 只丢包不通 → 探活失败不得把 revoked 清回 false

## 前置

沿用①结束后的真实 revoked 态（B config `revoked=True`，探针持续收到 C 的 403）。

## 操作

在 B 机用静默提权加**出站丢弃**规则，阻断 B → C `192.0.2.22:47984`（模拟丢包黑洞；C 侧入站规则在本机 EasyTier 网卡上未生效，故改用 B 侧出站阻断，客户端行为等价：网络错误 → offline）。`Test-NetConnection 192.0.2.22 -Port 47984` 返回 `TcpTestSucceeded=False`。随后重启 B 客户端。

## 原始状态码与 body

B 探针（连接被本机过滤层拒绝/超时，归入 offline，**不触发任何 revoked 写回**）：

```
[2026-12-12T10:09:26.747Z] [INFO] SMLProbe id=dev_1797065318964_0 host=192.0.2.22 status=offline changed=false code=EACCES xml=- body=
```

B config（丢包前后均保持 true，未被清回 false）：

```
host=192.0.2.22 revoked=True
```

> 说明：任务卡列举的 offline 网络错误为 超时 / ECONNREFUSED / ECONNRESET / DNS；本机 WFP 出站阻断实测返回 `EACCES`，同样落在「reached=false → offline、不动字段」分支，且 `changed=false` 证明没有写盘。

## UI 证据

- `b-03-revoked-then-packetdrop.png（该截图含敏感信息，已移除）`：丢包不通期间 B 左栏仍为灰点「对方已删除」，没有因探活失败而恢复成绿点/已配对。

## 收尾

测试后已删除 B 侧临时防火墙规则 `SML027-BLOCK-C-47984`（提权 `Remove-NetFirewallRule`，exit=0），网络恢复。

## 结论

**通过**。revoked 是权威终态：只有 peercheck 明确返回 200（ok）或 403/XML403（revoked）才会写判定；网络失败（offline）一律不动 `revoked` 字段，不会把真实 revoked 清回 false。
