'use strict';
// Drawing overlay on the shared monitor (see drawOverlay in app-main.js).
const ink = new Ink(document.getElementById('ink'));
ink.resize();
window.addEventListener('resize', () => ink.resize());
window.overlay.onDraw((m) => ink.handle(m));
