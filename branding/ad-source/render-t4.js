const { chromium } = require('playwright');
const fs = require('fs');
const DUR = Number(process.env.DUR || 22), FPS = Number(process.env.FPS || 30);
const only = process.env.ONLY ? process.env.ONLY.split(',').map(Number) : null;
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1080, height: 1920 } });
  await p.goto('file:///tmp/claude-0/ad/tt4.html');
  await p.evaluate(() => document.fonts.ready);
  await p.waitForTimeout(500);
  if (only) {
    for (const t of only) { await p.evaluate((t) => seek(t), t); await p.screenshot({ path: `/tmp/claude-0/ad/t4still-${t}.png` }); }
  } else {
    fs.mkdirSync('/tmp/claude-0/ad/t4frames', { recursive: true });
    for (let i = 0; i < DUR * FPS; i++) {
      await p.evaluate((t) => seek(t), i / FPS);
      await p.screenshot({ path: `/tmp/claude-0/ad/t4frames/f${String(i).padStart(5, '0')}.jpg`, type: 'jpeg', quality: 92 });
    }
  }
  await b.close();
})();
