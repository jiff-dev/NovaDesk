'use strict';
// Christmas theme: only in the main window (not in session tabs), Dec 1 – Jan 6, can be turned off in Settings.
(() => {
  if (new URLSearchParams(location.search).get('tab')) return;
  const now = new Date(), m = now.getMonth(), d = now.getDate();
  const season = m === 11 || (m === 0 && d <= 6);
  if (!season) return;
  const html = document.documentElement;
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const enabled = () => store.get('xmas', true);
  const $x = (id) => document.getElementById(id);

  const panel = document.createElement('div');
  panel.className = 'panel';
  panel.innerHTML = '<h3>Appearance</h3><label class="switch-row"><span><b>🎄 Christmas theme</b><span class="hint">Snow, lights and a Santa hat until January 6. Pauses during sessions and when you\'re away.</span></span><input type="checkbox" id="setXmas" class="switch"></label>';
  const look = document.getElementById('lookPanel');
  if (look) look.append(...panel.querySelectorAll('.switch-row'));
  else document.querySelector('#page-settings .panel')?.after(panel);
  const sw = $x('setXmas');
  sw.checked = enabled();
  sw.addEventListener('change', () => { store.set('xmas', sw.checked); sw.checked ? on() : off(); });

  let built = false, snow, ctx, flakes = [], timer = 0, W = 0, H = 0, mo, asleep = false, lights = [], lastDraw = 0, lastTwinkle = 0;
  // The snow stops when nobody is using NovaDesk (no mouse or keys for a while): it fades away and
  // nothing runs any more until the mouse moves again, then it fades back in. NovaDesk often sits
  // open all day waiting for a connection, and drawing snow nobody watches costs CPU and battery.
  const NAP = 30000, FADE_OUT = 3000, FADE_IN = 1200;
  let lastInput = performance.now(), wokeAt = -1e9;

  const hat = '<svg class="xm-hat" viewBox="0 0 30 26"><path d="M3 20 C6 9, 14 2, 24 4 C27 5, 28 9, 26 12 C23 9, 19 10, 17 14 L16 20 Z" fill="#e8243f"/><rect x="1" y="18" width="18" height="6" rx="3" fill="#f4f7ff"/><circle cx="26" cy="13" r="3.6" fill="#f4f7ff"/></svg>';

  const bannerText = () => {
    if (m === 11 && d < 24) { const n = 25 - d; return `<b>${n} day${n === 1 ? '' : 's'}</b> to Christmas`; }
    if (m === 11 && d === 24) return '<b>Christmas Eve!</b>';
    if (m === 11 && d <= 26) return '<b>Merry Christmas!</b> 🎁';
    if (m === 11) return '<b>Happy New Year</b> is almost here 🎆';
    return '<b>Happy New Year!</b> 🎆';
  };

  const capAll = () => {
    document.querySelectorAll('.card, .desk, .about-card').forEach((el) => {
      if (!el.querySelector(':scope > .xm-cap')) el.insertAdjacentHTML('afterbegin', '<i class="xm-cap"></i>');
    });
  };

  const buildLights = () => {
    const box = document.querySelector('.xm-lights');
    if (!box) return;
    const W = document.querySelector('.titlebar').clientWidth, span = 48, n = Math.ceil(W / span) + 1;
    const colors = ['#ff3b4e', '#2bd46a', '#ffc83d', '#5b8cff', '#c06bff'];
    let path = 'M0 0';
    const bulbs = [];
    lights = [];
    for (let i = 0; i < n; i++) {
      path += ` Q${i * span + span / 2} 11 ${(i + 1) * span} 0`;
      for (const f of [.3, .7]) {
        const b = document.createElement('span');
        b.className = 'xm-bulb';
        b.style.left = i * span + span * f + 'px';
        b.style.top = 2 * (1 - f) * f * 11 + 2 + 'px';
        b.style.setProperty('--c', colors[(i * 2 + (f > .5)) % colors.length]);
        b.style.rotate = (Math.random() * 16 - 8).toFixed(1) + 'deg';
        lights.push({ el: b, sp: 6.283 / (2.2 + Math.random() * 2.8), ph: Math.random() * 6.283, o: -1 });
        bulbs.push(b);
      }
    }
    box.innerHTML = `<svg><path d="${path}" fill="none" stroke="#2c3244" stroke-width="1.5"/></svg>`;
    box.append(...bulbs);
  };

  const inTab = () => { const at = document.querySelector('#tabStrip:not(.hidden) .tab.active'); return !!at && at !== at.parentElement.firstElementChild; };
  let windowShown = true; // false while minimized or hidden in the tray (told by the app)
  window.nova?.onWindowVisible?.((v) => { windowShown = v; wake(); });
  const busy = () => !windowShown || document.hidden || inTab() || !$x('viewer').classList.contains('hidden') || !$x('hosting').classList.contains('hidden');
  const area = () => document.querySelector('.content').getBoundingClientRect();

  const sizeSnow = () => {
    const r = area(), dpr = Math.min(devicePixelRatio || 1, 1.25); // soft dots: full resolution on scaled screens costs up to 4x for nothing
    Object.assign(snow.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
    snow.width = r.width * dpr; snow.height = r.height * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    W = r.width; H = r.height;
    const n = Math.min(80, Math.round(r.width * r.height / 10000));
    flakes = Array.from({ length: n }, () => mk(true));
  };
  // three sizes, each drawn in one go (one fill per size instead of one per flake)
  const mk = (any) => { const k = Math.floor(Math.random() * 3); return { x: Math.random() * W, y: any ? Math.random() * H : -6, k, r: 1 + k * .8 + Math.random() * .5, vy: .3 + Math.random() * .8, ph: Math.random() * 6.28, sw: .3 + Math.random() * .8 }; };
  // The lights twinkle in small steps a few times a second, set from here: a CSS animation on every
  // glowing bulb made the window redraw 60 times a second (most of the theme's CPU use).
  const twinkle = (t) => {
    if (t - lastTwinkle < 120) return;
    lastTwinkle = t;
    for (const l of lights) {
      const o = Math.round((.35 + .65 * (.5 + .5 * Math.sin(t / 1000 * l.sp + l.ph))) * 10) / 10;
      if (o !== l.o) { l.o = o; l.el.style.opacity = o; }
    }
  };
  const draw = (t, fade) => {
    const step = Math.min(3, (t - (lastDraw || t - 33)) / 33); // the same speed at any frame rate
    lastDraw = t;
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = html.dataset.theme === 'light' ? '#93a9d6' : '#f2f6ff';
    for (const f of flakes) {
      f.y += f.vy * 2 * step;
      f.x += Math.sin(t / 1000 * f.sw + f.ph) * .5 * step;
      if (f.y > H + 6) Object.assign(f, mk(false));
    }
    for (let k = 0; k < 3; k++) {
      ctx.globalAlpha = (.55 + k * .17) * fade;
      ctx.beginPath();
      for (const f of flakes) if (f.k === k) { ctx.moveTo(f.x + f.r, f.y); ctx.arc(f.x, f.y, f.r, 0, 6.283); }
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  };
  // ~25 fps while the window is in front, on the home pages and in use. In a session, minimized or
  // in the background it stops (the bulbs pause too) and only checks once a second whether to go on.
  // After NAP without input the snow fades out and it sleeps until the mouse moves.
  const tick = () => {
    timer = 0;
    if (!html.classList.contains('xmas')) return;
    const now = performance.now(), idleFor = now - lastInput;
    const hide = busy(), still = hide || !document.hasFocus();
    const out = idleFor > NAP ? 1 - (idleFor - NAP) / FADE_OUT : 1;
    if (out <= 0) asleep = true;
    const fade = Math.min(1, (now - wokeAt) / FADE_IN, out);
    html.classList.toggle('xm-idle', still || asleep);
    if (hide !== (snow.style.display === 'none')) snow.style.display = hide ? 'none' : '';
    if (asleep) { ctx.clearRect(0, 0, W, H); lastDraw = 0; return; }
    if (still) { lastDraw = 0; timer = setTimeout(tick, 1000); return; }
    twinkle(now);
    draw(now, fade);
    timer = setTimeout(tick, 40);
  };
  const wake = () => { if (calm || !html.classList.contains('xmas')) return; clearTimeout(timer); tick(); };
  const onInput = () => {
    lastInput = performance.now();
    if (!asleep || calm || !html.classList.contains('xmas')) return;
    asleep = false;
    wokeAt = lastInput;
    wake();
  };
  for (const ev of ['pointermove', 'pointerdown', 'keydown', 'wheel']) addEventListener(ev, onInput, { passive: true, capture: true });
  addEventListener('focus', () => { lastInput = performance.now(); onInput(); wake(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) onInput(); wake(); });

  function on() {
    html.classList.add('xmas');
    if (!built) {
      built = true;
      document.querySelectorAll('.titlebar .brand').forEach((b) => b.insertAdjacentHTML('afterbegin', hat));
      document.querySelector('.titlebar').insertAdjacentHTML('beforeend', '<div class="xm-lights"></div>');
      const hero = document.querySelector('#page-home .home-hello');
      if (hero) hero.insertAdjacentHTML('beforeend', `<div class="xm-banner"><span class="xm-tree">🎄</span><span>${bannerText()} · Merry Christmas from NovaDesk</span></div>`);
      snow = document.createElement('canvas');
      snow.id = 'xmSnow';
      document.body.append(snow);
      ctx = snow.getContext('2d');
      addEventListener('resize', () => { if (html.classList.contains('xmas')) { buildLights(); sizeSnow(); } });
    }
    document.querySelectorAll('.xm-hat, .xm-lights, .xm-banner, #xmSnow').forEach((el) => (el.style.display = ''));
    buildLights();
    capAll();
    mo = new MutationObserver(capAll);
    mo.observe(document.querySelector('.content'), { childList: true, subtree: true });
    if (!calm) { sizeSnow(); clearTimeout(timer); tick(); }
  }
  function off() {
    html.classList.remove('xmas', 'xm-idle');
    clearTimeout(timer);
    if (mo) mo.disconnect();
    document.querySelectorAll('.xm-hat, .xm-lights, .xm-banner, #xmSnow').forEach((el) => (el.style.display = 'none'));
    document.querySelectorAll('.xm-cap').forEach((el) => el.remove());
  }

  if (enabled()) on();
})();
