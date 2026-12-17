"""I8：客户端 pgap 窗口 与 同刻 A→C ping 的相关性。"""
import re
import sys

raw, ping = sys.argv[1], sys.argv[2]
T0 = int(sys.argv[3])  # 起播 epoch ms

rows = []
with open(raw, encoding="utf-8", errors="ignore") as f:
    for line in f:
        if not line.startswith("ASTAT"):
            continue
        m = re.search(r"pgap max=(\d+) p95=(\d+) n>100ms=(\d+)", line)
        if not m:
            continue
        rows.append((int(m.group(1)), int(m.group(2)), int(m.group(3))))

pings = []
with open(ping, encoding="utf-8", errors="ignore") as f:
    for line in f:
        p = line.split()
        if len(p) >= 3:
            pings.append((int(p[0]), p[1], float(p[2])))


def win_ping(k):
    lo, hi = T0 + k * 10000, T0 + (k + 1) * 10000
    return [x for x in pings if lo <= x[0] < hi]


bad = [i for i, r in enumerate(rows) if r[0] > 200]
print("pgap>200 窗口 n=%d: %s" % (len(bad), bad))

n_hi = n_mid = n_ok = n_none = 0
for k in bad:
    ps = win_ping(k)
    if not ps:
        n_none += 1
        print("  win=%d pgap=%d  同刻无 ping 样本" % (k, rows[k][0]))
        continue
    mx = max(p[2] for p in ps)
    lost = sum(1 for p in ps if p[1] == "lost")
    if lost >= 2 or mx > 200:
        tag, n_hi = "同向(强)", n_hi + 1
    elif mx > 100 or lost >= 1:
        tag, n_mid = "同向(弱)", n_mid + 1
    else:
        tag, n_ok = "ping 正常", n_ok + 1
    print("  win=%d pgap=%d  ping n=%d max=%.0fms lost=%d  %s" % (k, rows[k][0], len(ps), mx, lost, tag))

tot = len(bad) - n_none
print("----")
print("强同向=%d 弱同向=%d ping正常=%d 无样本=%d" % (n_hi, n_mid, n_ok, n_none))
print("强重合率=%.1f%%  强弱合计=%.1f%%  (分母 %d)" % (
    100.0 * n_hi / tot if tot else 0,
    100.0 * (n_hi + n_mid) / tot if tot else 0,
    tot))
