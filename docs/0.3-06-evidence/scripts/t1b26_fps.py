"""VSTAT 口径：fps 均值 + 尾部（>500ms 帧间隔次数、最长）。禁止用中位数。

用法：python t1b26_fps.py <raw.log>
"""
import re
import sys

rows = []
with open(sys.argv[1], encoding="utf-8", errors="ignore") as f:
    for line in f:
        if not line.startswith("VSTAT"):
            continue
        m = re.search(r"帧率=([\d.]+)", line)
        g = re.search(r"gap=(\d+)", line)
        if m:
            rows.append((float(m.group(1)), int(g.group(1)) if g else 0))

fps = [r[0] for r in rows]
gaps = [r[1] for r in rows]
print("VSTAT 窗=%d  fps 均值=%.2f  min=%.1f  max=%.1f" % (
    len(fps), sum(fps) / len(fps), min(fps), max(fps)))
over = [g for g in gaps if g > 500]
print("窗口内 >500ms 帧间隔：出现在 %d 个窗口，最长单窗 gap=%d ms" % (
    sum(1 for g in gaps if g > 500), max(gaps) if gaps else 0))
print("说明：gap 为窗口内最大帧间隔(ms)；尾部按窗口计数，最长取单窗最大值。")
