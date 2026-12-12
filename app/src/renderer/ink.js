'use strict';
// Ink: pen strokes and "look here" pings on a canvas. The drawing overlay on the shared screen
// (draw.html) and the viewer (over the remote picture) both use it, so they look the same.
// Points are 0..1 across the remote screen; rect() says where that screen sits on the canvas.
// Strokes fade a few seconds after the last point. Nothing runs while there is nothing to show.
class Ink {
  constructor(canvas, rect) {
    this.cv = canvas;
    this.ctx = canvas.getContext('2d');
    this.rect = rect || (() => ({ x: 0, y: 0, w: canvas.clientWidth, h: canvas.clientHeight }));
    this.strokes = new Map(); // id -> { c, w, pts, t }
    this.pings = []; // { x, y, c, t }
    this.raf = 0;
    this.LIFE = 3500;
    this.FADE = 900;
  }
  resize() {
    const r = window.devicePixelRatio || 1;
    const w = Math.round(this.cv.clientWidth * r), h = Math.round(this.cv.clientHeight * r);
    if (this.cv.width !== w || this.cv.height !== h) { this.cv.width = w; this.cv.height = h; }
    this.ctx.setTransform(r, 0, 0, r, 0, 0);
    this.kick(true);
  }
  // m: { op: 'pt', id, c, w, pts: [[x, y], ...] } | { op: 'ping', x, y, c } | { op: 'undo', id } | { op: 'clear' }
  handle(m) {
    if (!m || typeof m !== 'object') return;
    const now = performance.now();
    if (m.op === 'pt' && Array.isArray(m.pts)) {
      const id = String(m.id).slice(0, 40);
      let s = this.strokes.get(id);
      if (!s) {
        if (this.strokes.size > 200) this.strokes.delete(this.strokes.keys().next().value);
        s = { c: Ink.color(m.c), w: Math.min(Math.max(Number(m.w) || 5, 1), 40), pts: [], t: now };
        this.strokes.set(id, s);
      }
      for (const p of m.pts.slice(0, 400)) {
        const x = Number(p?.[0]), y = Number(p?.[1]);
        if (Number.isFinite(x) && Number.isFinite(y) && s.pts.length < 5000) s.pts.push([Math.min(Math.max(x, -0.1), 1.1), Math.min(Math.max(y, -0.1), 1.1)]);
      }
      s.t = now;
    } else if (m.op === 'ping') {
      const x = Number(m.x), y = Number(m.y);
      if (Number.isFinite(x) && Number.isFinite(y)) this.pings.push({ x, y, c: Ink.color(m.c), t: now });
      if (this.pings.length > 20) this.pings.shift();
    } else if (m.op === 'undo') this.strokes.delete(String(m.id));
    else if (m.op === 'clear') { this.strokes.clear(); this.pings.length = 0; }
    this.kick(true);
  }
  static color(c) { return /^#[0-9a-f]{6}$/i.test(String(c)) ? String(c) : '#ff3b5c'; }
  kick(force) {
    if (this.raf) return;
    if (!force && !this.strokes.size && !this.pings.length) return;
    this.raf = requestAnimationFrame(() => { this.raf = 0; this.frame(); });
  }
  frame() {
    const { ctx } = this;
    const now = performance.now();
    ctx.clearRect(0, 0, this.cv.width, this.cv.height);
    const r = this.rect();
    if (!r || !r.w || !r.h) return this.kick();
    const k = r.h / 1080; // stroke widths are for a 1080p screen, so they look the same on both PCs
    for (const [id, s] of this.strokes) {
      const age = now - s.t;
      if (age > this.LIFE + this.FADE) { this.strokes.delete(id); continue; }
      ctx.globalAlpha = age > this.LIFE ? 1 - (age - this.LIFE) / this.FADE : 1;
      this.stroke(s, r, k);
    }
    for (let i = this.pings.length - 1; i >= 0; i--) {
      const p = this.pings[i], age = (now - p.t) / 1400;
      if (age >= 1) { this.pings.splice(i, 1); continue; }
      const x = r.x + p.x * r.w, y = r.y + p.y * r.h;
      for (const d of [0, 0.25, 0.5]) {
        const a = age - d;
        if (a < 0 || a > 0.75) continue;
        ctx.globalAlpha = 1 - a / 0.75;
        ctx.strokeStyle = p.c;
        ctx.lineWidth = Math.max(2, 5 * k);
        ctx.beginPath();
        ctx.arc(x, y, (14 + a * 90) * Math.max(k, 0.5), 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.globalAlpha = Math.max(0, 1 - age * 1.4);
      ctx.fillStyle = p.c;
      ctx.beginPath();
      ctx.arc(x, y, 7 * Math.max(k, 0.5), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    this.kick();
  }
  stroke(s, r, k) {
    const { ctx } = this;
    const pts = s.pts.map(([x, y]) => [r.x + x * r.w, r.y + y * r.h]);
    if (!pts.length) return;
    const path = () => {
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      if (pts.length === 1) ctx.lineTo(pts[0][0] + 0.01, pts[0][1]);
      for (let i = 1; i < pts.length - 1; i++) {
        const mx = (pts[i][0] + pts[i + 1][0]) / 2, my = (pts[i][1] + pts[i + 1][1]) / 2;
        ctx.quadraticCurveTo(pts[i][0], pts[i][1], mx, my);
      }
      if (pts.length > 1) ctx.lineTo(pts[pts.length - 1][0], pts[pts.length - 1][1]);
    };
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    // dark edge first, so the line stands out on light and dark windows alike
    ctx.strokeStyle = 'rgba(0, 0, 0, .35)';
    ctx.lineWidth = s.w * k + Math.max(2, 3 * k);
    path();
    ctx.stroke();
    ctx.strokeStyle = s.c;
    ctx.lineWidth = s.w * k;
    path();
    ctx.stroke();
  }
}
