import sys, json, wave
import numpy as np
import soundcard as sc

OUT = sys.argv[1]
DUR = float(sys.argv[2]) if len(sys.argv) > 2 else 10.0
RATE = 48000

spk = sc.default_speaker()
print("default speaker:", spk.name, flush=True)
rec = sc.get_microphone(id=str(spk.name), include_loopback=True)

frames = []
with rec.recorder(samplerate=RATE, channels=2, blocksize=4800) as r:
    need = int(RATE * DUR)
    got = 0
    while got < need:
        blk = r.record(numframes=4800)
        frames.append(blk)
        got += len(blk)
data = np.concatenate(frames, axis=0)[:need]
data = np.clip(data, -1.0, 1.0)

pcm = (data * 32767.0).astype(np.int16)
with wave.open(OUT, "wb") as w:
    w.setnchannels(2)
    w.setsampwidth(2)
    w.setframerate(RATE)
    w.writeframes(pcm.tobytes())

mono = data.mean(axis=1)
rms = float(np.sqrt(np.mean(mono ** 2)))
rms_db = 20 * np.log10(rms) if rms > 0 else -999.0
peak = float(np.max(np.abs(mono)))
peak_db = 20 * np.log10(peak) if peak > 0 else -999.0

# 静音判定：逐采样幅值低于 -60 dBFS（0.001）
thr = 10 ** (-60 / 20.0)
silent = np.abs(mono) < thr
sil_ratio = float(silent.mean())
# 最长连续静音段
if silent.any():
    idx = np.flatnonzero(np.diff(np.concatenate(([0], silent.astype(np.int8), [0]))))
    spans = idx.reshape(-1, 2)
    longest = int((spans[:, 1] - spans[:, 0]).max())
else:
    longest = 0
longest_ms = longest * 1000.0 / RATE

# 100ms 能量包络断点：相邻窗口能量差 > 6 dB 记一次
win = int(RATE * 0.1)
n = len(mono) // win
env = []
for i in range(n):
    seg = mono[i * win:(i + 1) * win]
    e = float(np.sqrt(np.mean(seg ** 2)))
    env.append(20 * np.log10(e) if e > 0 else -120.0)
env = np.array(env)
d = np.abs(np.diff(env))
breaks = int((d > 6).sum())
non_silent_wins = int((env > -60).sum())

print(json.dumps({
    "file": OUT,
    "duration_s": round(len(mono) / RATE, 3),
    "rate": RATE,
    "channels": 2,
    "rms_dbfs": round(rms_db, 2),
    "peak_dbfs": round(peak_db, 2),
    "silence_ratio": round(sil_ratio, 4),
    "longest_silence_ms": round(longest_ms, 1),
    "envelope_windows_100ms": n,
    "non_silent_windows": non_silent_wins,
    "breakpoints_gt6dB": breaks,
    "env_min_db": round(float(env.min()), 1),
    "env_max_db": round(float(env.max()), 1),
}, ensure_ascii=False))
