// node renderv.js v1 DUR [stills t,t,...] | [A B]
const { chromium } = require('playwright');
const fs = require('fs');
const [name, dur, a, b] = process.argv.slice(2);
const FPS = 30;
(async () => {
  const br = await chromium.launch();
  const p = await br.newPage({ viewport: { width: 1080, height: 1920 } });
  const errs = []; p.on('pageerror', (e) => errs.push(String(e)));
  await p.goto(`file:///tmp/claude-0/ad/${name}.html`);
  await p.evaluate(() => document.fonts.ready);
  await p.waitForTimeout(300);
  if (a === 'stills') {
    for (const t of b.split(',').map(Number)) { await p.evaluate((t) => seek(t), t); await p.screenshot({ path: `/tmp/claude-0/ad/${name}-s${t}.png` }); }
  } else {
    fs.mkdirSync(`/tmp/claude-0/ad/${name}f`, { recursive: true });
    const A = Number(a || 0), B = Number(b || Number(dur) * FPS);
    for (let i = A; i < B; i++) { await p.evaluate((t) => seek(t), i / FPS); await p.screenshot({ path: `/tmp/claude-0/ad/${name}f/f${String(i).padStart(5, '0')}.jpg`, type: 'jpeg', quality: 92 }); }
  }
  if (errs.length) console.log(name, 'ERRORS', errs);
  await br.close();
})();
