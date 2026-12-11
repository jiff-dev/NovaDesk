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
  panel.innerHTML = '<h3>Appearance</h3><label class="switch-row"><span><b>🎄 Christmas theme</b><span class="hint">Snow, lights and a Santa hat until January 6. Pauses during sessions.</span></span><input type="checkbox" id="setXmas" class="switch"></label>';
  const look = document.getElementById('lookPanel');
  if (look) look.append(...panel.querySelectorAll('.switch-row'));
  else document.querySelector('#page-settings .panel')?.after(panel);
  const sw = $x('setXmas');
  sw.checked = enabled();
  sw.addEventListener('change', () => { store.set('xmas', sw.checked); sw.checked ? on() : off(); });

  let built = false, snow, ctx, flakes = [], raf = 0, lastT = 0, mo;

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
    for (let i = 0; i < n; i++) {
      path += ` Q${i * span + span / 2} 11 ${(i + 1) * span} 0`;
      for (const f of [.3, .7]) {
        const b = document.createElement('span');
        b.className = 'xm-bulb';
        b.style.left = i * span + span * f + 'px';
        b.style.top = 2 * (1 - f) * f * 11 + 2 + 'px';
        b.style.setProperty('--c', colors[(i * 2 + (f > .5)) % colors.length]);
        b.style.setProperty('--d', (1.1 + Math.random() * 1.4).toFixed(2) + 's');
        b.style.setProperty('--dl', (-Math.random() * 2).toFixed(2) + 's');
        bulbs.push(b);
      }
    }
    box.innerHTML = `<svg><path d="${path}" fill="none" stroke="#2c3244" stroke-width="1.5"/></svg>`;
    box.append(...bulbs);
  };

  const inTab = () => { const at = document.querySelector('#tabStrip:not(.hidden) .tab.active'); return !!at && at !== at.parentElement.firstElementChild; };
  const busy = () => document.hidden || inTab() || !$x('viewer').classList.contains('hidden') || !$x('hosting').classList.contains('hidden');
  const area = () => document.querySelector('.content').getBoundingClientRect();

  const sizeSnow = () => {
    const r = area(), dpr = Math.min(devicePixelRatio || 1, 2);
    Object.assign(snow.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
    snow.width = r.width * dpr; snow.height = r.height * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const n = Math.min(90, Math.round(r.width * r.height / 9000));
    flakes = Array.from({ length: n }, () => mk(r, true));
  };
  const mk = (r, any) => ({ x: Math.random() * r.width, y: any ? Math.random() * r.height : -6, r: .8 + Math.random() * 2.2, vy: .3 + Math.random() * .8, ph: Math.random() * 6.28, sw: .3 + Math.random() * .8 });

  const loop = (t) => {
    raf = requestAnimationFrame(loop);
    if (t - lastT < 33) return;
    lastT = t;
    if (busy()) { if (snow.style.display !== 'none') { snow.style.display = 'none'; } return; }
    if (snow.style.display === 'none') snow.style.display = '';
    const W = snow.clientWidth, H = snow.clientHeight;
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = '#f2f6ff';
    for (const f of flakes) {
      f.y += f.vy * 2;
      f.x += Math.sin(t / 1000 * f.sw + f.ph) * .5;
      if (f.y > H + 6) Object.assign(f, mk({ width: W, height: H }, false));
      ctx.globalAlpha = .45 + f.r * .15;
      ctx.beginPath(); ctx.arc(f.x, f.y, f.r, 0, 6.283); ctx.fill();
    }
    ctx.globalAlpha = 1;
  };

  function on() {
    html.classList.add('xmas');
    if (!built) {
      built = true;
      document.querySelectorAll('.titlebar .brand').forEach((b) => b.insertAdjacentHTML('afterbegin', hat));
      document.querySelector('.titlebar').insertAdjacentHTML('beforeend', '<div class="xm-lights"></div>');
      const hero = document.querySelector('#page-home .hero > div');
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
    if (!calm) { sizeSnow(); cancelAnimationFrame(raf); raf = requestAnimationFrame(loop); }
  }
  function off() {
    html.classList.remove('xmas');
    cancelAnimationFrame(raf);
    if (mo) mo.disconnect();
    document.querySelectorAll('.xm-hat, .xm-lights, .xm-banner, #xmSnow').forEach((el) => (el.style.display = 'none'));
    document.querySelectorAll('.xm-cap').forEach((el) => el.remove());
  }

  if (enabled()) on();
})();
