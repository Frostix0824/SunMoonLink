# 0.3-06s：PCM 数字静音（全零）段扫描
# 用法：python dxscan.py <pcm 文件> [最短段毫秒，默认 2]
# 输出：时长、空档段数、每段起点/长度（毫秒）。仅内部筛查，不替代人耳终判。
import sys
import numpy as np

path = sys.argv[1]
min_ms = int(sys.argv[2]) if len(sys.argv) > 2 else 2

frame_ms = 5  # 06 系列一律 5 ms/包（48 kHz，240 采样）
per_frame = 48000 * frame_ms // 1000

a = np.fromfile(path, dtype='<i2').reshape(-1, 2)
n = len(a) // per_frame
if n == 0:
    print(f"{path}: 空文件")
    sys.exit(0)

zero = (np.abs(a[:n * per_frame]).max(axis=1) == 0).reshape(n, per_frame).all(axis=1)

runs, i = [], 0
while i < n:
    if zero[i]:
        j = i
        while j < n and zero[j]:
            j += 1
        start_ms, len_ms = i * frame_ms, (j - i) * frame_ms
        if len_ms >= min_ms:
            runs.append((start_ms, len_ms))
        i = j
    else:
        i += 1

print(f"{path}: 时长={n * frame_ms / 1000:.1f}s 空档段数={len(runs)}（阈值 {min_ms} ms）")
for s, l in runs[:50]:
    print(f"  {s / 1000:.3f}s 长{l}ms")
if len(runs) > 50:
    print(f"  ... 其余 {len(runs) - 50} 段略")
