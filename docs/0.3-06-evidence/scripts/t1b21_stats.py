"""0.3-06h V 验收：从 T1b21 的客户端日志与落盘 PCM 里数客观量。

数四样：
  1) >150 ms 静音段个数（100 ms 窗，-50 dBFS 以下算静音）
  2) 100 ms RMS 波动（T1b21 段内，dB 域标准差，对应 06g 的 V4 口径）
  3) fps：recv 行的均值 + 尾部（VSTAT 的 gap= 最大值、冻结诊断有没有触发）
  4) ASTAT 全窗统计：ring min/max、pmax>200 窗数、trim/realigns/und 合计、ppm/resamp 范围

用法： python t1b21_stats.py <pcm> <client.log>
"""

import array
import math
import re
import sys

RATE, CH = 48000, 2
WIN_MS = 100
WIN_FRAMES = RATE * WIN_MS // 1000

FPS_RE = re.compile(r'recv: lastPktAgo=\d+ms bytes=\d+ q=\d+ fps=([\d.]+)')
VSTAT_RE = re.compile(r'VSTAT recv=\d+ req=\d+ err=\d+ gap=(\d+)')
ASTAT_RE = re.compile(
    r'ASTAT recv=(\d+) pkt=(\d+) lost=(\d+) plc=(\d+) dec=(\d+) stall=(\d+) '
    r'reopen=(\d+) trim=(\d+) realigns=(\d+)/(\d+)'
    r'(?: fade=(\d+) jbuf=(\d+)/(\d+))?'
    r'(?: ring=(\d+))?(?: ppm=(-?\d+))?(?: resamp=(-?\d+))?'
    r'(?: pgap max=(\d+) p95=(\d+) n>100ms=(\d+))?'
    r' buf=(-?\d+)/(-?\d+)/(-?\d+)')


def pcm_windows(path):
    env = []
    with open(path, 'rb') as f:
        while True:
            buf = f.read(WIN_FRAMES * CH * 2)
            if not buf:
                break
            a = array.array('h')
            a.frombytes(buf[:len(buf) - (len(buf) % 2)])
            if len(a) < 2:
                break
            s = 0.0
            for v in a:
                s += v * v
            rms = math.sqrt(s / len(a))
            env.append(20.0 * math.log10(rms / 32768.0) if rms > 1e-9 else -120.0)
    return env


def main():
    pcm, log = sys.argv[1], sys.argv[2]
    env = pcm_windows(pcm)
    # 静音段：连续静音窗 ≥2 个（=150 ms 起算，因为单窗 100 ms 不足 150，两窗=200 ms）
    th = -50.0
    runs = []
    start = None
    for i, e in enumerate(env):
        if e <= th:
            if start is None:
                start = i
        else:
            if start is not None:
                runs.append((start, i - start))
                start = None
    if start is not None:
        runs.append((start, len(env) - start))
    long_sil = [r for r in runs if r[1] * WIN_MS >= 150]

    # RMS 波动：跳过前 1 s 与末尾
    body = env[10:-10] if len(env) > 40 else env
    mean = sum(body) / len(body)
    var = sum((x - mean) ** 2 for x in body) / len(body)
    std = math.sqrt(var)

    fps = []
    vgap = []
    astat = []
    frozen = 0
    with open(log, 'r', encoding='utf-8', errors='replace') as f:
        for line in f:
            m = FPS_RE.search(line)
            if m:
                fps.append(float(m.group(1)))
            m = VSTAT_RE.search(line)
            if m:
                vgap.append(int(m.group(1)))
            if '冻结诊断' in line:
                frozen += 1
            m = ASTAT_RE.search(line)
            if m:
                astat.append({k: int(m.group(i)) if m.group(i) else None for k, i in (
                    ('pkt', 2), ('lost', 3), ('plc', 4), ('dec', 5), ('stall', 6),
                    ('reopen', 7), ('trim', 8), ('realigns', 10),
                    ('ring', 14), ('ppm', 15), ('resamp', 16), ('pgap', 17), ('pgap_n', 19))})

    print('== PCM（%s）==' % pcm)
    print('  100 ms 窗数        : %d（%.1f s）' % (len(env), len(env) / 10.0))
    print('  中位电平           : %.2f dBFS' % sorted(env)[len(env) // 2])
    print('  >150 ms 静音段     : %d 段' % len(long_sil))
    if long_sil:
        worst = max(long_sil, key=lambda r: r[1])
        print('  最长静音           : %d ms（第 %.1f s 起）' % (worst[1] * WIN_MS, worst[0] / 10.0))
        print('  前 5 段            : %s' % ', '.join(
            '%.1fs/%dms' % (r[0] / 10.0, r[1] * WIN_MS) for r in long_sil[:5]))
    print('  100 ms RMS 波动    : %.2f dB（均值 %.2f dBFS，去头尾各 1 s）' % (std, mean))

    print('== fps ==')
    if fps:
        print('  recv 样本          : %d' % len(fps))
        print('  均值               : %.2f fps' % (sum(fps) / len(fps)))
        print('  最小 / 最大        : %.1f / %.1f' % (min(fps), max(fps)))
        z = sum(1 for v in fps if v == 0)
        print('  fps=0 样本         : %d（%.1f%%）' % (z, 100.0 * z / len(fps)))
    if vgap:
        print('  VSTAT gap 最大     : %d ms（%d 个 VSTAT 窗）' % (max(vgap), len(vgap)))
        print('  VSTAT gap >500     : %d 窗' % sum(1 for v in vgap if v > 500))
    print('  冻结诊断触发       : %d 次' % frozen)

    print('== ASTAT ==')
    if astat:
        rings = [r['ring'] for r in astat if r['ring'] is not None]
        print('  窗数               : %d' % len(astat))
        if rings:
            print('  ring min/max       : %d / %d' % (min(rings), max(rings)))
        print('  pgap max 最大      : %d ms' % max(r['pgap'] or 0 for r in astat))
        print('  pgap>200 的窗      : %d' % sum(1 for r in astat if (r['pgap'] or 0) > 200))
        print('  n>100ms 合计       : %d' % sum(r['pgap_n'] or 0 for r in astat))
        print('  trim 合计          : %d ms' % sum(r['trim'] or 0 for r in astat))
        print('  realigns 末值      : %d' % (astat[-1]['realigns'] or 0))
        print('  stall/reopen 末值  : %d / %d' % (astat[-1]['stall'] or 0, astat[-1]['reopen'] or 0))
        print('  lost 末值          : %d' % (astat[-1]['lost'] or 0))
        ppms = [r['ppm'] for r in astat if r['ppm'] is not None]
        if ppms:
            print('  ppm min/max        : %d / %d' % (min(ppms), max(ppms)))
            print('  ppm 后半段 min/max : %d / %d' % (min(ppms[len(ppms) // 2:]), max(ppms[len(ppms) // 2:])))


if __name__ == '__main__':
    main()
