# 0.10 卡6 取证：两张 PNG 逐像素比对（可限定矩形 / 多个排除遮罩区 / 阈值）
# 用法： python diff.py A.png B.png [--rect x,y,w,h] [--mask x,y,w,h ...] [--thr N]
import sys, json
from PIL import Image
import numpy as np

a = np.array(Image.open(sys.argv[1]).convert('RGB'), dtype=np.int16)
b = np.array(Image.open(sys.argv[2]).convert('RGB'), dtype=np.int16)
if a.shape != b.shape:
    print('size_mismatch', a.shape, b.shape); sys.exit(0)
H, W, _ = a.shape
rect = None; masks = []; thr_list = [0, 8, 16, 24]
args = sys.argv[3:]
i = 0
while i < len(args):
    if args[i] == '--rect':
        rect = [int(v) for v in args[i+1].split(',')]; i += 2
    elif args[i] == '--mask':
        masks.append([int(v) for v in args[i+1].split(',')]); i += 2
    elif args[i] == '--thr':
        thr_list = [int(args[i+1])]; i += 2
    else:
        i += 1
x0, y0, w, h = rect if rect else (0, 0, W, H)
x0 = max(0, x0); y0 = max(0, y0); w = min(w, W - x0); h = min(h, H - y0)
sub = np.abs(a[y0:y0+h, x0:x0+w] - b[y0:y0+h, x0:x0+w])
valid = np.ones((h, w), dtype=bool)
for mx, my, mw, mh in masks:
    xs = max(0, mx - x0); xe = min(w, mx + mw - x0)
    ys = max(0, my - y0); ye = min(h, my + mh - y0)
    if xe > xs and ye > ys:
        valid[ys:ye, xs:xe] = False
mxch = sub.max(axis=2)
out = {'rect': [x0, y0, w, h], 'masks': masks, 'total': int(valid.sum())}
for t in thr_list:
    d = (mxch > t) & valid
    n = int(d.sum())
    e = {'thr': t, 'pixels': n, 'maxChannelDelta': int(mxch[valid].max()) if valid.any() else 0}
    if n:
        ys, xs = np.nonzero(d)
        e['bbox'] = [int(x0 + xs.min()), int(y0 + ys.min()), int(xs.max() - xs.min() + 1), int(ys.max() - ys.min() + 1)]
    out['thr%d' % t] = e
print(json.dumps(out, ensure_ascii=False))
