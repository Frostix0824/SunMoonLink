# ① 被删方「对方已删除」闭环（C 删离线 B → B 恢复）

## 操作顺序（按任务卡）

1. C 机在 B 离线时删除 B（0.2-07 旧配对残留：C 核心名单已无 B 证书，C config `devices=[]`）。
2. B 恢复网络、启动新客户端（新 asar + 新基底），只启动客户端并进入设备详情一次。
3. B 探针改打 `GET /sml/peercheck`（47984 mTLS，复用 `sml_pair_https` 鉴权前置）。

## 原始状态码与 body

### B 客户端探针（b-app-latest.log）

首次检出并落盘（`changed=true`，写 revoked）：

```
[2026-12-12T10:43:08.085Z] [INFO] PeerVerdict id=dev_1797065318964_0 host=192.0.2.22 kind=revoked revoked=true
[2026-12-12T10:43:08.086Z] [INFO] SMLProbe id=dev_1797065318964_0 host=192.0.2.22 status=revoked changed=true code=http_403 xml=403 body=<?xml version="1.0" encoding="utf-8"?> <root><status>403</status><status_message>The client certificate is not in the trust list.</status_message></root>
```

重启 B 客户端后（已落盘，`changed=false`，不重复写）：

```
[2026-12-12T10:06:12.759Z] [INFO] SMLProbe id=dev_1797065318964_0 host=192.0.2.22 status=revoked changed=false code=http_403 xml=403 body=<?xml version="1.0" encoding="utf-8"?> <root><status>403</status><status_message>The client certificate is not in the trust list.</status_message></root>
```

当时 PowerShell 读 B config：`host=192.0.2.22 revoked=True`（首次落盘 mtime 18:04:43）；重启后仍 `revoked=True`。

### C 核心侧（c-core-sunshine.log.1）

```
[2026-12-12 18:44:02.021]: Warning: SMLPeerCheck: 403 [192.0.2.21] no trusted certificate presented
[2026-12-12 18:42:914]: Warning: SMLPeerCheck: 403 [127.0.0.1] no trusted certificate presented
```

### 接口直连报文（c-peercheck-403.txt）

```
[c-peercheck-403] HTTP 403 ct=application/xml
BODY: "<?xml version=\"1.0\" encoding=\"utf-8\"?>\n<root><status>403</status><status_message>The client certificate is not in the trust list.</status_message></root>"
```

## UI 证据

- `b-01-after-startup.png（该截图含敏感信息，已移除）`：B 左栏「新设备1」**灰点 + 对方已删除**；详情头副标题「对方已删除 | 192.0.2.22 | 1 屏」。
- `b-02-after-restart.png（该截图含敏感信息，已移除）`：重启 B 客户端后左栏仍灰点「对方已删除」，详情头右上角按钮变为「对方已删除」禁用态。

## 结论

**通过**。peercheck 对不在授权名单的证书显式返回 HTTP 403 + XML `<status>403</status>`（鉴权失败分支不落入 500/超时）；B 客户端映射为 `revoked` 并落盘 `config.devices[].revoked=true`，重启后从 config 恢复灰点、探针 `changed=false` 不重复写。
