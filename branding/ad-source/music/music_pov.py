from synth import *

DUR = 16.0
music = buf(DUR + .5)
sfx = buf(DUR + .5)

BPM = 130
q = 60 / BPM
s16 = q / 4
bar = 4 * q
T0 = 1.7

add(sfx, 0, ring(1.55), .4)
add(music, 0, pad([146.83, 174.61, 220.0], 1.7), .2)
add(sfx, T0 - .6, whoosh(.6), .7)

D = {'D5': 587.33, 'F5': 698.46, 'A5': 880.0, 'G5': 783.99, 'E5': 659.25, 'C5': 523.25, 'Bb4': 466.16, 'A4': 440.0, 'D4': 293.66}
riff = ['D5', None, 'D5', 'F5', None, 'D5', 'A5', None, 'G5', None, 'F5', 'E5', None, 'D5', 'C5', None,
        'D5', None, 'D5', 'F5', None, 'D5', 'A5', None, 'Bb4', None, 'C5', 'D5', None, 'A4', None, None]
bass = [(0, 'D', 4), (4, 'D', 2), (6, 'F', 2), (8, 'Bb', 4), (12, 'A', 4)]
BF = {'D': 73.42, 'F': 87.31, 'Bb': 58.27, 'A': 55.0}

t = T0
nb = 0
end = 13.4
while t < DUR - .05:
    for i in range(16):
        ts = t + i * s16
        if ts >= DUR:
            break
        if i in (0, 10) or (i == 7 and nb % 2):
            add(music, ts, kick(.3, 160, 48, 1.0), .75)
        if i in (4, 12):
            add(music, ts, clap(), .55)
            add(music, ts, snare(), .25)
        roll = (nb % 2 == 1 and i >= 12)
        if roll:
            for r in range(3):
                add(music, ts + r * s16 / 3, hat(), .22, .3)
        else:
            add(music, ts, hat(), .3 if i % 2 == 0 else .18, .3)
        note = riff[(nb % 2) * 16 + i]
        if note and ts < end + 2.6:
            add(music, ts, cowbell(D[note]), .5, -.15)
    for st, n, ln in bass:
        add(music, t + st * s16, b808(BF[n], ln * s16 * 1.1, BF[n] * 1.5 if st == 6 else None), .6)
    t += bar
    nb += 1

for c in [1.7, 2.7, 5.4, 9.3, 11.8, 13.4]:
    add(sfx, c - .28, whoosh(.28), .5)
    add(sfx, c, impact(.5), .35)
for c in [3.2, 4.35, 6.3, 7.5, 10.0]:
    add(sfx, c, click(), .9)
for k in range(11):
    add(sfx, 3.25 + k * .06, click(.02), .35)
add(sfx, 4.5, ding(), .4)
add(sfx, 7.65, pop(.3, 500, 120), .7)
tc = tt(.85)
add(sfx, 7.85, np.sin(2 * np.pi * np.cumsum(1200 - 900 * (tc / .85)) / SR) * np.exp(-tc * 3) * .25, .6)
add(sfx, 8.7, ding(1567.98, .8), .35)
add(sfx, 10.15, whoosh(.8, False), .35)
add(sfx, 10.95, ding(1318.5), .45)
add(sfx, 11.85, msg(), .7)
add(sfx, 12.5, msg(), .7)
add(sfx, 13.4, impact(1.0), .55)

out = music * .8 + sfx
master(out[:int(DUR * SR)], '/tmp/claude-0/ad/pov.wav')
print('ok')
