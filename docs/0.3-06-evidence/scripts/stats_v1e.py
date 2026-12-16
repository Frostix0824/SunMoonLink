import re, sys, statistics as st
log = sys.argv[1]
rows=[]
pat = re.compile(r"ASTAT recv=(\d+) pkt=(\d+) lost=(\d+) plc=(\d+) dec=(\d+) stall=(\d+) reopen=(\d+) trim=(\d+) realigns=(\d+)/(\d+) buf=(-?\d+)/(-?\d+)/(-?\d+) ms")
for line in open(log, encoding="utf-8", errors="ignore"):
    m = pat.search(line)
    if m:
        rows.append([int(x) for x in m.groups()])
print("windows", len(rows))
rw=[r[8] for r in rows]; cum=[r[9] for r in rows]
print("sum window realigns", sum(rw), "final cum", cum[-1] if cum else 0)
print("windows with realigns>0:", [(i+1, rw[i], cum[i], rows[i][11]) for i in range(len(rows)) if rw[i]>0])
print("windows bufmin==0:", [i+1 for i,r in enumerate(rows) if r[10]==0])
print("windows bufmin==0 and realigns==0:", [(i+1, rows[i][10], rows[i][11], rows[i][1]) for i,r in enumerate(rows) if r[10]==0 and rw[i]==0])
act=[r for r in rows if r[1]>0]
print("active windows (pkt>0):", len(act))
if act:
    print("pkt sum", sum(r[1] for r in act), "dec sum", sum(r[4] for r in act))
    print("dev% max", max(abs(r[4]-r[1])/r[1]*100 for r in act))
    print("lost max", max(r[2] for r in act), "plc sum", sum(r[3] for r in act))
    print("bufavg mean %.1f min %d max %d" % (st.mean(r[11] for r in act), min(r[10] for r in act), max(r[12] for r in act)))
    print("bufmax max", max(r[12] for r in act), "windows bufmax>150:", [(i+1, r[12], r[7]) for i,r in enumerate(rows) if r[12]>150])
    print("trim total", sum(r[7] for r in rows), "windows trim>0:", [(i+1, r[7], r[12]) for i,r in enumerate(rows) if r[7]>0])
    print("stall sum", sum(r[5] for r in rows), "reopen sum", sum(r[6] for r in rows))
