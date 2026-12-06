import numpy as np
from scipy.signal import butter, sosfilt
import wave, sys

SR = 44100
rng = np.random.default_rng(7)


def buf(sec):
    return np.zeros((int(SR * sec), 2))


def add(dst, t, sig, gain=1.0, pan=0.0):
    i = int(t * SR)
    if i >= len(dst):
        return
    s = sig if sig.ndim == 2 else np.stack([sig * (1 - pan) ** .5 * 1.0, sig * (1 + pan) ** .5 * 1.0], 1) / 2 ** .5
    n = min(len(s), len(dst) - i)
    dst[i:i + n] += s[:n] * gain


def tt(sec):
    return np.arange(int(SR * sec)) / SR


def filt(x, kind, f, order=2):
    sos = butter(order, f, btype=kind, fs=SR, output='sos')
    return sosfilt(sos, x)


def env(n, a=.005, d=.3, curve=6):
    t = np.arange(n) / SR
    e = np.exp(-t / d * curve / 6)
    att = np.clip(t / max(a, 1e-4), 0, 1)
    return e * att


def bell(f, dur=1.2, bright=1.0):
    t = tt(dur)
    s = np.zeros_like(t)
    for m, a, dk in [(1, 1, 1), (2.0, .5 * bright, .6), (3.0, .25 * bright, .4), (4.16, .2 * bright, .25), (5.43, .1 * bright, .15)]:
        s += a * np.sin(2 * np.pi * f * m * t) * np.exp(-t / (dur * .35 * dk))
    return s * np.clip(t / .002, 0, 1) * .5


def pluck(f, dur=.5):
    t = tt(dur)
    s = sum(np.sin(2 * np.pi * f * k * t) / k ** 1.3 for k in range(1, 7))
    return s * np.exp(-t / (dur * .3)) * np.clip(t / .003, 0, 1) * .5


def kick(dur=.35, f0=150, f1=45, punch=1.0):
    t = tt(dur)
    f = f1 + (f0 - f1) * np.exp(-t * 30)
    ph = 2 * np.pi * np.cumsum(f) / SR
    s = np.sin(ph) * np.exp(-t * 9) * punch
    s[:200] += rng.normal(0, .3, 200) * np.linspace(1, 0, 200)
    return s


def b808(f, dur=.8, slide_from=None):
    t = tt(dur)
    fr = np.full_like(t, f)
    if slide_from:
        fr = f + (slide_from - f) * np.exp(-t * 18)
    ph = 2 * np.pi * np.cumsum(fr) / SR
    s = np.sin(ph) + .25 * np.sin(2 * ph)
    s = np.tanh(s * 2.2) * .7
    s *= np.exp(-t / (dur * .6)) * np.clip(t / .004, 0, 1)
    att = np.sin(2 * np.pi * 55 * t[:600]) * np.linspace(1, 0, 600)
    s[:600] += att * .5
    return s


def snare(dur=.22):
    t = tt(dur)
    n = filt(rng.normal(0, 1, len(t)), 'bandpass', [1500, 8000]) * np.exp(-t * 18)
    tone = np.sin(2 * np.pi * 190 * t) * np.exp(-t * 30)
    return (n * .8 + tone * .6)


def clap(dur=.25):
    t = tt(dur)
    n = filt(rng.normal(0, 1, len(t)), 'bandpass', [900, 6000])
    e = np.zeros_like(t)
    for o in (0, .011, .022):
        i = int(o * SR)
        e[i:] += np.exp(-(t[i:] - o) * 60)
    e += np.exp(-t * 14) * .6
    return n * e * .7


def hat(dur=.06, open_=False):
    d = .25 if open_ else dur
    t = tt(d)
    n = filt(rng.normal(0, 1, len(t)), 'highpass', 7000)
    return n * np.exp(-t * (12 if open_ else 70)) * .5


def sleigh(dur=.12):
    t = tt(dur)
    n = filt(rng.normal(0, 1, len(t)), 'bandpass', [5000, 12000])
    j = sum(np.sin(2 * np.pi * f * t) for f in (6100, 7350, 8200, 9400)) * .15
    return (n + j) * np.exp(-t * 35) * .45


def cowbell(f, dur=.35):
    t = tt(dur)
    s = np.sign(np.sin(2 * np.pi * f * t)) + np.sign(np.sin(2 * np.pi * f * 1.48 * t))
    s = filt(s, 'bandpass', [f * .8, f * 4])
    return s * np.exp(-t * 9) * np.clip(t / .002, 0, 1) * .35


def pad(freqs, dur):
    t = tt(dur)
    s = sum(np.sin(2 * np.pi * f * t) + np.sin(2 * np.pi * f * 1.004 * t) for f in freqs)
    e = np.minimum(np.clip(t / .3, 0, 1), np.clip((dur - t) / .4, 0, 1))
    return s * e / (2 * len(freqs))


def whoosh(dur=.35, rise=True):
    t = tt(dur)
    n = rng.normal(0, 1, len(t))
    out = np.zeros_like(t)
    steps = 12
    seglen = len(t) // steps + 1
    for k in range(steps):
        a, b = k * seglen, min(len(t), (k + 1) * seglen)
        fc = 400 + (6000 if rise else 6000 * (1 - k / steps)) * (k / steps if rise else 1)
        out[a:b] = filt(n[max(0, a - 2000):b], 'bandpass', [max(100, fc * .5), min(18000, fc * 1.5)])[-(b - a):]
    e = np.sin(np.pi * np.clip(t / dur, 0, 1)) ** 2
    if rise:
        e = (t / dur) ** 2
    return out * e * .6


def impact(dur=.9):
    t = tt(dur)
    s = kick(dur, 120, 32, 1.3)
    n = filt(rng.normal(0, 1, len(t)), 'lowpass', 1500) * np.exp(-t * 6) * .5
    return s + n


def click(dur=.04):
    t = tt(dur)
    s = np.sin(2 * np.pi * 2400 * t) * np.exp(-t * 180) + filt(rng.normal(0, 1, len(t)), 'highpass', 3000) * np.exp(-t * 250) * .5
    return s * .6


def pop(dur=.18, f0=900, f1=300):
    t = tt(dur)
    f = f1 + (f0 - f1) * np.exp(-t * 25)
    return np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t * 22) * .6


def ding(base=1046.5, dur=1.0):
    return bell(base, dur) + bell(base * 1.26, dur) * .7 + bell(base * 1.5, dur) * .5


def msg(dur=.25):
    return pop(.3, 1400, 900) * .8 + bell(1760, .3) * .3


def ring(dur=1.6):
    t = tt(dur)
    tr = (np.sin(2 * np.pi * 20 * t) > 0)
    s = np.where(tr, np.sin(2 * np.pi * 1320 * t), np.sin(2 * np.pi * 1600 * t))
    gate = ((t % .8) < .55).astype(float)
    return filt(s * gate, 'lowpass', 5000) * .25


def master(x, out, fade_in=.0, fade_out=.25):
    x = x.copy()
    n = len(x)
    if fade_out:
        k = int(fade_out * SR)
        x[-k:] *= np.linspace(1, 0, k)[:, None]
    x = np.tanh(x * 1.2)
    peak = np.max(np.abs(x)) or 1
    x = x / peak * .89
    with wave.open(out, 'wb') as w:
        w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR)
        w.writeframes((x * 32767).astype('<i2').tobytes())
