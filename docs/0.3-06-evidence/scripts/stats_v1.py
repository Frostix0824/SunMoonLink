import re, sys, statistics as st
log = sys.argv[1]
rows=[]
pat = re.compile(r"ASTAT recv=(\d+) pkt=(\d+) lost=(\d+) plc=(\d+) dec=(\d+) stall=(\d+) reopen=(\d+) trim=(\d+) realigns=(\d+)/(\d+) buf=(-?\d+)/(-?\d+)/(-?\d+) ms")
for line in open(log, encoding="utf-8", errors="ignore"):
    m = pat.search(line)
    if m: rows.append([int(x) for x in m.groups()])
print("stall windows:", [(i+1, r[5], r[1], r[4]) for i,r in enumerate(rows) if r[5]>0])
print("reopen windows:", [(i+1, r[6]) for i,r in enumerate(rows) if r[6]>0])
print("windows dec<pkt:", [(i+1, r[1], r[4], r[2]) for i,r in enumerate(rows) if r[4]<r[1]])
fps=[]; dec=[]
for line in open(log, encoding="utf-8", errors="ignore"):
    m=re.search(r"VSTAT .*帧率=([0-9.]+)", line)
    if m: fps.append(float(m.group(1)))
    m2=re.search(r"dec=([0-9.]+)/([0-9.]+)/([0-9.]+)", line)
    if m2: dec.append(tuple(float(x) for x in m2.groups()))
print("VSTAT n", len(fps), "fps mean %.2f min %.1f"%(st.mean(fps), min(fps)) if fps else None)
if dec: print("dec avg mean %.3f"%st.mean(d[1] for d in dec))
