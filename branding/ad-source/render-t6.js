const { chromium } = require('playwright');
const fs = require('fs');
const DUR = Number(process.env.DUR || 22), FPS = Number(process.env.FPS || 30);
const only = process.env.ONLY ? process.env.ONLY.split(',').map(Number) : null;
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1080, height: 1920 } });
  await p.goto('file:///tmp/claude-0/ad/tt6.html');
  await p.evaluate(() => document.fonts.ready);
  await p.waitForTimeout(500);
  if (only) {
    for (const t of only) { await p.evaluate((t) => seek(t), t); await p.screenshot({ path: `/tmp/claude-0/ad/t6still-${t}.png` }); }
  } else {
    fs.mkdirSync('/tmp/claude-0/ad/t6frames', { recursive: true });
    const A = Number(process.env.A || 0), B = Number(process.env.B || DUR * FPS);
    for (let i = A; i < B; i++) {
      await p.evaluate((t) => seek(t), i / FPS);
      await p.screenshot({ path: `/tmp/claude-0/ad/t6frames/f${String(i).padStart(5, '0')}.jpg`, type: 'jpeg', quality: 92 });
    }
  }
  await b.close();
})();
