from synth import *

DUR = 19.2
music = buf(DUR + .5)
sfx = buf(DUR + .5)
BPM = 140
q = 60 / BPM
s16 = q / 4
bar = 4 * q
R0, RL = 1.6, 2.6
FIN = R0 + 5 * RL
END = FIN + 1.5


def buzzer(dur=.45):
    t = tt(dur)
    s = np.sign(np.sin(2 * np.pi * 110 * t)) + np.sign(np.sin(2 * np.pi * 116 * t)) * .7
    s = filt(s, 'lowpass', 2500)
    return s * np.minimum(1, np.clip((dur - t) / .05, 0, 1)) * .3


def boxbell(dur=.9):
    a = bell(1580, dur, 1.3) * .8
    b = bell(2370, dur * .7, 1.0) * .4
    a[:len(b)] += b
    return a


def cash(dur=.5):
    a = bell(2637, dur) * .5 + bell(3136, dur) * .4
    p = pop(.15, 3000, 1500) * .3
    a[:len(p)] += p
    return a


add(sfx, 0, whoosh(.4), .5)
add(sfx, .05, impact(.5), .4)
add(sfx, .45, impact(.5), .4)
add(sfx, .3, whoosh(.3, False), .4)
add(sfx, .55, impact(1.0), .7)
add(music, 0, pad([146.83, 174.61, 220.0], R0), .25)
add(sfx, R0 - .7, whoosh(.7), .6)

prog = [(55, 'Dm'), (58.27, 'Bb'), (65.41, 'C'), (55, 'A')]
BF = [73.42, 58.27, 65.41, 55.0]
lead = [[74, 77, 81, 77], [74, 77, 82, 77], [72, 76, 79, 76], [73, 76, 81, 76]]
F = lambda n: 440 * 2 ** ((n - 69) / 12)
t = R0
b = 0
while t < FIN + .01:
    for i in range(16):
        ts = t + i * s16
        if ts >= FIN:
            break
        if i in (0, 10):
            add(music, ts, kick(.3, 170, 45, 1.1), .8)
        if i in (4, 12):
            add(music, ts, clap(), .6)
            add(music, ts, snare(), .3)
        if b % 2 == 1 and i >= 13:
            for r in range(2):
                add(music, ts + r * s16 / 2, hat(), .25, .3)
        else:
            add(music, ts, hat(), .3 if i % 2 == 0 else .16, .3)
        if i % 4 == 0:
            n = lead[b % 4][i // 4]
            add(music, ts, pluck(F(n), q * .9), .35, -.2)
            add(music, ts, bell(F(n + 12), .5, .6), .12, .2)
    add(music, t, b808(BF[b % 4], bar * .55), .65)
    add(music, t + 10 * s16, b808(BF[b % 4], bar * .35, BF[b % 4] * 1.5), .55)
    t += bar
    b += 1

for i in range(5):
    s = R0 + i * RL
    add(sfx, s, boxbell(), .55)
    add(sfx, s + .12, boxbell(.6), .35)
    add(sfx, s + .02, whoosh(.25, False), .4)
    add(sfx, s + .12, impact(.4), .35)
    add(sfx, s + .95, buzzer(), .75)
    add(sfx, s + .95, impact(.4), .3)
    add(sfx, s + 1.12, whoosh(.25, False), .4)
    add(sfx, s + 1.25, impact(.4), .3)
    add(sfx, s + 1.85, cash(), .7)
    add(sfx, s + 1.85, ding(1046.5 * 2 ** (i / 12 * 2), .6), .35)

add(sfx, FIN - .3, whoosh(.3), .6)
add(sfx, FIN, impact(1.4), .9)
for n, d in [(62, 0), (66, .08), (69, .16), (74, .24)]:
    add(music, FIN + d, bell(F(n + 12), 1.6), .4)
add(music, FIN, pad([F(62), F(66), F(69), F(74)], 1.5), .5)
add(sfx, END - .3, whoosh(.3), .5)
add(sfx, END, impact(.8), .6)
t = END
b = 0
while t < DUR:
    for i in range(16):
        ts = t + i * s16
        if ts >= DUR - .05:
            break
        if i in (0, 10):
            add(music, ts, kick(.3, 170, 45, 1.0), .7)
        if i in (4, 12):
            add(music, ts, clap(), .5)
        add(music, ts, hat(), .25 if i % 2 == 0 else .12, .3)
        if i % 4 == 0:
            add(music, ts, pluck(F(lead[b % 4][i // 4]), q * .9), .3, -.2)
    add(music, t, b808(BF[b % 4], bar * .55), .6)
    t += bar
    b += 1

out = music * .75 + sfx
master(out[:int(DUR * SR)], '/tmp/claude-0/ad/vs.wav', fade_out=.6)
print('ok')
