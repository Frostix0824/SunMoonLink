import sys, wave, numpy as np

pcm_path, wav_path = sys.argv[1], sys.argv[2]
FS = 48000
raw = np.fromfile(pcm_path, dtype='<i2')
raw = raw[: (len(raw) // 2) * 2]
st = raw.reshape(-1, 2).astype(np.float32) / 32768.0
mono = st.mean(axis=1)
n = len(mono)
dur = n / FS

# wav (16 bit stereo)
with wave.open(wav_path, 'wb') as w:
    w.setnchannels(2); w.setsampwidth(2); w.setframerate(FS)
    w.writeframes(raw.tobytes())

print("pcm=%s dur=%.2fs samples=%d" % (pcm_path, dur, n))

# RMS per 1 ms
ms = FS // 1000
m = (n // ms) * ms
fr = mono[:m].reshape(-1, ms)
rms1 = np.sqrt((fr ** 2).mean(axis=1))
med = float(np.median(rms1))
print("median_rms_1ms=%.5f (%.1f dBFS)" % (med, 20 * np.log10(max(med, 1e-9))))
thr = max(med * 0.05, 1e-5)
sil = rms1 < thr

# segments of silence >= 150ms
segs = []
i = 0
while i < len(sil):
    if sil[i]:
        j = i
        while j < len(sil) and sil[j]:
            j += 1
        if (j - i) >= 150:
            segs.append((i / 1000.0, (j - i)))
        i = j
    else:
        i += 1
print("silence_segments_ge150ms=%d" % len(segs))
for t, d in segs[:40]:
    print("  SIL @%.3fs len=%dms" % (t, d))
# longest any-length silence
longest = 0; longest_at = 0.0
i = 0
while i < len(sil):
    if sil[i]:
        j = i
        while j < len(sil) and sil[j]:
            j += 1
        if (j - i) > longest:
            longest = j - i; longest_at = i / 1000.0
        i = j
    else:
        i += 1
print("longest_silence=%dms @%.3fs (threshold=%.6f)" % (longest, longest_at, thr))

# 100 ms window RMS stats
w100 = FS // 10
k = (n // w100)
r100 = np.sqrt((mono[: k * w100].reshape(k, w100) ** 2).mean(axis=1))
print("rms100 min=%.5f p05=%.5f med=%.5f p95=%.5f max=%.5f" % (
    r100.min(), np.percentile(r100, 5), np.median(r100), np.percentile(r100, 95), r100.max()))

# pitch tracking: 8192-sample hop 4096, parabolic-free peak
N = 8192
hop = 4096
win = np.hanning(N)
freqs = np.fft.rfftfreq(N, 1 / FS)
band = (freqs > 600) & (freqs < 720)
idx = np.where(band)[0]
peaks = []
for s in range(0, max(0, n - N), hop):
    seg = mono[s:s + N]
    sp = np.abs(np.fft.rfft(seg * win))
    j = idx[np.argmax(sp[idx])]
    # parabolic interpolation in log magnitude
    if 0 < j < len(sp) - 1:
        a, b, c = np.log(sp[j - 1] + 1e-12), np.log(sp[j] + 1e-12), np.log(sp[j + 1] + 1e-12)
        d = 0.5 * (a - c) / (a - 2 * b + c) if (a - 2 * b + c) != 0 else 0.0
        f = (j + d) * FS / N
    else:
        f = j * FS / N
    peaks.append((s / FS, f, sp[j]))
pk = np.array([(t, f) for t, f, _ in peaks])
base = float(np.median(pk[:, 1]))
dev = (pk[:, 1] - base) / base * 100.0
print("pitch_base=%.2fHz median_abs_dev=%.3f%% max_abs_dev=%.3f%% p99=%.3f%%" % (
    base, np.median(np.abs(dev)), np.abs(dev).max(), np.percentile(np.abs(dev), 99)))
# count of windows beyond 0.5%
over = np.where(np.abs(dev) > 0.5)[0]
print("windows_over_0.5pct=%d" % len(over))
# groups of over-threshold
if len(over):
    groups = []
    cur = [over[0]]
    for x in over[1:]:
        if x - cur[-1] <= 2:
            cur.append(x)
        else:
            groups.append(cur); cur = [x]
    groups.append(cur)
    for g in groups[:30]:
        print("  PITCH t=%.2f-%.2fs maxdev=%.3f%% dur=%.2fs" % (
            pk[g[0], 0], pk[g[-1], 0] + N / FS, dev[g][np.argmax(np.abs(dev[g]))],
            (pk[g[-1], 0] + N / FS) - pk[g[0], 0]))

# pitch right after each silence segment (settle time to <=0.5%)
for t, d in segs[:20]:
    t0 = t + d / 1000.0
    sel = [(px[0], dv) for (px, dv) in zip(pk, dev) if t0 - 0.2 <= px[0] <= t0 + 1.5]
    if sel:
        mx = max(abs(v) for _, v in sel)
        settle = None
        for tt, v in sel:
            if tt >= t0 and abs(v) <= 0.5:
                settle = tt - t0
                if all(abs(vv) <= 0.5 for t2, vv in sel if t2 >= tt):
                    break
        print("  AFTER_SIL @%.2fs maxdev=%.3f%% settle=%.2fs" % (t0, mx, -1 if settle is None else settle))
