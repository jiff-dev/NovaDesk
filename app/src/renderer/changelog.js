'use strict';
// Release notes, newest first. The app's "What's new" popup shows the first entry after an update,
// and the website's /changelog page shows all of them (the server reads this same file).
// To add notes for the next update: put a new entry at the top. "version" is the build number the
// next push to main gets: 1.0.<GitHub Actions run number - VERSION_BASE> (see build-windows.yml).
// Optional "intro": a short paragraph shown above the items; "big": the popup opens wide, for big releases.
(function (root) {
  const CHANGELOG = [
    {
      version: '1.0.64',
      date: '2026-12-31',
      title: "Downloads that don't break",
      items: [
        { icon: 'download', title: "Downloads that don't break", text: 'The download page could show "Bad gateway" when the server lost its GitHub access. It now gets the installer from GitHub\'s public links and keeps working with the last known version if GitHub can\'t be reached.' },
      ],
    },
    {
      version: '1.0.62',
      date: '2026-12-29',
      title: 'Getting ready for the Microsoft Store',
      items: [
        { icon: 'shield', title: 'Getting ready for the Microsoft Store', text: 'NovaDesk is coming to the Microsoft Store, where Microsoft signs the app, so there\'s no "Windows protected your PC" warning. The Store version works like this one: tweaks and fixes change the real Windows settings, and the Store keeps it up to date.' },
        { icon: 'lock', title: 'Privacy policy', text: 'The website now has a privacy page that says exactly what NovaDesk keeps (your ID and when you were last online) and what it never sees (your screen, files, chat and calls).' },
      ],
    },
    {
      version: '1.0.52',
      date: '2026-12-27',
      title: 'Smoother on big screens',
      items: [
        { icon: 'gauge', title: 'Smoother on big screens', text: 'On PCs without a graphics card that can encode H.264, steady video used slow software H.264. It now uses VP8 there, which is about twice as fast: at 2560×1440 from 24 to 54 fps in our test, and from 24 to 35 fps on bad Wi-Fi. The Smooth setting also keeps the frame rate up by sending a slightly smaller picture when the connection struggles.' },
      ],
    },
    {
      version: '1.0.50',
      date: '2026-12-26',
      title: 'No more freezes on bad Wi-Fi',
      items: [
        { icon: 'gauge', title: 'No more freezes on bad Wi-Fi', text: 'On a network that loses packets, like weak Wi-Fi, Fast mode could freeze for seconds and drop to 0 fps. NovaDesk now notices within a few seconds and moves the picture to steady video for the rest of the session, without reconnecting. In our test on bad Wi-Fi: from 12 fps with 2-second freezes to 42 fps with none.' },
      ],
    },
    {
      version: '1.0.45',
      date: '2026-12-23',
      title: 'Connects on any network',
      items: [
        { icon: 'network', title: 'Connects on any network', text: 'Some PCs couldn\'t connect and got "Connection lost", for example on a phone hotspot or behind a strict router. Now, when two PCs can\'t reach each other directly, NovaDesk goes through an encrypted relay instead. The toolbar then says "relayed".' },
        { icon: 'info', title: 'A clear message instead of waiting', text: 'If two PCs really can\'t connect, NovaDesk now says why after about 35 seconds, instead of showing "Connecting…" forever.' },
      ],
    },
    {
      version: '1.0.42',
      date: '2026-12-21',
      title: 'Honest fps',
      items: [
        { icon: 'gauge', title: 'Ultra is about picture quality', text: 'The Ultra setting said 120 fps, but sessions run at up to 60 fps. It is now called "Ultra · best picture": it uses more data for a sharper picture.' },
      ],
    },
    {
      version: '1.0.40',
      date: '2026-12-21',
      title: 'Your name on the home screen',
      items: [
        { icon: 'user', title: 'Your name and badges, always in view', text: 'When you are signed in, the "This desk" card shows your picture, name and badges. Click it to open your account in Settings.' },
      ],
    },
    {
      version: '1.0.38',
      date: '2026-12-21',
      title: 'Badges',
      items: [
        { icon: 'star', title: 'Badges on your name', text: 'Signed-in names can now carry badges like Owner, Staff, Partner, Supporter or Beta tester. They show next to the name in Settings and on the Accept window. Only the NovaDesk server gives them out, so nobody can fake one.' },
        { icon: 'user', title: 'Your account ID', text: 'Settings now shows the ID of the account you signed in with, with a Copy button.' },
      ],
    },
    {
      version: '1.0.36',
      date: '2026-12-21',
      title: 'Nicer sign-in',
      items: [
        { icon: 'star', title: 'Real Discord and Google buttons', text: 'The sign-in buttons now use the real Discord and Google logos and colors, in the dark and the light theme. A small Discord or Google badge on your picture shows how you signed in, also on the Accept window of the PC you connect to.' },
        { icon: 'gauge', title: 'Quieter in the tray', text: 'When you hide NovaDesk in the tray or minimize it, the Christmas snow and lights stop right away instead of after 30 seconds.' },
      ],
    },
    {
      version: '1.0.34',
      date: '2026-12-21',
      title: 'Sign in with Discord or Google',
      items: [
        { icon: 'shield', title: 'A name they can trust', text: 'Sign in with Discord or Google in Settings. When you connect, the Accept window on their PC shows a green check with the name NovaDesk checked (and your @username on Discord), so nobody can pretend to be you. Signing in is optional and they still click Accept every time.' },
        { icon: 'eye', title: "Know who's connecting", text: "When someone who isn't signed in connects, the Accept window now says the name wasn't checked, so only accept people you know." },
      ],
    },
    {
      version: '1.0.32',
      date: '2026-12-20',
      title: 'Back in faster after a crash',
      items: [
        { icon: 'restart', title: 'Reconnect right after a crash', text: "If NovaDesk on your PC crashed or lost the internet, connecting again was refused for a minute (\"already in a session\"). Now the Accept window shows on their PC within a few seconds. They still have to click Accept." },
        { icon: 'bolt', title: 'Sessions open reliably', text: 'A session tab opened right after another one could get stuck on "Connecting…". It now always starts.' },
      ],
    },
    {
      version: '1.0.30',
      date: '2026-12-18',
      title: 'Admin control without Run as admin',
      items: [
        { icon: 'shield', title: 'Get admin control', text: 'Task Manager and other admin windows ignored your clicks on PCs with the portable version. Open Tools › Get admin control: the person there clicks Yes once, and admin windows take your clicks until NovaDesk closes.' },
        { icon: 'monitor', title: 'Clear message when sharing fails', text: "If NovaDesk was opened with Run as administrator and can't share the screen, you now see why and what to do. It also tries again before giving up." },
      ],
    },
    {
      version: '1.0.28',
      date: '2026-12-17',
      title: 'Smooth on slow internet',
      items: [
        { icon: 'gauge', title: 'Fits their connection', text: 'NovaDesk now measures how much their internet can upload and sends only that. On slow connections the picture stays smooth instead of freezing and falling seconds behind.' },
        { icon: 'bolt', title: 'Much less delay', text: 'On a 5 Mbps upload the delay dropped from about 0.9 seconds to under 0.1, and the picture went from about 20 to 55 frames per second.' },
        { icon: 'activity', title: 'Quality comes back by itself', text: 'When the connection gets better, the quality goes back up step by step.' },
      ],
    },
    {
      version: '1.0.26',
      date: '2026-12-15',
      title: 'Survives driver reinstalls',
      items: [
        { icon: 'monitor', title: 'No more frozen screen', text: 'When their graphics driver is reinstalled or the screen resolution changes, NovaDesk captures the screen again on its own. Mouse clicks land in the right place too.' },
        { icon: 'shield', title: 'No more crash during driver installs', text: 'A graphics driver reinstall could close NovaDesk after a few graphics crashes. Now it keeps going.' },
        { icon: 'wifi', title: 'Reconnects on its own', text: 'If the connection drops, for example while a network driver reinstalls, the session waits up to a minute and reconnects instead of ending. Both PCs need this version.' },
      ],
    },
    {
      version: '1.0.24',
      date: '2026-12-15',
      title: 'New Discord link',
      items: [
        { icon: 'chat', title: 'Join us on Discord', text: 'The Discord button now opens our new server. The old invite link stopped working.' },
      ],
    },
    {
      version: '1.0.21',
      date: '2026-12-15',
      title: 'Tweaks, tags and a lot more',
      intro: 'The biggest update yet: Windows tweaks, 12 more fixes, a closer look at the PC you help, and a home screen that keeps your PCs in order. NovaDesk also feels more alive.',
      big: true,
      items: [
        { icon: 'sliders', title: 'Windows tweaks', text: 'A new Tweaks tab switches 22 Windows settings on the PC you help: file extensions, the classic right-click menu, taskbar on the left, tips and ads, mouse acceleration, Game Mode and more. The person there sees each change.' },
        { icon: 'wrench', title: '12 more one-click fixes', text: 'Fix the sound, Windows Search, broken icons, Teams and OneDrive. Clear browser caches, update every app at once and clean up old Windows updates.' },
        { icon: 'gauge', title: 'A closer look at their PC', text: 'The PC panel now shows the network with a connection test, security (antivirus, firewall, BitLocker, other remote access apps), crashes and device problems from the last 7 days, and the installed programs, with Uninstall.' },
        { icon: 'tag', title: 'Tags, sorting and alerts', text: 'Give your PCs tags like Family or Work and click one to see only those. Sort by name or online first, see when each PC was last online, and get an alert when one comes online.' },
        { icon: 'command', title: 'Find anything with Ctrl+K', text: 'A command bar finds a PC, a page or an action as you type. Press ? to see every keyboard shortcut.' },
        { icon: 'typeText', title: 'Type text, view only', text: 'Type a long link or a licence key on their PC in one go, whatever their keyboard language. View only lets you watch without your mouse and keyboard going there. A clock shows how long you have been connected.' },
        { icon: 'save', title: 'Back up and export', text: 'Save your PCs and settings to a file and bring them back on another computer. Export your history as a spreadsheet for Excel.' },
        { icon: 'zap', title: 'Feels more alive', text: 'Numbers count up, cards slide in, online dots pulse and a PC that just came online flashes once. Chat shows when the other person is typing, and the title bar shows how fast the server answers.' },
      ],
    },
    {
      version: '1.0.18',
      date: '2026-12-15',
      title: 'More colour, still clean',
      items: [
        { icon: 'eye', title: 'Colour where it helps', text: 'Each number on the home screen, each menu item and each kind of activity has its own colour, so you can tell them apart at a glance. Still no gradients or glows.' },
        { icon: 'monitor', title: 'Easier to read', text: 'The background is a little darker and slightly blue, so cards and panels stand out from it. Your ID card is lightly tinted so it is easy to find.' },
        { icon: 'settings', title: 'Small clean-ups', text: 'The logo and the CPU and memory graphs lost their glow, and the video engine setting no longer starts with an emoji.' },
      ],
    },
    {
      version: '1.0.15',
      date: '2026-12-14',
      title: 'A new look, and lighter',
      items: [
        { icon: 'eye', title: 'A cleaner, quieter look', text: 'Flat colours instead of gradients and glows, thin line icons, calmer greys and smaller corners. The accent colour you pick in Settings is now one solid colour.' },
        { icon: 'bolt', title: 'Half the CPU with the holiday theme on', text: 'The Christmas lights, snow and Santa hat now use about half as much CPU while NovaDesk sits open, and less on high-resolution screens. They look the same.' },
        { icon: 'home', title: 'A calmer home screen', text: 'Your recent PCs are no longer redrawn every minute just to update "5 min ago", and new users no longer see the three steps twice.' },
      ],
    },
    {
      version: '1.0.10',
      date: '2026-12-13',
      title: 'A fresh home screen',
      intro: 'A redesigned home screen that gets you back into the PCs you help faster, plus a round of fixes for a smoother, safer session.',
      items: [
        { icon: 'bolt', title: 'Quick connect', text: 'Your favorite and most recent PCs sit at the top as one-click buttons, with a green dot when they are online.' },
        { icon: 'activity', title: 'Activity at a glance', text: 'A new list next to your recent PCs shows your latest sessions and file transfers, how long they took and how many fixes you ran.' },
        { icon: 'gauge', title: 'Your last six months', text: 'The numbers on the home screen now have colours and a small chart of the last six months. Point at one to see each month.' },
        { icon: 'rocket', title: 'Easier invites', text: 'The "Helping someone new?" card shows the three steps right next to the Copy invite button.' },
        { icon: 'shield', title: 'Safer file drops', text: 'Files can only arrive the way a session allows: from the helper to the PC being helped, clipboard both ways, and downloads you asked for.' },
        { icon: 'clipboard', title: 'More reliable copy and paste', text: 'Copying files now retries when another app is busy with the Windows clipboard, instead of failing.' },
        { icon: 'wrench', title: 'Steadier sessions', text: 'If a session tab crashes or closes mid-session, the speed boost turns off and updates are no longer held back. Reconnecting right after closing a tab works every time.' },
        { icon: 'globe', title: 'A faster website', text: 'novadesk.download now loads about ten times faster, with new pictures of the app.' },
      ],
    },
    {
      version: '1.0.0',
      date: '2026-12-12',
      title: 'NovaDesk 1.0',
      big: true,
      intro: 'The biggest update ever. NovaDesk is now a complete help desk: see what is wrong with a PC, fix it in one click, move files, talk and point things out, all without leaving the session.',
      items: [
        { icon: 'grid', title: 'Help desk panel', text: 'A new panel beside their screen with everything you need to help: PC, Fixes, Files and Chat. Open it from the toolbar and close it when you just want the screen.' },
        { icon: 'pulse', title: 'PC health at a glance', text: 'Connect and see straight away what is wrong: a full disk, antivirus off, a restart needed for updates, no updates for months, a weak Wi-Fi signal or a worn-out battery. Each problem comes with its fix.' },
        { icon: 'gauge', title: 'Live CPU, memory and apps', text: 'See which app slows the PC down and end it right there, turn startup apps off, and read the full specs: processor, graphics, memory, disks and Windows version.' },
        { icon: 'wrench', title: '14 one-click fixes', text: 'Clean temp files, flush DNS, restart Explorer, fix printing or Windows Update, repair system files with SFC and DISM, check the disk, run a virus scan and more, with live progress.' },
        { icon: 'folder', title: 'Browse their files', text: 'Look through the folders and drives of the other PC, download and upload files, make folders, rename and delete. No more asking them to find a file.' },
        { icon: 'phone', title: 'Voice calls', text: 'Call the person you are helping right from the session. It rings on their side and they answer with one click. No phone, no other app.' },
        { icon: 'pen', title: 'Draw on their screen', text: 'Circle a button or point at something: your marks show up on their screen and fade away after a few seconds.' },
        { icon: 'eye', title: 'They see everything you do', text: 'The person you help gets a live list of what happens: files you opened, fixes you ran, apps you closed. Accept is still the only way in.' },
        { icon: 'report', title: 'Session reports and notes', text: 'When you are done, get a summary of the session: what was found, what was fixed, files moved and call time. Saved PCs now show their specs and your notes.' },
        { icon: 'home', title: 'A new home', text: 'Your month in numbers (sessions, time helping, fixes and files) and a ready-made invite to send to someone new.' },
        { icon: 'sun', title: 'Light theme and a new logo', text: 'Prefer light? Settings has Dark, Light and Match Windows. And NovaDesk has a fresh new icon on your desktop, taskbar and tray.' },
        { icon: 'bolt', title: 'Lighter on your PC', text: 'The holiday snow stops when nobody is using NovaDesk and the lights pause during sessions, so NovaDesk uses almost no CPU while it waits for a connection.' },
      ],
    },
    {
      version: '0.2.76',
      date: '2026-12-11',
      title: 'Updates in our Discord',
      items: [
        { icon: 'chat', title: 'Never miss an update', text: 'Every new NovaDesk version is now announced in the #changelog channel on our Discord, with everything that changed.' },
      ],
    },
    {
      version: '0.2.74',
      date: '2026-12-11',
      title: 'Lots of new settings',
      items: [
        { icon: 'settings', title: 'Make NovaDesk yours', text: 'Settings has many new options: accent colour, bigger or smaller text, a compact layout, fewer animations, and whether cards show screen previews.' },
        { icon: 'monitor', title: 'Choose how sessions start', text: 'Pick the picture quality, fullscreen or actual size, sound, the connection details and slow-connection warning, a confirm step before disconnecting, chat sounds and the screenshot format.' },
        { icon: 'shield', title: 'When someone connects', text: 'Choose how long you have to answer, whether a sound plays and whether NovaDesk jumps to the front. You can also limit how much upload a shared screen uses.' },
        { icon: 'cpu', title: 'Fix for stubborn freezes', text: 'If the picture keeps freezing on one PC, you can have the processor handle video instead of the graphics card.' },
        { icon: 'trash', title: 'History & privacy', text: 'Keep history forever or for 1 to 90 days, stop saving screen previews, clear history with one click, or reset every setting.' },
      ],
    },
    {
      version: '0.2.73',
      date: '2026-12-11',
      title: 'Much faster file copies',
      items: [
        { icon: 'upload', title: 'Files copy up to 4x faster', text: 'Dragging or pasting files to the other PC is much faster now, especially while the picture is busy. Fast internet finally gets used: files go in big blocks instead of tiny pieces, and reading, sending and saving all happen at the same time.' },
      ],
    },
    {
      version: '0.2.71',
      date: '2026-12-11',
      title: 'A colourful new look',
      items: [
        { icon: 'star', title: 'All-new icons', text: 'Every icon in NovaDesk has been redrawn in full colour: the toolbar, the menus, the sidebar and the Tools list. Easier to find what you need at a glance.' },
      ],
    },
    {
      version: '0.2.70',
      date: '2026-12-11',
      title: 'New icons',
      items: [
        { icon: 'star', title: 'Fresh icons', text: 'Home, Favorites and Settings have new hand-picked icons, with a warm yellow star for your favorite PCs.' },
      ],
    },
    {
      version: '0.2.69',
      date: '2026-12-11',
      title: 'No more frozen picture',
      items: [
        { icon: 'activity', title: 'Frozen picture fixed', text: 'Sometimes the picture of the other PC froze and stayed frozen until you reconnected. Usually the graphics driver got stuck. NovaDesk now spots this and gets the picture moving again within about 2 seconds. If it keeps happening on a PC, NovaDesk switches that PC to its processor for video, which never gets stuck.' },
        { icon: 'download', title: 'Smooth while copying files', text: 'Big file copies no longer hold the picture back.' },
      ],
    },
    {
      version: '0.2.68',
      date: '2026-12-11',
      title: 'Your language, your keyboard',
      items: [
        { icon: 'chat', title: 'NovaDesk speaks your language', text: 'The app now comes in English, Ελληνικά, Deutsch, Español, Français, Italiano, Português and Türkçe. It picks your Windows language automatically, and you can change it in Settings.' },
        { icon: 'terminal', title: 'Any keyboard, any PC', text: 'Typing now uses your own keyboard layout, so a German, French or Greek keyboard types the right letters, symbols and accents on a PC set to English (and the other way round). Games can switch to physical keys in Settings.' },
        { icon: 'activity', title: 'Slow connection warning', text: 'When the internet between the two PCs is slow, or the other PC is too busy, you see a warning in the toolbar with what is going on, instead of just lag.' },
        { icon: 'clock', title: 'Changelog on the website', text: 'Every update and what changed is now listed at novadesk.download/changelog.' },
      ],
    },
    {
      version: '0.2.65',
      date: '2026-12-09',
      title: 'Updates arrive faster',
      items: [
        { icon: 'download', title: 'Faster updates', text: 'NovaDesk checks for updates every 10 minutes and whenever you come back to the window, so new versions show up within minutes.' },
        { icon: 'check', title: 'Download progress bar fixed', text: 'The bar now fills up while an update downloads.' },
      ],
    },
    {
      version: '0.2.64',
      date: '2026-12-09',
      title: 'Search, shortcuts and a fresh home screen',
      items: [
        { icon: 'search', title: 'Search your desks', text: 'Find a PC in your recent list by name or ID. Press / to search and Enter to connect to the first match.' },
        { icon: 'monitor', title: 'Fresh look for the home screen', text: 'Desks without a preview get their own colored badge, the Connect button lights up once an ID is complete, and pasting a full ID connects right away.' },
        { icon: 'activity', title: 'Lighter in the background', text: 'The home screen no longer redraws every 10 seconds, online checks pause while NovaDesk is minimized, and the app starts faster from the second launch.' },
        { icon: 'clock', title: 'Shortcuts', text: 'Ctrl+L jumps to the ID bar and Ctrl+1 to Ctrl+5 switch pages.' },
      ],
    },
    {
      version: '0.2.63',
      date: '2026-12-08',
      title: 'Faster sessions',
      items: [
        { icon: 'activity', title: 'Faster sessions', text: 'Fast mode sends each video frame with one less copy, and the remote screen puts its pieces back together quicker. Less CPU, smoother picture.' },
        { icon: 'mouse', title: 'Snappier mouse', text: 'Mouse moves no longer measure the screen on every event, so the pointer keeps up better with high-rate gaming mice.' },
        { icon: 'star', title: '"What\'s new" after updates', text: 'After NovaDesk updates itself, it shows what changed, once.' },
      ],
    },
    {
      version: '0.2.56',
      date: '2026-12-05',
      title: 'Christmas theme',
      items: [
        { icon: 'star', title: 'Christmas theme', text: 'Snow, lights and a Santa hat until January 6. It pauses during sessions and can be turned off in Settings > Look & feel.' },
      ],
    },
  ];
  if (typeof module !== 'undefined' && module.exports) module.exports = CHANGELOG;
  else root.NOVA_CHANGELOG = CHANGELOG;
})(typeof window !== 'undefined' ? window : globalThis);
