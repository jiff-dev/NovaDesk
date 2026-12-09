from synth import *

T0, TL = 2.2, 2.4
ST = T0 + 6 * TL
EN = ST + 3.3
DUR = EN + 4.2
music = buf(DUR + .5)
sfx = buf(DUR + .5)
BPM = 100
q = 60 / BPM
s16 = q / 4
bar = 4 * q
F = lambda n: 440 * 2 ** ((n - 69) / 12)

CH = [[53, 57, 60, 64], [52, 55, 59, 62], [50, 53, 57, 60], [48, 52, 55, 59]]
BASS = [41, 40, 38, 36]
MEL = [[76, 72, 69, 72], [74, 71, 67, 71], [72, 69, 65, 69], [71, 67, 64, 67]]


def keys(notes, dur):
    out = None
    for n in notes:
        t = tt(dur)
        s = (np.sin(2 * np.pi * F(n) * t) + .35 * np.sin(2 * np.pi * F(n) * 2 * t) * np.exp(-t * 3)) * np.exp(-t * 1.3)
        s = s * np.minimum(1, t / .01)
        out = s if out is None else out + s
    return filt(out, 'lowpass', 2600) * .18


def vinyl(dur):
    t = tt(dur)
    n = filt(rng.normal(0, 1, len(t)), 'bandpass', [800, 5000]) * .015
    pops = (rng.random(len(t)) > .99985) * rng.normal(0, .5, len(t))
    return n + filt(pops, 'highpass', 1500)


def coin(dur=.45):
    a = bell(1975.5, dur, 1.2) * .6
    b = bell(2637, dur * .8, 1.2) * .6
    out = np.zeros(len(a))
    out[:len(a)] += a * (tt(dur) < .07)
    k = int(.07 * SR)
    m = min(len(b), len(out) - k)
    out[k:k + m] += b[:m]
    return out


def typing(dur, seed=0):
    out = np.zeros(int(SR * dur))
    r = np.random.default_rng(seed)
    t = 0
    while t < dur - .05:
        c = click(.04) * r.uniform(.4, .8)
        i = int(t * SR)
        out[i:i + len(c)] += c[:len(out) - i]
        t += r.uniform(.045, .09)
    return filt(out, 'lowpass', 6000)


add(music, 0, vinyl(DUR), .9)
add(music, 0, pad([F(53), F(57), F(60), F(64)], T0 + .2), .3)
add(sfx, .05, impact(.8), .6)
for i in range(3):
    add(sfx, .1 + i * .35, pop(.2, 700 + i * 200, 300), .5)
add(sfx, T0 - 1.0, whoosh(1.0), .55)

t = T0
b = 0
while t < DUR - .05:
    final = t >= EN - .01
    for i in range(16):
        ts = t + i * s16
        if ts >= DUR - .05:
            break
        sw = s16 * .12 if i % 2 == 1 else 0
        if i in (0, 7, 10):
            add(music, ts + sw, kick(.35, 120, 45, .9), .75)
        if i in (4, 12):
            add(music, ts + sw, snare(), .35)
            add(music, ts + sw, clap(), .25)
        add(music, ts + sw, hat(), (.22 if i % 2 == 0 else .12), .25)
        if final and i % 2 == 0:
            add(music, ts + sw, pluck(F(MEL[b % 4][(i // 2) % 4] + 12), q * .6), .18, .2)
    add(music, t, keys(CH[b % 4], bar), .9)
    add(music, t, b808(F(BASS[b % 4] - 12) * 2, bar * .6), .5)
    add(music, t + 6 * s16, b808(F(BASS[b % 4] - 12) * 2, bar * .3), .35)
    for j, n in enumerate(MEL[b % 4]):
        add(music, t + j * q, bell(F(n), .5, .5), .07, -.3)
    t += bar
    b += 1

for i in range(6):
    s = T0 + i * TL
    add(sfx, s, whoosh(.3, False), .35)
    add(sfx, s + .12, msg(), .5)
    add(sfx, s + .3, typing(.55, i), .55, .1)
    add(sfx, s + .9, whoosh(.5), .3)
    add(sfx, s + 1.45, ding(1046.5 * 2 ** (i / 12 * 2), .7), .3)
    add(sfx, s + 1.5, impact(.5), .5)
    add(sfx, s + 1.5, pop(.15, 300, 80), .6)
    add(sfx, s + 2.0, whoosh(.35, False), .3)
    add(sfx, s + 2.25, coin(), .45, .2)

for i in range(7):
    add(sfx, ST + .1 + i * .22, pop(.18, 600 + i * 90, 250), .45, (-1) ** i * .2)
add(sfx, ST, impact(.6), .4)
add(sfx, EN - .3, whoosh(.3), .55)
add(sfx, EN, impact(1.2), .85)
for n, d in [(65, 0), (69, .08), (72, .16), (76, .24)]:
    add(sfx, EN + d, bell(F(n + 12), 1.5), .35)

out = music * .8 + sfx
master(out[:int(DUR * SR)], '/tmp/claude-0/ad/day.wav', fade_out=.7)
from scipy.io import wavfile
wavfile.write('/tmp/claude-0/ad/day_sfx.wav', SR, sfx[:int(DUR * SR)].astype(np.float32))
print('ok', DUR)
