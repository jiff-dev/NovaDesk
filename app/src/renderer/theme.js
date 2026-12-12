'use strict';
// Picks the light or dark theme before the page is drawn, so a light-theme window doesn't flash
// dark first. renderer.js keeps it up to date after that (Settings, Windows switching modes).
try {
  const th = JSON.parse(localStorage.getItem('theme') || '"dark"');
  const light = th === 'light' || (th === 'system' && matchMedia('(prefers-color-scheme: light)').matches);
  document.documentElement.dataset.theme = light ? 'light' : 'dark';
} catch {
  document.documentElement.dataset.theme = 'dark';
}
