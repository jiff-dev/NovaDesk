'use strict';
// "What's new" popup: shown once in the main window after the app updated itself.
(() => {
  const NOTES = [
    { icon: 'search', title: 'Search your desks', text: 'Find a PC in your recent list by name or ID. Press / to search and Enter to connect to the first match.' },
    { icon: 'monitor', title: 'Fresh look for the home screen', text: 'Desks without a preview get their own colored badge, the Connect button lights up once an ID is complete, and pasting a full ID connects right away.' },
    { icon: 'activity', title: 'Lighter in the background', text: 'The home screen no longer redraws every 10 seconds, online checks pause while NovaDesk is minimized, and the app starts faster from the second launch.' },
    { icon: 'clock', title: 'Shortcuts', text: 'Ctrl+L jumps to the ID bar and Ctrl+1 to Ctrl+5 switch pages.' },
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
