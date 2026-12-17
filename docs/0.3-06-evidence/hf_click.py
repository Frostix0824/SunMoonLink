import sys, wave, numpy as np

path = sys.argv[1]
t0 = float(sys.argv[2]); t1 = float(sys.argv[3])
FS = 48000

w = wave.open(path, 'rb')
ch = w.getnchannels(); sw = w.getsampwidth(); n = w.getnframes()
start = int(t0 * FS); cnt = int((t1 - t0) * FS)
w.setpos(start)
raw = w.readframes(min(cnt, n - start))
w.close()
x = np.frombuffer(raw, dtype='<i2').astype(np.float32) / 32768.0
if ch == 2:
    x = x.reshape(-1, 2).mean(axis=1)

win = 480  # 10 ms
k = len(x) // win
blk = x[:k * win].reshape(k, win)
hann = np.hanning(win)
spec = np.abs(np.fft.rfft(blk * hann, axis=1)) ** 2
freqs = np.fft.rfftfreq(win, 1 / FS)
hi = freqs >= 10000
hf = spec[:, hi].sum(axis=1)
rms = np.sqrt((blk ** 2).mean(axis=1))
hf_db = 10 * np.log10(hf + 1e-12)
rms_db = 20 * np.log10(rms + 1e-12)

med_hf = np.median(hf_db)
print("region %.2f-%.2fs  windows=%d  hf_median=%.1f dB  hf_max=%.1f dB" % (t0, t1, k, med_hf, hf_db.max()))
idx = np.argsort(hf_db)[::-1][:20]
idx = np.sort(idx)
print("top HF windows (10ms):")
for i in idx:
    print("  t=%.3fs hf=%.1f dB (%.1f over median) rms=%.1f dB" % (t0 + i * 0.01, hf_db[i], hf_db[i] - med_hf, rms_db[i]))

# 包络：超过 median+8dB 视为脉冲事件
thr = med_hf + 8.0
ev = hf_db > thr
segs = []
i = 0
while i < len(ev):
    if ev[i]:
        j = i
        while j < len(ev) and ev[j]:
            j += 1
        segs.append((t0 + i * 0.01, (j - i) * 10))
        i = j
    else:
        i += 1
print("events hf>median+8dB: %d" % len(segs))
for t, d in segs[:40]:
    print("  EV @%.2fs dur=%dms" % (t, d))
if len(segs) > 2:
    ts = np.array([s[0] for s in segs])
    d = np.diff(ts)
    print("event intervals (ms): %s" % " ".join("%.0f" % (v * 1000) for v in d[:20]))
    if len(d) >= 3:
        ac = np.correlate(d - d.mean(), d - d.mean(), 'full')[len(d) - 1:]
        ac = ac / (ac[0] + 1e-12)
        best = np.argsort(ac[1:])[::-1][:5] + 1
        print("interval autocorr top lags(samples): %s" % [(int(b), round(float(ac[b]), 2)) for b in best])

# 持续段检测：连续 100ms 以上 hf 抬升
thr2 = med_hf + 4.0
ev2 = hf_db > thr2
i = 0; runs = []
while i < len(ev2):
    if ev2[i]:
        j = i
        while j < len(ev2) and ev2[j]:
            j += 1
        if (j - i) >= 10:
            runs.append((t0 + i * 0.01, (j - i) * 10))
        i = j
    else:
        i += 1
print("sustained (>100ms) hf>median+4dB: %d" % len(runs))
for t, d in runs[:20]:
    print("  RUN @%.2fs dur=%dms" % (t, d))

# ASCII 包络（每 100ms 一个字符高度）
step = 10
k2 = len(hf_db) // step
if k2 > 0:
    arr = hf_db[:k2 * step].reshape(k2, step).mean(axis=1)
    lo, hi_ = arr.min(), arr.max()
    ch_map = " .:-=+*#%@"
    line = ""
    for v in arr:
        q = (v - lo) / (hi_ - lo + 1e-9)
        line += ch_map[min(len(ch_map) - 1, int(q * (len(ch_map) - 1)))]
    print("HF envelope (100ms/char, lo=%.1f hi=%.1f dB):" % (lo, hi_))
    for i in range(0, len(line), 100):
        print("  %6.1fs |%s" % (t0 + i * 0.1, line[i:i + 100]))
