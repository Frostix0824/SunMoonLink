"""T1b21: 把 A->C 的 1 Hz ping 采样与客户端 ASTAT 窗对齐，看网络 RTT 尖峰和音频空档是否同窗。

用法: python t1b21_ping_corr.py <listen.log> <ping.txt>
"""
import re
import sys
from collections import defaultdict

listen_log, ping_file = sys.argv[1], sys.argv[2]

astat_re = re.compile(
    r"\[([+-]\d+)ms\] ASTAT.*?recv=(\d+) pkt=(\d+) lost=(\d+).*?"
    r"pgap max=(\d+) p95=(\d+) n>100ms=(\d+)"
)
firstpkt_re = re.compile(r"\[([+-]\d+)ms\] AUDIO firstpkt wall=(\d+)")

windows = []
t0 = None
with open(listen_log, "r", encoding="utf-8", errors="ignore") as f:
    for line in f:
        m = firstpkt_re.search(line)
        if m and t0 is None:
            t0 = int(m.group(2)) - int(m.group(1))
            continue
        m = astat_re.search(line)
        if m:
            windows.append(
                dict(
                    rel=int(m.group(1)),
                    pkt=int(m.group(3)),
                    lost=int(m.group(4)),
                    gap=int(m.group(5)),
                    p95=int(m.group(6)),
                    n100=int(m.group(7)),
                )
            )

if not windows or t0 is None:
    print("no windows / no firstpkt")
    sys.exit(1)

pings = []
with open(ping_file, "r", encoding="utf-8", errors="ignore") as f:
    for line in f:
        parts = line.split()
        if len(parts) == 3 and parts[0].isdigit():
            pings.append((int(parts[0]), parts[1], int(parts[2])))

if not pings:
    print("no ping samples")
    sys.exit(1)

# 窗 i 覆盖 wall (t0 + rel - 10000, t0 + rel]
per_win = []
for w in windows:
    lo = t0 + w["rel"] - 10000
    hi = t0 + w["rel"]
    rtts = [r for (t, s, r) in pings if lo < t <= hi and s == "ok"]
    tos = [1 for (t, s, r) in pings if lo < t <= hi and s != "ok"]
    per_win.append(
        dict(
            rel=w["rel"],
            gap=w["gap"],
            p95=w["p95"],
            n100=w["n100"],
            pmax=max(rtts) if rtts else None,
            pmd=sorted(rtts)[len(rtts) // 2] if rtts else None,
            nto=len(tos),
            cn=len(rtts),
        )
    )

covered = [p for p in per_win if p["cn"] > 0]
print("windows=%d, ping 覆盖的窗=%d" % (len(per_win), len(covered)))

gap_big = [p for p in covered if p["gap"] > 200]
p_big = [p for p in covered if p["pmax"] is not None and p["pmax"] > 200]
both = [p for p in covered if p["gap"] > 200 and p["pmax"] is not None and p["pmax"] > 200]

print("pgap>200 窗=%d ; ping max>200 窗=%d ; 两者同窗=%d" % (len(gap_big), len(p_big), len(both)))
if gap_big:
    share = 100.0 * len(both) / len(gap_big)
    print("pgap>200 窗中同时 ping 尖峰的比例 = %.1f%%" % share)
if p_big:
    share2 = 100.0 * len(both) / len(p_big)
    print("ping 尖峰窗中同时 pgap>200 的比例 = %.1f%%" % share2)

ok = [r for (t, s, r) in pings if s == "ok"]
ok_sorted = sorted(ok)
print(
    "ping: n=%d ok=%d timeout=%d rtt 中位=%d p95=%d max=%d"
    % (
        len(pings),
        len(ok),
        len(pings) - len(ok),
        ok_sorted[len(ok_sorted) // 2] if ok else -1,
        ok_sorted[int(len(ok_sorted) * 0.95)] if ok else -1,
        max(ok) if ok else -1,
    )
)

print("\n%-10s %6s %6s %6s %8s %8s %6s" % ("rel_s", "gap", "p95", "n100", "pingmax", "pingmed", "ptimeout"))
for p in covered:
    print(
        "%-10.1f %6d %6d %6d %8s %8s %6d"
        % (
            p["rel"] / 1000.0,
            p["gap"],
            p["p95"],
            p["n100"],
            p["pmax"],
            p["pmd"],
            p["nto"],
        )
    )
