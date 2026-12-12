'use strict';
// "What's new" popup: shown once in the main window after the app updated itself.
(() => {
  const ENTRY = (window.NOVA_CHANGELOG || [])[0] || { title: '', items: [] };
  const NOTES = ENTRY.items;
  if (new URLSearchParams(location.search).has('tab')) return;
  const $n = (id) => document.getElementById(id);
  const read = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
  const write = (k, v) => { try { localStorage.setItem(k, v); } catch {} };
  const newer = (x, y) => {
    const a = String(x).split('.').map(Number), b = String(y).split('.').map(Number);
    for (let i = 0; i < 3; i++) if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0);
    return false;
  };

  Promise.all([window.nova.version(), window.nova.getConfig()]).then(([version, conf]) => {
    let last = read('lastVersion');
    write('lastVersion', version);
    // Older builds didn't save their version: if this PC already has an ID, it's an update, not a fresh install
    if (!last && conf?.id) last = '?';
    if (!last || last === version || new URLSearchParams(location.search).get('whatsnew') === '0') return;
    // A small fix release has no notes of its own: don't show the last big notes again
    if (last !== '?' && ENTRY.version && !newer(ENTRY.version, last)) return;
    show(version, last);
  }).catch(() => {});

  function show(version, last) {
    // Big releases (1.0) get a wide popup with the logo and the items in two columns
    $n('newsBox').classList.toggle('big', !!ENTRY.big);
    $n('newsEyebrow').textContent = ENTRY.big ? 'Welcome to ' + version.split('.').slice(0, 2).join('.') : "What's new";
    $n('newsIntro').textContent = ENTRY.intro || '';
    $n('newsIntro').classList.toggle('hidden', !ENTRY.intro);
    $n('newsTitle').textContent = ENTRY.title || 'NovaDesk just got better';
    $n('newsVer').textContent = last === '?' ? 'Updated to ' + version : 'Updated from ' + last + ' to ' + version;
    $n('newsList').replaceChildren(...NOTES.map((n, i) => {
      const li = document.createElement('li');
      li.style.setProperty('--d', i * (ENTRY.big ? 45 : 70) + 'ms');
      const ic = document.createElement('div');
      ic.className = 'news-ic';
      ic.innerHTML = typeof icon === 'function' ? icon(n.icon) : '';
      const body = document.createElement('div');
      const b = document.createElement('b');
      b.textContent = n.title;
      const p = document.createElement('p');
      p.textContent = n.text;
      body.append(b, p);
      li.append(ic, body);
      return li;
    }));
    const dlg = $n('newsDlg');
    const close = () => { dlg.classList.add('hidden'); document.removeEventListener('keydown', onKey); };
    const onKey = (e) => { if (e.key === 'Escape' || e.key === 'Enter') close(); };
    $n('newsOk').onclick = close;
    $n('newsAll').onclick = () => window.nova.openLink('changelog');
    dlg.onclick = (e) => { if (e.target === dlg) close(); };
    document.addEventListener('keydown', onKey);
    dlg.classList.remove('hidden');
    // Enter closes it, but no focus ring on a popup that opened by itself
    $n('newsOk').focus({ focusVisible: false });
  }
})();
