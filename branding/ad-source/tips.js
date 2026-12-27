// Daily tip videos: one template, data per video. Each page sets window.IDX before loading this.
const THEMES = {
  neon: { bg: 'radial-gradient(900px 700px at 30% 20%, #2a1a5e, #07081a 70%)', fg: '#fff', mut: '#a9b0c8', acc: '#7aa2ff', acc2: '#c27bff', card: 'rgba(255,255,255,.07)', line: 'rgba(255,255,255,.14)', btn: 'linear-gradient(135deg,#5b8cff,#8a63ff)', btnfg: '#fff' },
  paper: { bg: '#f4efe4', fg: '#141414', mut: '#555', acc: '#e8452c', acc2: '#e8452c', card: '#fff', line: '#141414', btn: '#141414', btnfg: '#f4efe4' },
  sun: { bg: '#ffd400', fg: '#111', mut: '#3a3200', acc: '#111', acc2: '#d61e37', card: '#fff8cc', line: '#111', btn: '#111', btnfg: '#ffd400' },
  mint: { bg: 'linear-gradient(170deg,#0f3b2e,#061a14)', fg: '#eafff5', mut: '#9fd7bf', acc: '#4be39a', acc2: '#b8ffd9', card: 'rgba(75,227,154,.09)', line: 'rgba(75,227,154,.4)', btn: '#4be39a', btnfg: '#052014' },
  ocean: { bg: 'linear-gradient(170deg,#0b2a5a,#030b1c)', fg: '#fff', mut: '#9fb7e0', acc: '#5fd0ff', acc2: '#7aa2ff', card: 'rgba(95,208,255,.09)', line: 'rgba(95,208,255,.35)', btn: '#5fd0ff', btnfg: '#03142a' },
  rose: { bg: 'linear-gradient(170deg,#ffe4ec,#fff7ef)', fg: '#2a0b18', mut: '#6b4555', acc: '#e0245e', acc2: '#ff6f91', card: '#fff', line: '#f3a5c1', btn: '#e0245e', btnfg: '#fff' },
};
const DATA = [
  { theme: 'neon', lab: 'PC TIP', hook: 'PC suddenly\nslow?', sub: 'Check these 3 things first 👇', steps: [['💾', 'Disk almost full', 'Under 10% free slows everything down'], ['🔄', 'Restart waiting', 'Updates half-installed until you restart'], ['🚀', 'Too many startup apps', 'Each one starts with Windows']], tool: 'PC health', toolText: 'NovaDesk shows all of this the second you connect, with a fix next to each problem.', end: 'See what\'s wrong\nat a glance.' },
  { theme: 'ocean', lab: 'QUICK FIX', hook: 'Websites\nwon\'t load?', sub: 'But the Wi-Fi says connected…', steps: [['⌨️', 'Open Command Prompt', 'Search "cmd" in Start'], ['🧹', 'Type: ipconfig /flushdns', 'Clears old website addresses'], ['🌐', 'Reload the page', 'Works for most "can\'t reach this page"']], tool: 'Flush DNS', toolText: 'Or one click in NovaDesk\'s Fixes tab, on any PC you help.', end: 'One click.\nFixed.' },
  { theme: 'paper', lab: 'PRINTER HELL', hook: 'Printer says\n"offline"?', sub: 'Before you throw it out the window:', steps: [['🔌', 'Turn it off and on', 'Wait 30 seconds, really'], ['🗑️', 'Clear stuck jobs', 'One stuck job blocks all the others'], ['⚙️', 'Restart Print Spooler', 'The Windows service behind printing']], tool: 'Fix printing', toolText: 'NovaDesk clears stuck jobs and restarts the spooler in one click.', end: 'Fix printers\nfrom your couch.' },
  { theme: 'sun', lab: 'WINDOWS UPDATE', hook: 'Stuck at 0%\nfor hours?', sub: 'Windows Update is broken. Here\'s the fix:', steps: [['⏹️', 'Stop the update services', 'wuauserv and BITS'], ['🗂️', 'Clear the download folder', 'SoftwareDistribution'], ['▶️', 'Start them again', 'Then check for updates']], tool: 'Fix Windows Update', toolText: 'All three steps, one click, with live output in NovaDesk.', end: 'Updates that\nactually finish.' },
  { theme: 'rose', lab: 'FOR YOUR PARENTS', hook: 'Never read a\npassword over\nthe phone again.', sub: '', steps: [['🔢', 'They read you 9 numbers', 'Their NovaDesk ID'], ['✅', 'They click Accept', 'Nobody gets in without it'], ['🖥️', 'You see their screen', 'And fix it while they watch']], tool: 'Accept to connect', toolText: 'No passwords, no accounts. Just Accept.', end: 'Help that\'s\nactually easy.' },
  { theme: 'mint', lab: 'NOVADESK FEATURE', hook: 'Send a file to\ntheir PC in\n1 second.', sub: '', steps: [['🖱️', 'Drag it onto their screen', 'Lands on their Desktop'], ['📋', 'Or Ctrl+C here, Ctrl+V there', 'Text, files, whole folders'], ['📁', 'Or browse their drives', 'Download, upload, rename']], tool: 'Files', toolText: 'Both ways, no USB stick, no email.', end: 'Files that\njust move.' },
  { theme: 'neon', lab: 'NEW YEAR PC CHECKLIST', hook: 'Start 2027\nwith a fast PC 🎆', sub: '', steps: [['🧹', 'Clean temp files', 'Often gigabytes of junk'], ['🔄', 'Install every update', 'Windows and your apps'], ['🛟', 'Create a restore point', 'A safety net for the new year']], tool: '3 one-click fixes', toolText: 'Clean temp files, update every app, create a restore point.', end: 'Happy new\nPC year.' },
  { theme: 'paper', lab: 'GAMERS', hook: 'Shift 5 times\nmid-game and…', sub: '"Do you want to turn on Sticky Keys?" 😡', steps: [['⚙️', 'Settings → Accessibility', 'Keyboard'], ['🚫', 'Turn off the shortcut', 'For Sticky, Filter and Toggle keys'], ['🎮', 'Never again', 'Your W key is safe']], tool: 'Sticky Keys tweak', toolText: 'One switch in NovaDesk\'s Tweaks tab, on any PC.', end: 'Tweak any PC\nin one switch.' },
  { theme: 'ocean', lab: 'NOVADESK FEATURE', hook: '"Click the\nblue button"\n"WHICH ONE"', sub: '', steps: [['✏️', 'Draw on their screen', 'Circle the exact button'], ['📍', 'Or ping a spot', 'A pulse where you point'], ['✨', 'It fades by itself', 'Nothing left behind']], tool: 'Draw on screen', toolText: 'They see your marks live on their own screen.', end: 'Show, don\'t\nexplain.' },
  { theme: 'sun', lab: 'BLUE SCREENS?', hook: 'Random crashes?\nRepair Windows\nitself.', sub: '', steps: [['🛠️', 'sfc /scannow', 'Checks every system file'], ['💿', 'DISM /RestoreHealth', 'Fixes what SFC can\'t'], ['🔁', 'Restart', 'Then watch for crashes']], tool: 'Repair system files', toolText: 'SFC and DISM as admin, one click, live output.', end: 'Repair Windows\nremotely.' },
  { theme: 'mint', lab: 'NOVADESK FEATURE', hook: 'Talk while\nyou fix.', sub: 'No phone, no extra app.', steps: [['📞', 'Click the phone', 'It rings on their PC'], ['🎧', 'They answer in one click', 'Sound goes PC to PC, encrypted'], ['🔇', 'Mute any time', 'Either side can hang up']], tool: 'Voice calls', toolText: 'Built into every session.', end: 'Fix it and\ntalk it through.' },
  { theme: 'rose', lab: 'FOR TECHS', hook: 'Every session\nwrites its own\nreport.', sub: '', steps: [['🩺', 'What was wrong', 'From the PC health check'], ['⚡', 'Which fixes ran', 'With the results'], ['🧾', 'Files and chat', 'Copy it into an invoice']], tool: 'Session reports', toolText: 'History keeps every session, in and out.', end: 'Invoices in\none click.' },
  { theme: 'neon', lab: 'POWER USER', hook: 'Find anything\nwith Ctrl+K.', sub: '', steps: [['⌨️', 'Press Ctrl+K', 'In NovaDesk'], ['🔎', 'Type a name or ID', 'PCs, fixes, settings'], ['⏎', 'Press Enter', 'You\'re there']], tool: 'Ctrl+K', toolText: 'Plus tags, alerts when a PC comes online, and backups.', end: 'Built for people\nwho fix PCs.' },
];
const D = DATA[window.IDX], T = THEMES[D.theme];
const css = `
@font-face { font-family: Inter; src: url(inter-latin-wght-normal.woff2) format("woff2"); font-weight: 100 900; }
@font-face { font-family: JB; src: url(jetbrains-mono-latin-wght-normal.woff2) format("woff2"); font-weight: 100 900; }
html, body { margin: 0; width: 1080px; height: 1920px; overflow: hidden; background: ${T.bg.startsWith('#') ? T.bg : '#000'}; color: ${T.fg}; font-family: Inter, sans-serif; -webkit-font-smoothing: antialiased; }
#bg { position: absolute; inset: 0; background: ${T.bg}; }
.sc { position: absolute; inset: 0; opacity: 0; }
.lab { font: 800 34px JB, monospace; letter-spacing: .2em; color: ${T.acc}; }
#hook { display: flex; flex-direction: column; justify-content: center; padding: 0 80px; box-sizing: border-box; }
#hk { font-size: 132px; font-weight: 950; letter-spacing: -.055em; line-height: .98; margin-top: 30px; white-space: pre-line; }
#hs { font-size: 54px; font-weight: 700; color: ${T.mut}; margin-top: 40px; }
#steps { padding: 330px 70px 0; box-sizing: border-box; }
#steps h2 { font-size: 78px; font-weight: 950; letter-spacing: -.045em; line-height: 1; margin: 22px 0 46px; white-space: pre-line; }
.row { display: flex; align-items: center; gap: 30px; padding: 34px 36px; margin-bottom: 26px; border-radius: 34px; background: ${T.card}; border: 3px solid ${T.line}; }
.row .n { font: 900 64px JB, monospace; color: ${T.acc}; width: 70px; flex: none; }
.row .e { font-size: 72px; flex: none; }
.row b { display: block; font-size: 48px; font-weight: 850; letter-spacing: -.02em; line-height: 1.1; }
.row span { display: block; font-size: 34px; font-weight: 600; color: ${T.mut}; margin-top: 8px; }
#tool { display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; padding: 0 80px; box-sizing: border-box; }
#tool .or { font-size: 60px; font-weight: 800; color: ${T.mut}; }
#tool .btn { margin-top: 50px; padding: 40px 70px; border-radius: 30px; background: ${T.btn}; color: ${T.btnfg}; font-size: 72px; font-weight: 950; letter-spacing: -.03em; box-shadow: 0 20px 60px rgba(0,0,0,.25); }
#tool .tt { font-size: 50px; font-weight: 700; margin-top: 56px; line-height: 1.3; }
#tool .ok { font-size: 84px; font-weight: 950; color: ${T.acc}; margin-top: 50px; }
#end { display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; }
#end img { width: 200px; }
#e1 { font-size: 112px; font-weight: 950; letter-spacing: -.05em; line-height: 1.02; margin-top: 44px; white-space: pre-line; }
#e2 { font-size: 42px; font-weight: 700; color: ${T.mut}; margin-top: 34px; }
#url { margin-top: 56px; padding: 32px 62px; border-radius: 26px; background: ${T.btn}; color: ${T.btnfg}; font-size: 60px; font-weight: 900; }
`;
document.head.insertAdjacentHTML('beforeend', `<style>${css}</style>`);
document.body.innerHTML = `<div id="bg"></div>
<div class="sc" id="hook"><div class="lab">${D.lab}</div><div id="hk">${D.hook}</div>${D.sub ? `<div id="hs">${D.sub}</div>` : ''}</div>
<div class="sc" id="steps"><div class="lab">${D.lab}</div><h2>${D.hook.replace(/\n/g, ' ')}</h2>${D.steps.map((s, i) => `<div class="row" id="r${i}"><div class="n">${i + 1}</div><div class="e">${s[0]}</div><div><b>${s[1]}</b><span>${s[2]}</span></div></div>`).join('')}</div>
<div class="sc" id="tool"><div class="or">Or on any PC you help:</div><div class="btn" id="tbtn">${D.tool}</div><div class="tt">${D.toolText}</div><div class="ok" id="tok">✓ Done</div></div>
<div class="sc" id="end"><img src="icon.svg"><div id="e1">${D.end}</div><div id="e2">NovaDesk · free remote support for Windows</div><div id="url">novadesk.download</div></div>`;
function seek(t) {
  $('bg').style.transform = `scale(${1.05 + Math.sin(t * .4) * .03})`;
  show($('hook'), t, -1, 2.8, .2);
  rise($('hook').querySelector('.lab'), t, .05);
  rise($('hk'), t, .2, .45, 80);
  if ($('hs')) rise($('hs'), t, 1.0);
  show($('steps'), t, 2.7, 9.6, .2);
  rise($('steps').querySelector('h2'), t, 2.8);
  D.steps.forEach((_, i) => rise($('r' + i), t, 3.4 + i * 1.7, .4, 70));
  show($('tool'), t, 9.5, 12.8, .2);
  rise($('tool').querySelector('.or'), t, 9.6);
  pop($('tbtn'), t, 9.9, .4);
  $('tbtn').style.transform += ` scale(${t > 10.9 && t < 11.1 ? .93 : 1})`;
  rise($('tool').querySelector('.tt'), t, 10.3);
  pop($('tok'), t, 11.2, .35);
  show($('end'), t, 12.7, 99, .25);
  pop($('end').querySelector('img'), t, 12.8, .45);
  rise($('e1'), t, 13.1); rise($('e2'), t, 13.5); pop($('url'), t, 13.8);
}
seek(0);
