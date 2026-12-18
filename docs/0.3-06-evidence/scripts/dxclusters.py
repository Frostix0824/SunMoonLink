import sys, numpy as np

# 0.3-06o：只列 >2x 自然斜率簇的时刻与幅度（dxscan.py 的逐簇版，用于起流区簇定位）
p = sys.argv[1]
lo_s = float(sys.argv[2]) if len(sys.argv) > 2 else 0.0
hi_s = float(sys.argv[3]) if len(sys.argv) > 3 else 60.0
ch = 2

x = np.fromfile(p, dtype=np.int16).astype(np.float64) / 32768.0
x = x.reshape(-1, ch).mean(axis=1)
n = len(x)
a = np.abs(x)
amp = float(np.percentile(a, 99.95))
nat = amp * 2 * np.pi * 660 / 48000.0
thr = 2 * nat

d = np.abs(np.diff(x))
hit = np.nonzero(d > thr)[0]
clusters = []
if len(hit):
    s = hit[0]; prev = hit[0]
    for i in hit[1:]:
        if i - prev > 48:
            clusters.append((s, prev)); s = i
        prev = i
    clusters.append((s, prev))

sel = [(s, e) for s, e in clusters if lo_s <= s / 48000.0 < hi_s]
print("%s  [%.1f,%.1f)s  nat=%.6f thr=%.6f  clusters_in_range=%d / total=%d"
      % (p, lo_s, hi_s, nat, thr, len(sel), len(clusters)))
for s, e in sel:
    seg = d[s:e + 1]
    print("  t=%.3fs .. %.3fs  len=%.1fms  dxmax=%.6f (%.2fx nat)"
          % (s / 48000.0, e / 48000.0, (e - s) / 48.0, seg.max(), seg.max() / nat))
