from synth import *

DUR = 16.0
mix = buf(DUR + .5)
music = buf(DUR + .5)
sfx = buf(DUR + .5)

N = {'G3': 196.0, 'A3': 220.0, 'B3': 246.94, 'C4': 261.63, 'D4': 293.66, 'E4': 329.63, 'F#4': 369.99, 'G4': 392.0, 'A4': 440.0, 'B4': 493.88,
     'C5': 523.25, 'D5': 587.33, 'E5': 659.25, 'F#5': 739.99, 'G5': 783.99, 'A5': 880.0, 'B5': 987.77, 'D6': 1174.66, 'G2': 98.0, 'C3': 130.81, 'D3': 146.83, 'A2': 110.0, 'E3': 164.81}

BPM = 150
q = 60 / BPM
bar = 4 * q
T0 = 1.8

for i, n in enumerate(['G5', 'B5', 'D6', 'G5', 'B5', 'D6', 'B5', 'G5']):
    add(music, .1 + i * .19, bell(N[n], 1.0), .35, (-.4, .4)[i % 2])
add(music, 0, pad([N['G4'], N['B4'], N['D5']], 1.8), .25)
add(sfx, T0 - .5, whoosh(.5), .6)

mel = [
    ('B5', 1), ('B5', 1), ('B5', 2),
    ('B5', 1), ('B5', 1), ('B5', 2),
    ('B5', 1), ('D6', 1), ('G5', 1.5), ('A5', .5),
    ('B5', 4),
    ('C5x', 1), ('C5x', 1), ('C5x', 1.5), ('C5x', .5),
    ('C5x', 1), ('B5', 1), ('B5', 1), ('B5', .5), ('B5', .5),
    ('B5', 1), ('A5', 1), ('A5', 1), ('B5', 1),
    ('A5', 2), ('D6', 2),
]
N['C5x'] = 1046.5
t = T0
for n, beats in mel:
    add(music, t, bell(N[n], max(.5, beats * q * 1.6)), .55)
    add(music, t, pluck(N[n] / 2, beats * q), .18)
    t += beats * q

chords = [('G', ['G4', 'B4', 'D5'], 'G2', 'D3'), ('G', ['G4', 'B4', 'D5'], 'G2', 'D3'), ('G', ['G4', 'B4', 'D5'], 'G2', 'D3'), ('G', ['G4', 'B4', 'D5'], 'G2', 'D3'),
          ('C', ['C5', 'E5', 'G5'], 'C3', 'G3'), ('G', ['G4', 'B4', 'D5'], 'G2', 'D3'), ('A', ['A4', 'C5x', 'E5'], 'A2', 'E3'), ('D', ['F#4', 'A4', 'D5'], 'D3', 'A3')]
N['C5x'] = 554.37
for m, (_, tri, root, fifth) in enumerate(chords):
    t = T0 + m * bar
    add(music, t, pad([N[x] for x in tri], bar), .22)
    for b in range(4):
        tb = t + b * q
        add(music, tb, pluck(N[root if b % 2 == 0 else fifth], q * .9), .55)
        if b % 2 == 0:
            add(music, tb, kick(.3, 140, 50, .9), .7)
        else:
            add(music, tb, clap(), .35)
        for h in range(2):
            add(music, tb + h * q / 2, sleigh(), .5 if h == 0 else .32, (-.3, .3)[h])

tend = T0 + 8 * bar
add(music, tend, pad([N['G4'], N['B4'], N['D5']], DUR - tend + .4), .35)
add(music, tend, pluck(N['G2'], 1.2), .6)
add(music, tend, kick(.5, 140, 40, 1.1), .8)
for i, n in enumerate(['G5', 'B5', 'D6']):
    add(music, tend + i * .08, bell(N[n], 1.6), .4)
t = tend + 1.2
while t < DUR - .2:
    add(music, t, sleigh(), .35)
    t += q / 2

for c in [1.8, 2.8, 5.2, 10.6, 12.6]:
    add(sfx, c - .3, whoosh(.3), .45)
add(sfx, 12.6, impact(), .6)
for c in [3.2, 4.35, 5.95, 6.45, 6.95, 7.58, 7.88, 8.18, 8.48]:
    add(sfx, c, click(), .8)
for k in range(11):
    add(sfx, 3.25 + k * .06, click(.02), .35)
for c in [5.25, 5.35, 5.45]:
    add(sfx, c, pop(.2, 600, 1200), .5)
for c in [6.0, 6.5, 7.0]:
    add(sfx, c, pop(), .6)
for c in [7.95, 8.25, 8.55, 8.85]:
    add(sfx, c, pop(.25, 500, 150), .55)
add(sfx, 4.5, ding(), .45)
add(sfx, 9.2, ding(1318.5), .5)
add(sfx, 10.65, msg(), .7)
add(sfx, 11.4, msg(), .7)
add(sfx, 13.0, whoosh(.35, False), .4)

out = music * .8 + sfx
master(out[:int(DUR * SR)], '/tmp/claude-0/ad/grandma.wav')
print('ok')
