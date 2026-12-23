# Original music + sound effects for tt6 ("Connects on any network"), 22 s. No outside samples.
from synth import *

DUR = 22.0
music = buf(DUR + .5)
sfx = buf(DUR + .5)
F = lambda n: 440 * 2 ** ((n - 69) / 12)
BPM = 120
q = 60 / BPM
s8 = q / 2
bar = 4 * q

# chords: Am F C G, warm pad + plucked arpeggio + bass + drums
prog = [(57, [57, 60, 64, 69]), (53, [53, 57, 60, 65]), (48, [48, 52, 55, 60]), (55, [55, 59, 62, 67])]

# hook (0-2.6): just a soft pad and a riser
add(music, 0.0, pad([F(57), F(60), F(64)], 2.7), .28)
add(sfx, 1.6, whoosh(1.0, True), .35)

T0 = 2.6
t = T0
b = 0
END = 18.2
while t < END:
    root, ch = prog[b % 4]
    add(music, t, pad([F(n) for n in ch[:3]], bar), .16)
    for i in range(8):
        ts = t + i * s8
        if ts >= END:
            break
        add(music, ts, pluck(F(ch[(i * 3) % 4] + 12), .45), .30, (-.4 if i % 2 else .4))
        add(music, ts, hat(), .32 if i % 2 else .18, .3)
        if i in (0, 3, 4, 7):
            add(music, ts, b808(F(root - 24), .45), .55)
        if i in (0, 4) or (i == 6 and b % 2):
            add(music, ts, kick(), .85)
        if i in (2, 6):
            add(music, ts, clap(), .45)
    t += bar
    b += 1

# end card: big chord and a bell melody
add(sfx, END - .45, whoosh(.5, True), .35)
add(music, END, impact(1.2), .7)
add(music, END, pad([F(48), F(55), F(60), F(64)], 3.6), .32)
for k, (n, d) in enumerate([(72, .0), (76, .25), (79, .5), (84, .9)]):
    add(music, END + .2 + d, bell(F(n), 1.6), .35)

# sound effects, matched to tt6.html
add(sfx, .4, pop(.2, 500, 180), .6)
add(sfx, 1.25, whoosh(.25, False), .5)
tb = tt(.35)
buzz = np.sign(np.sin(2 * np.pi * 110 * tb)) * np.exp(-tb * 6) * .25
add(sfx, 3.5, filt(buzz, 'lowpass', 2500), .8)
add(sfx, 4.3, whoosh(.45, True), .45)
add(sfx, 5.15, ding(1318.5, 1.0), .55)
add(sfx, 7.2, whoosh(.3, False), .3)
add(sfx, 8.7, sleigh(.18), .5)
add(sfx, 8.7, pop(.2, 1200, 500), .5)
for i in range(4):
    add(sfx, 11.3 + .35 + i * .6 + .5, ding(880 * 2 ** (i * 2 / 12), .6), .45)
for k in range(10):
    add(sfx, 14.2 + k * .06, click(.02), .35)
add(sfx, 15.9, click(), .9)
add(sfx, 16.1, pop(.18, 700, 300), .5)
add(sfx, 17.1, click(), .9)
add(sfx, 17.3, ding(1046.5, .9), .5)
add(sfx, 19.8, pop(.2, 900, 400), .6)

out = music * .9 + sfx * .8
master(out, sys.argv[1] if len(sys.argv) > 1 else 'relay.wav', fade_in=.02, fade_out=1.2)
