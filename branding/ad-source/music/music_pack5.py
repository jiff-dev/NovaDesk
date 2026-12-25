# Original music + sound effects for the short ads v1..v6 (no outside samples).
# python3 music_pack5.py OUTDIR
from synth import *
OUT = sys.argv[1]
F = lambda n: 440 * 2 ** ((n - 69) / 12)

def track(dur):
    return buf(dur + .5), buf(dur + .5)

def finish(m, s, name, dur, mg=.9, sg=.8):
    master(m * mg + s * sg, f'{OUT}/{name}.wav', fade_in=.02, fade_out=1.0)

def groove(m, t0, t1, bpm, prog, lead=None, swing=0, kickp=(0, 4), clapp=(2, 6), arp=True, bassp=(0, 3, 4), gain=1.0):
    s8 = 60 / bpm / 2; bar = s8 * 8; t = t0; b = 0
    while t < t1:
        root, ch = prog[b % len(prog)]
        add(m, t, pad([F(n) for n in ch[:3]], bar), .14 * gain)
        for i in range(8):
            ts = t + i * s8 + (swing * s8 if i % 2 else 0)
            if ts >= t1: break
            if arp: add(m, ts, pluck(F(ch[(i * 2) % len(ch)] + 12), .4), .26 * gain, (-.4 if i % 2 else .4))
            add(m, ts, hat(), (.28 if i % 2 else .15) * gain, .3)
            if i in bassp: add(m, ts, b808(F(root - 24), .4), .5 * gain)
            if i in kickp: add(m, ts, kick(), .8 * gain)
            if i in clapp: add(m, ts, clap(), .42 * gain)
        if lead:
            for j, n in enumerate(lead[b % len(lead)]):
                if n: add(m, t + j * 2 * s8, bell(F(n), .6, .6), .16 * gain, .2)
        t += bar; b += 1

# v1: Mom's texts. Cute, bouncy, 104 BPM, message pops.
D = 17.0; m, s = track(D)
groove(m, 0, 13.0, 104, [(60, [60, 64, 67, 72]), (57, [57, 60, 64, 69]), (53, [53, 57, 60, 65]), (55, [55, 59, 62, 67])], swing=.18, clapp=(2, 6), gain=.8)
add(m, 7.4, whoosh(.5, False), .3)
for at in [.3, 1.3, 2.3, 5.0, 6.7, 9.0, 9.9, 11.9]: add(s, at, pop(.16, 1100, 600), .5)
for at in [3.6, 5.9, 11.1]: add(s, at, pop(.14, 700, 1200), .45)
add(s, 9.0, ding(1318.5, 1.0), .5)
add(m, 13.0, pad([F(60), F(64), F(67), F(72)], 4.0), .3)
for d, n in [(0, 72), (.2, 76), (.4, 79), (.7, 84)]: add(m, 13.1 + d, bell(F(n), 1.5), .32)
finish(m, s, 'v1', D)

# v2: 30-second fix. Tense, fast 140 BPM synth, clock ticks, typing.
D = 17.0; m, s = track(D)
groove(m, .4, 11.6, 140, [(57, [57, 60, 64]), (57, [57, 60, 64]), (53, [53, 57, 60]), (55, [55, 59, 62])], kickp=(0, 2, 4, 6), clapp=(4,), bassp=(0, 1, 2, 3, 4, 5, 6, 7), gain=.75)
k = .4
while k < 11.6: add(s, k, click(.015), .35); k += 23 / 30 * (11.2 / 23)
for at in [.5, 2.4, 5.0, 6.8, 8.2]:
    for j in range(8): add(s, at + j * .045, click(.012), .25)
for at in [1.4, 6.2, 7.6, 9.8]: add(s, at, ding(1567.98, .5), .35)
add(s, 11.7, impact(1.0), .6); add(s, 11.75, ding(2093, 1.2), .45)
add(m, 13.6, pad([F(57), F(64), F(69), F(72)], 3.4), .28)
for d, n in [(0, 69), (.15, 72), (.3, 76), (.6, 81)]: add(m, 13.7 + d, bell(F(n), 1.4), .3)
finish(m, s, 'v2', D)

