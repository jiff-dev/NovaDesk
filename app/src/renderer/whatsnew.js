'use strict';
// "What's new" popup: shown once in the main window after the app updated itself.
(() => {
  const NOTES = [
    { icon: 'activity', title: 'Faster sessions', text: 'Fast mode sends each video frame with one less copy, and the remote screen puts its pieces back together quicker. Less CPU, smoother picture.' },
    { icon: 'mouse', title: 'Snappier mouse', text: 'Mouse moves no longer measure the screen on every event, so the pointer keeps up better with high-rate gaming mice.' },
    { icon: 'clock', title: 'Quicker home screen', text: 'Your recent and favorite desks stay in memory instead of being re-read from disk every time you open a page.' },
    { icon: 'star', title: 'Christmas theme', text: 'Snow, lights and a Santa hat until January 6. It pauses during sessions and can be turned off in Settings > Appearance.' },
  ];
  if (new URLSearchParams(location.search).has('tab')) return;
  const $n = (id) => document.getElementById(id);
  const read = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
  const write = (k, v) => { try { localStorage.setItem(k, v); } catch {} };

  Promise.all([window.nova.version(), window.nova.getConfig()]).then(([version, conf]) => {
    let last = read('lastVersion');
    write('lastVersion', version);
    // Older builds didn't save their version: if this PC already has an ID, it's an update, not a fresh install
    if (!last && conf?.id) last = '?';
    if (!last || last === version || new URLSearchParams(location.search).get('whatsnew') === '0') return;
    show(version, last);
  }).catch(() => {});

  function show(version, last) {
    $n('newsVer').textContent = last === '?' ? 'Updated to ' + version : 'Updated from ' + last + ' to ' + version;
    $n('newsList').replaceChildren(...NOTES.map((n, i) => {
      const li = document.createElement('li');
      li.style.setProperty('--d', i * 70 + 'ms');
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
    dlg.onclick = (e) => { if (e.target === dlg) close(); };
    document.addEventListener('keydown', onKey);
    dlg.classList.remove('hidden');
    $n('newsOk').focus();
  }
})();
