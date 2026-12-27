# Original music + sound effects for the 13 daily tip videos (d01..d13), all 15 s, same timing
# (tips.js). Each video gets its own tempo, chords, groove and lead so they don't sound the same.
# python3 music_daily.py OUTDIR
from synth import *
OUT = sys.argv[1]
F = lambda n: 440 * 2 ** ((n - 69) / 12)
PROGS = [
    [(57, [57, 60, 64, 69]), (53, [53, 57, 60, 65]), (48, [48, 52, 55, 60]), (55, [55, 59, 62, 67])],
    [(60, [60, 64, 67, 71]), (57, [57, 60, 64, 67]), (62, [62, 65, 69, 72]), (55, [55, 59, 62, 65])],
    [(62, [62, 65, 69, 72]), (58, [58, 62, 65, 69]), (60, [60, 64, 67, 70]), (57, [57, 61, 64, 67])],
    [(64, [64, 67, 71, 74]), (60, [60, 64, 67, 71]), (62, [62, 66, 69, 72]), (59, [59, 62, 66, 69])],
    [(55, [55, 59, 62, 66]), (52, [52, 55, 59, 62]), (60, [60, 64, 67, 71]), (62, [62, 66, 69, 72])],
]
STYLE = [  # bpm, prog, swing, arp, kicks, claps
    (118, 0, 0, True, (0, 4), (2, 6)), (96, 1, .2, True, (0, 5), (4,)), (128, 2, 0, False, (0, 2, 4, 6), (4,)),
    (104, 3, .15, True, (0, 3, 4), (2, 6)), (88, 4, .25, True, (0, 5), (4,)), (122, 1, 0, True, (0, 4), (2, 6)),
    (132, 0, 0, True, (0, 2, 4, 6), (2, 6)), (110, 2, .18, False, (0, 3, 4), (4,)), (100, 3, .2, True, (0, 5), (2, 6)),
    (124, 4, 0, False, (0, 4), (2, 6)), (92, 0, .22, True, (0, 5), (4,)), (114, 3, 0, True, (0, 3, 4), (2, 6)),
    (120, 2, .1, True, (0, 4), (2, 6)),
]
D = 15.0
for idx, (bpm, pi, swing, arp, kicks, claps) in enumerate(STYLE):
    m, s = buf(D + .5), buf(D + .5)
    prog = PROGS[pi]
    s8 = 60 / bpm / 2; bar = s8 * 8; t = 0.0; b = 0
    add(m, 0, pad([F(n) for n in prog[0][1][:3]], 2.8), .22)
    t = 2.7
    while t < 12.7:
        root, ch = prog[b % 4]
        add(m, t, pad([F(n) for n in ch[:3]], bar), .13)
        for i in range(8):
            ts = t + i * s8 + (swing * s8 if i % 2 else 0)
            if ts >= 12.7: break
            if arp: add(m, ts, pluck(F(ch[(i * 3 + idx) % 4] + 12), .4), .24, (-.4 if i % 2 else .4))
            elif i % 2 == 0: add(m, ts, bell(F(ch[(i // 2) % 4] + 12), .5, .5), .16, .2)
            add(m, ts, hat(), .26 if i % 2 else .14, .3)
            if i in (0, 3, 4, 7): add(m, ts, b808(F(root - 24), .4), .5)
            if i in kicks: add(m, ts, kick(), .8)
            if i in claps: add(m, ts, clap(), .4)
        t += bar; b += 1
    add(s, .2, pop(.18, 500, 1100), .5)
    add(s, 2.65, whoosh(.3, False), .35)
    for k in range(3): add(s, 3.4 + k * 1.7, pop(.14, 800 + k * 150, 1300 + k * 150), .45)
    add(s, 9.5, whoosh(.3, True), .3)
    add(s, 10.95, click(), .9)
    add(s, 11.2, ding(1046.5 * 2 ** ((idx % 5) / 12), .9), .45)
    add(s, 12.65, impact(.9), .45)
    root = prog[0][0]
    add(m, 12.7, pad([F(root), F(root + 4), F(root + 7), F(root + 12)], 2.8), .3)
    for d, n in [(0, 12), (.2, 16), (.4, 19), (.7, 24)]: add(m, 12.8 + d, bell(F(root + n), 1.3), .28)
    add(s, 13.8, pop(.18, 900, 400), .5)
    master(m * .9 + s * .8, f'{OUT}/d{idx + 1:02d}.wav', fade_in=.02, fade_out=.9)
