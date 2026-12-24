const $ = (id) => document.getElementById(id);
const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const lin = (t, a, b) => clamp((t - a) / (b - a));
const eo = (x) => 1 - Math.pow(1 - x, 3);
const back = (x) => { const c = 1.7; return 1 + (c + 1) * Math.pow(x - 1, 3) + c * Math.pow(x - 1, 2); };
const mix = (a, b, k) => a + (b - a) * k;
const show = (el, t, a, b, f = .25) => { const v = Math.min(lin(t, a, a + f), 1 - lin(t, b - f, b)); el.style.opacity = v; return v; };
const pop = (el, t, at, d = .35, from = .6) => { const k = lin(t, at, at + d); el.style.opacity = clamp(k * 3); el.style.transform = `scale(${mix(from, 1, back(k))})`; return k; };
const rise = (el, t, at, d = .4, dy = 40) => { const k = lin(t, at, at + d); el.style.opacity = k; el.style.transform = `translateY(${mix(dy, 0, eo(k))}px)`; return k; };
