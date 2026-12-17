"""生成 wav >10kHz 高频能量对比图（SVG）。

用法: hf_compare_svg.py out.svg t0 t1 label:wav [label:wav ...]
度量与 hf_click.py 一致：10 ms 窗、rfft、>10 kHz 能量（dB），减去各自全段中位后画图。
横轴时间，纵轴 = 高出本底的 dB，尖峰即"咔/滋啦"。
"""
import sys
import wave

import numpy as np


def load(path):
    with wave.open(path, 'rb') as w:
        sr, ch, n = w.getframerate(), w.getnchannels(), w.getnframes()
        raw = w.readframes(n)
    a = np.frombuffer(raw, dtype='<i2').astype(np.float32) / 32768.0
    if ch > 1:
        a = a.reshape(-1, ch).mean(axis=1)
    return a, sr


def hf_curve(a, sr, win_ms=10.0):
    step = int(sr * win_ms / 1000.0)
    m = (len(a) // step) * step
    frames = a[:m].reshape(-1, step) * np.hanning(step)
    spec = np.abs(np.fft.rfft(frames, axis=1)) ** 2
    freqs = np.fft.rfftfreq(step, 1.0 / sr)
    mask = freqs > 10000
    e = spec[:, mask].sum(axis=1) / step + 1e-20
    db = 10 * np.log10(e)
    return np.arange(len(db)) * win_ms / 1000.0, db


def main():
    out = sys.argv[1]
    t0, t1 = float(sys.argv[2]), float(sys.argv[3])
    series = [s.split(':', 1) for s in sys.argv[4:]]
    data = []
    for label, path in series:
        a, sr = load(path)
        t, db = hf_curve(a, sr)
        base = np.median(db)
        keep = (t >= t0) & (t <= t1)
        data.append((label, t[keep], db[keep] - base, base))
    W, H = 1180, 420
    L, R, T, B = 78, 24, 46, 34
    pw, ph = W - L - R, H - T - B
    ymax = 60.0
    X = lambda t: L + (t - t0) / max(1e-9, (t1 - t0)) * pw
    Y = lambda v: T + ph - max(0.0, min(ymax, v)) / ymax * ph
    p = [f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}" viewBox="0 0 {W} {H}">',
         f'<rect width="{W}" height="{H}" fill="#ffffff"/>']
    for gv in range(0, 61, 10):
        y = Y(gv)
        p.append(f'<line x1="{L}" y1="{y:.1f}" x2="{L+pw}" y2="{y:.1f}" stroke="#e8e8e8"/>')
        p.append(f'<text x="{L-8}" y="{y+4:.1f}" font-size="11" fill="#666" text-anchor="end">+{gv}</text>')
    colors = ['#c62828', '#1565c0']
    for k, (label, t, v, base) in enumerate(data):
        pts = ' '.join(f'{X(x):.1f},{Y(y):.1f}' for x, y in zip(t, v))
        p.append(f'<polyline points="{pts}" fill="none" stroke="{colors[k % 2]}" stroke-width="1.3"/>')
    xt = t0
    tstep = 2 if (t1 - t0) <= 26 else max(1, int((t1 - t0) // 12))
    while xt <= t1:
        x = X(xt)
        p.append(f'<line x1="{x:.1f}" y1="{T}" x2="{x:.1f}" y2="{T+ph}" stroke="#f4f4f4"/>')
        p.append(f'<text x="{x:.1f}" y="{T+ph+18}" font-size="11" fill="#666" text-anchor="middle">{xt:.0f}s</text>')
        xt += tstep
    p.append(f'<text x="{L}" y="20" font-size="13" fill="#222">10 ms 窗 &gt;10 kHz 高频能量（高出本段中位，dB）</text>')
    p.append(f'<text x="{L}" y="36" font-size="11" fill="#777">尖峰越高 = 越像"咔/滋啦"；同一时刻只比高度、不比绝对值</text>')
    for k, (label, _, _, base) in enumerate(data):
        lx = L + k * 330
        p.append(f'<rect x="{lx}" y="{T+ph-16}" width="12" height="3" fill="{colors[k%2]}"/>')
        p.append(f'<text x="{lx+18}" y="{T+ph-10}" font-size="11" fill="#333">{label}</text>')
    p.append('</svg>')
    open(out, 'w', encoding='utf-8').write('\n'.join(p))
    print('wrote', out, '| bases:', ', '.join(f'{l}={b:.1f}dB' for l, _, _, b in data))


if __name__ == '__main__':
    main()
