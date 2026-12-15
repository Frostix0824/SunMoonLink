# T11 威胁面清单（B6）：能写信任表/配对凭据的入口与门禁

> 对应任务卡 B5/B6。端口：47984 = nvhttps（mTLS，Moonlight 配对/串流）；47990 = confighttp（HTTPS，本机管理 API，`X-Sunshine-Local-Token`）。
> 所有写信任表的入口均在写表前完成门禁；本地令牌不再等价于「免密写信任表」。

## 一、能写「客户端信任表」的入口（add_authorized_client / unpair_client / erase_all_clients / set_client_enabled）

| # | 入口 | 动作 | 门禁 | 不可绕过理由 |
|---|---|---|---|---|
| 1 | `POST /sml/pair`（47984） | 配对成功写一条证书（pairing.cpp:1308） | 白名单免配对 + PBKDF2 密码（check_pairing_password，常量时间比较）+ 按 IP 限流（5 错锁 60s） | 密码校验/限流在 add_authorized_client 之前；错/锁/无 secret 均不写表 |
| 2 | `POST /api/clients/import`（47990） | 导入证书写信任表（clients.cpp:275） | loopback + 无转发头 + authenticate + 本地令牌 + **B1 同一 PBKDF2 密码闸与同一限流桶** | 密码闸在证书解析(267)与写表(275)之前(217-244)；缺/错/锁一律 return，不写任何东西 |
| 3 | `GET /pair`（47984） | 上游 Moonlight 配对末步写表（pairing.cpp:1764，旧 1572） | 不在 allow_unpaired；未配对先被 TLS/HTTP 闸门拦（T8）；handler 内还需 phase 顺序 + same_hash(1754) + verify256(1755) | 乱序 phase 直接 fail；same_hash && verify 双条件才到 1764 |
| 4 | `add_paired_client_for_test`（pairing.cpp:1859，旧 1668） | 测试辅助写表 | `#ifdef SUNSHINE_TESTS`（1840-1862）内，Release 不编译 | 最终 Release 二进制不含该符号 |
| 5 | `POST /api/clients/remove`（47990） | 按 uuid/name 删除（clients.cpp:525） | loopback + 无转发头 + authenticate + 本地令牌 | 仅本机持令牌进程；删除方向，不新增信任 |
| 6 | `POST /api/clients/unpair`（47990） | 按 uuid 删除（clients.cpp:782） | authenticate（Web 会话/Basic/本机令牌） | 已认证管理口；删除方向 |
| 7 | `POST /api/clients/unpair-all`（47990） | 清空信任表（clients.cpp:748） | authenticate | 已认证管理口；清空方向 |
| 8 | `POST /sml/unpair`（47984） | 已配对客户端删自身 | 白名单 + 出示证书必须匹配库内条目，否则 403 not_paired | 只能删证书身份对应的自己 |
| 9 | `POST /api/clients/update`（47990） | 启用/禁用（clients.cpp:812） | authenticate | 不增删证书；disabled 证书在 verify_client_certificate(944-948) 被显式拒绝 |
| 10 | `POST /api/clients/rename`（47990） | 改显示名 | authenticate | 不触碰证书与信任关系 |

## 二、改「配对凭据」但不直接写客户端信任表的入口

| # | 入口 | 动作 | 门禁 |
|---|---|---|---|
| 11 | `POST /api/sml/pairing-secret`（47990） | 替换配对 verifier（set_sml_pairing_verifier） | loopback + 无转发头 + authenticate + 本地令牌 + **B2：已有 verifier 时 current_password 校验通过**；仅首次 bootstrap 允许无旧密码 |
| 12 | `POST /api/pin`、`POST /api/pairing/pin`（47990） | 把 PIN 喂给已存在 pending /pair 会话推进 phase | authenticate；pin_for_pending_request 要求 pending 会话存在；**不调用 add_authorized_client**（B4 证明见主文档 3.3） |
| 13 | `POST /api/qr-pair`（47990） | 一次性 4 位 preset PIN（120s，set_preset_pin） | authenticate；不直接写表，末步仍走 #3 |
| 14 | `POST /api/qr-pair/cancel`（47990） | 取消 preset PIN | authenticate |
| 15 | `POST /api/clients/list` POST（47990） | 保存客户端设置 | authenticate；只写偏好，不写证书信任表 |

## 三、allow_unpaired 白名单（B3，未扩大）

`src/nvhttp.cpp:1262-1265` 严格三条：
- `POST /sml/pair`
- `POST /sml/unpair`
- `GET /sml/peercheck`

新增/改动路由（`/api/clients/import`、`/api/sml/pairing-secret`、`/api/pin`、`/api/qr-pair*`、`/api/clients/*`）均在 47990 管理口或不在白名单，未加入 47984 免配对列表。

## 四、B4 代码级证明摘要

- `/api/pin` → `savePin`（clients.cpp:549）→ `nvhttp::pin`（pairing.cpp:1780）→ `pin_for_pending_request`（1785-1823），仅 `pairing_pending::take` + `getservercert_checked` 推进 PIN phase，函数内无任何信任表写入调用。
- 写表点 `pairing.cpp:1764`（旧 1572）前置：phase 顺序（1722）、`same_hash`（1754）、`crypto::verify256`（1755）。
- `pairing.cpp:1859`（旧 1668）在 `#ifdef SUNSHINE_TESTS`（1840-1862）内，Release 不编译。

> 完整论证见 `docs/0.3-45-配对安全.md` 第三节。