# v3: scam warning. Dark, tense pulse; alarm; resolves to bright major for "real help".
D = 19.0; m, s = track(D)
add(s, .1, impact(1.0), .5)
tb = tt(.5)
for at in [.15, .75]: add(s, at, np.sin(2 * np.pi * (700 + 250 * np.sin(2 * np.pi * 6 * tb)) * tb) * np.exp(-tb * 3) * .25, .6)
groove(m, 2.4, 11.4, 92, [(50, [50, 53, 57]), (46, [46, 50, 53]), (48, [48, 52, 55]), (45, [45, 49, 52])], arp=False, kickp=(0, 3, 4), clapp=(4,), gain=.85)
for at in [2.4, 5.4, 8.4]: add(s, at, impact(.8), .55); add(s, at, whoosh(.3, False), .3)
add(s, 11.2, whoosh(.5, True), .4)
groove(m, 11.4, 15.9, 112, [(60, [60, 64, 67, 72]), (65, [65, 69, 72, 77]), (67, [67, 71, 74, 79])], gain=.85)
for i in range(4): add(s, 12.1 + i * .55, ding(1046.5 * 2 ** (i * 2 / 12), .5), .4)
add(m, 15.9, pad([F(60), F(67), F(72), F(76)], 3.5), .3); add(s, 15.9, impact(.9), .45)
finish(m, s, 'v3', D)

# v4: 5 tweaks. Lo-fi, 84 BPM, soft, a toggle click on each switch.
D = 18.0; m, s = track(D)
groove(m, 0, 15.2, 84, [(62, [62, 65, 69, 72]), (55, [55, 59, 62, 65]), (60, [60, 64, 67, 71]), (57, [57, 60, 64, 67])], swing=.22, kickp=(0, 5), clapp=(4,), gain=.75)
for i in range(5):
    a = 2.4 + i * 2.55
    add(s, a, whoosh(.25, False), .25); add(s, a + 1.5, click(.03), .8); add(s, a + 1.55, pop(.1, 900, 1400), .35)
add(s, 15.15, impact(.7), .4)
for k in range(12): add(s, 15.45 + k * .06, click(.012), .3)
add(m, 15.2, pad([F(62), F(65), F(69), F(72)], 3.0), .3)
finish(m, s, 'v4', D)

# v5: then vs now. Chiptune-ish square melody vs modern beat together, VS stinger.
D = 15.0; m, s = track(D)
def sq(f, dur, duty=.5):
    t = tt(dur); x = np.where((t * f) % 1 < duty, 1.0, -1.0)
    return filt(x, 'lowpass', 6000) * np.exp(-t / (dur * .6)) * np.clip(t / .003, 0, 1) * .18
add(s, .1, impact(.8), .5); add(s, .15, pop(.2, 400, 1200), .4)
mel = [72, 76, 79, 76, 74, 77, 81, 77, 72, 76, 79, 84, 83, 79, 76, 74]
s8 = 60 / 120 / 2
for i in range(int(10.8 / s8)):
    add(m, .4 + i * s8, sq(F(mel[i % 16]), s8 * .9, .25), .5, -.5)
groove(m, .4, 11.2, 120, [(60, [60, 64, 67, 71]), (57, [57, 60, 64, 67]), (53, [53, 57, 60, 64]), (55, [55, 59, 62, 65])], arp=False, gain=.7)
for i in range(5): add(s, .4 + i * 1.6, click(.03), .5)
for i in range(4): add(s, 1.2 + i * 1.4, pop(.14, 800, 1300), .4)
add(s, 6.0, ding(1318.5, .8), .4)
add(m, 11.2, pad([F(60), F(64), F(67), F(72)], 3.6), .32); add(s, 11.2, impact(1.0), .5)
for d, n in [(0, 72), (.2, 76), (.4, 79), (.7, 84)]: add(m, 11.3 + d, bell(F(n), 1.4), .3)
finish(m, s, 'v5', D)

# v6: Christmas bingo. Original festive melody, sleigh bells, a stamp on each square.
D = 15.0; m, s = track(D)
bpm = 132; s8 = 60 / bpm / 2
groove(m, .3, 9.6, bpm, [(60, [60, 64, 67, 72]), (65, [65, 69, 72, 77]), (67, [67, 71, 74, 79]), (60, [60, 64, 67, 72])], arp=False, gain=.8)
tune = [76, 79, 81, 79, 76, 74, 72, None, 74, 76, 79, 76, 74, 72, 74, None]
for i in range(int(9.3 / s8)):
    n = tune[i % 16]
    if n: add(m, .3 + i * s8, bell(F(n), .5, .8), .28, .15)
    add(m, .3 + i * s8, sleigh(), .22, -.3)
for k in range(9): add(s, 1.4 + k * .78, impact(.35), .35); add(s, 1.42 + k * .78, pop(.12, 300, 120), .5)
add(s, 1.4 + 8 * .78 + .35, ding(1567.98, 1.2), .5); add(s, 1.4 + 8 * .78 + .35, whoosh(.4, True), .3)
add(m, 9.64, pad([F(60), F(64), F(67), F(72)], 4.5), .3)
for d, n in [(0, 72), (.25, 76), (.5, 79), (.9, 84)]: add(m, 9.75 + d, bell(F(n), 1.6), .32)
for k in range(10): add(m, 9.7 + k * .3, sleigh(), .15)
finish(m, s, 'v6', D)
