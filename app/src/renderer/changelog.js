'use strict';
// Release notes, newest first. The app's "What's new" popup shows the first entry after an update,
// and the website's /changelog page shows all of them (the server reads this same file).
// To add notes for the next update: put a new entry at the top. "version" is the build number the
// next push to main gets (0.2.<GitHub Actions run number>).
(function (root) {
  const CHANGELOG = [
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
