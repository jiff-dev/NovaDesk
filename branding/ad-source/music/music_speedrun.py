from synth import *

DUR = 15.6
music = buf(DUR + .5)
sfx = buf(DUR + .5)


def sq(f, dur, duty=.5, dec=None):
    t = tt(dur)
    s = np.where((t * f) % 1 < duty, 1.0, -1.0)
    s = filt(s, 'lowpass', 9000)
    e = np.exp(-t / dec) if dec else np.minimum(1, np.clip((dur - t) / .015, 0, 1))
    return s * e * np.clip(t / .003, 0, 1) * .25


def tri(f, dur):
    t = tt(dur)
    s = 2 * np.abs(2 * ((t * f) % 1) - 1) - 1
    return s * np.minimum(1, np.clip((dur - t) / .01, 0, 1)) * .5


def nkick(dur=.18):
    t = tt(dur)
    f = 50 + 200 * np.exp(-t * 40)
    return np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t * 16) * .9


def nsnare(dur=.14):
    t = tt(dur)
    return np.sign(rng.normal(0, 1, len(t))) * np.exp(-t * 22) * .3 + np.sin(2 * np.pi * 220 * t) * np.exp(-t * 35) * .3


def nhat(dur=.04):
    t = tt(dur)
    return filt(np.sign(rng.normal(0, 1, len(t))), 'highpass', 8000) * np.exp(-t * 90) * .25


F = lambda n: 440 * 2 ** ((n - 69) / 12)
BPM = 150
q = 60 / BPM
s16 = q / 4
bar = 4 * q
T0 = 1.6

for i, tb in enumerate([.45, .83, 1.21]):
    add(sfx, tb, sq(F(69), .18, .5, .08), 1.0)
add(sfx, 1.59, sq(F(81), .35, .5, .2), 1.0)
add(sfx, 1.59, sq(F(88), .35, .25, .2), .6)

prog = [(57, [57, 60, 64]), (53, [53, 57, 60]), (48, [48, 52, 55]), (55, [55, 59, 62])]
lead = [[76, None, 76, 79, None, 81, None, 79], [77, None, 76, 72, None, 74, None, 76], [79, None, 79, 81, None, 84, None, 83], [83, None, 81, 79, None, 74, None, 76]]
t = T0
b = 0
while t < 11.4:
    root, ch = prog[b % 4]
    for i in range(16):
        ts = t + i * s16
        if ts >= 11.4:
            break
        add(music, ts, sq(F(ch[i % 3] + 12), s16 * .9, .25, .06), .55, -.3)
        if i % 2 == 0:
            add(music, ts, tri(F(root - 12 + (12 if i % 4 == 2 else 0)), s16 * 1.8), .7)
            add(music, ts, nhat(), .5, .3)
        if i in (0, 6, 8):
            add(music, ts, nkick(), .9)
        if i in (4, 12):
            add(music, ts, nsnare(), .8)
    for j, n in enumerate(lead[b % 4]):
        if n:
            add(music, t + j * 2 * s16, sq(F(n), 2 * s16 * .95, .5, .25), .55, .2)
    t += bar
    b += 1

SPL = [3.6, 5.2, 6.9, 9.0]
for k, s in enumerate(SPL):
    for j, n in enumerate([72, 76, 79]):
        add(sfx, s + j * .05, sq(F(n + k * 2 + 12), .2, .25, .12), .8)
for c in [1.9, 3.3, 4.65, 6.4, 7.65, 8.3, 9.8]:
    add(sfx, c, click(), .9)
for k in range(11):
    add(sfx, 2.0 + k * .065, click(.02), .4)
tc = tt(.6)
add(sfx, 8.35, np.sin(2 * np.pi * np.cumsum(1000 - 800 * (tc / .6)) / SR) * np.exp(-tc * 4) * .35, .8)
add(sfx, 10.0, whoosh(.9, False), .35)
add(sfx, 10.95, ding(1318.5), .5)

W = 11.4
fan = [(72, .1), (76, .1), (79, .1), (84, .3), (79, .1), (84, .7)]
tw = W
for n, d in fan:
    add(music, tw, sq(F(n), d * .95, .5, .4), .8)
    add(music, tw, sq(F(n - 12), d * .95, .25, .4), .4)
    tw += d
add(music, W, nkick(.3), 1.0)
add(music, W + .6, nkick(.3), 1.0)
for n in (60, 64, 67, 72):
    add(music, W + .7, sq(F(n), .9, .5, .5), .35)
for c in [W, 12.9]:
    add(sfx, c - .28, whoosh(.28), .5)
add(sfx, 12.9, impact(.6), .5)

t = 12.9
b = 0
while t < DUR:
    root, ch = prog[b % 4]
    for i in range(16):
        ts = t + i * s16
        if ts >= DUR - .1:
            break
        add(music, ts, sq(F(ch[i % 3] + 12), s16 * .9, .25, .06), .4, -.3)
        if i % 2 == 0:
            add(music, ts, tri(F(root - 12), s16 * 1.8), .6)
            add(music, ts, nhat(), .4, .3)
        if i in (0, 8):
            add(music, ts, nkick(), .8)
        if i in (4, 12):
            add(music, ts, nsnare(), .6)
    t += bar
    b += 1

out = music * .75 + sfx
master(out[:int(DUR * SR)], '/tmp/claude-0/ad/speedrun.wav', fade_out=.4)
print('ok')
