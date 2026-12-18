import sys, numpy as np

p = sys.argv[1]
ch = int(sys.argv[2]) if len(sys.argv) > 2 else 2
import os
sz = os.path.getsize(p)
# 900s @48k stereo -> 192000 B/s(int16) or 384000 B/s(float32)
x = np.fromfile(p, dtype=np.int16).astype(np.float64) / 32768.0
if ch > 1:
    x = x.reshape(-1, ch).mean(axis=1)
n = len(x)
print("samples=%d dur=%.3fs" % (n, n / 48000.0))

a = np.abs(x)
amp = float(np.percentile(a, 99.95))
nat = amp * 2 * np.pi * 660 / 48000.0
thr = 2 * nat
print("amp99.95=%.6f nat_slope=%.6f thr(2x)=%.6f" % (amp, nat, thr))

d = np.abs(np.diff(x))
hit = np.nonzero(d > thr)[0]
print("hits=%d" % len(hit))

# cluster: merge hits closer than 48 samples (1ms)
clusters = []
if len(hit):
    s = hit[0]; prev = hit[0]
    for i in hit[1:]:
        if i - prev > 48:
            clusters.append((s, prev)); s = i
        prev = i
    clusters.append((s, prev))
print("clusters=%d" % len(clusters))
mx = float(d.max())
print("dx_max=%.6f ratio_to_nat=%.2f" % (mx, mx / nat))

# per-10s buckets
import collections
bk = collections.Counter()
bcmax = collections.defaultdict(float)
for s, e in clusters:
    b = int(s / 48000 / 10)
    bk[b] += 1
    bcmax[b] = max(bcmax[b], float(d[s:e + 1].max()) / nat)
print("--- 10s buckets with hits ---")
for b in sorted(bk):
    print("t=%4ds clusters=%3d maxratio=%.2f" % (b * 10, bk[b], bcmax[b]))

# probe points: worst dx within +/-1.5s windows around given seconds
pts = [9.58, 16.3, 164.25, 534.0, 227.6, 702.0, 670.0, 680.0]
print("--- probes (+-1.5s) ---")
for t in pts:
    c = int(t * 48000); lo = max(0, c - 72000); hi = min(n - 1, c + 72000)
    if hi <= lo:
        continue
    seg = d[lo:hi]
    k = int(np.argmax(seg))
    print("t=%.2f max_dx=%.6f (%.2fx nat) at %.3fs  n>thr=%d" %
          (t, seg[k], seg[k] / nat, (lo + k) / 48000.0, int((seg > thr).sum())))
