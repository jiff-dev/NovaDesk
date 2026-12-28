# Microsoft Store submission: NovaDesk

## Package identity (from Partner Center → your app → Product identity)
Send these three to Claude; they go into `app/package.json` → `build.appx`:
- Package/Identity/Name (e.g. `12345YourName.NovaDesk`)
- Package/Identity/Publisher (starts with `CN=`)
- Package/Properties/PublisherDisplayName

Then the Windows build makes `NovaDesk-<version>-store.appx` (GitHub Actions → the run → Artifacts → NovaDesk-store-package). Upload that file under **Packages**.

## Listing (English)

**Name:** NovaDesk

**Short description:**
Free remote support for Windows. Connect with a 9-digit ID, they click Accept, and you fix their PC with one-click fixes, file transfer, voice calls and drawing on their screen.

**Description:**
NovaDesk is a free remote support app for Windows, made for PC techs, tweakers and anyone who helps family and friends with their computer.

• Connect with a 9-digit ID. Nobody gets in until the person at the PC clicks Accept.
• Smooth video with GPU encoding, and steady video that keeps going on weak Wi-Fi.
• PC health at a glance: full disk, pending restart, antivirus off, worn battery.
• One-click fixes: clean temp files, flush DNS, fix printing, sound and Windows Update, repair system files (SFC and DISM), update every app.
• Windows tweaks: file extensions, classic right-click menu, taskbar alignment, tips and ads, Sticky Keys, mouse acceleration and more.
• Browse their files, drag and drop both ways, shared clipboard.
• Voice calls and drawing on their screen built in.
• A report for every session.
• The person you help sees a live list of everything you do, and moving their own mouse pauses you.
• Optional sign-in with Discord or Google shows a checked name on the Accept window.

The screen, sound, keystrokes and files go straight between the two PCs, encrypted. No account is needed.

**Features (one per line):**
Connect with a 9-digit ID and Accept
One-click fixes and Windows tweaks
PC health check
File transfer and shared clipboard
Voice calls and drawing on screen
Session reports
Encrypted, PC to PC

**Category:** Utilities & tools (subcategory: none)
**Website:** https://novadesk.download
**Support contact:** https://discord.gg/z6YEMq3CGC
**Privacy policy URL:** https://novadesk.download/privacy

## Restricted capabilities: "Why do you need them?"
Paste into the submission notes for certification.

- **runFullTrust:** NovaDesk is a desktop remote support app (Electron). It captures the screen, injects mouse and keyboard input for the remote technician, and runs Windows maintenance tools the technician starts, which requires a full-trust desktop process.
- **allowElevation:** "Get admin control" lets a technician control admin windows (Task Manager, installers) on the remote PC. It starts NovaDesk's input helper with the normal Windows UAC prompt, which the person at the PC must approve. Nothing is elevated without that prompt.
- **unvirtualizedResources:** NovaDesk's Windows tweaks and one-click fixes change real Windows settings for the user (for example "show file name extensions" in HKCU\Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced, or cleaning temp files in AppData). With write virtualization those changes would only go to a private copy and have no effect. Every change is started by the technician and shown to the person at the PC in a live activity list.

## Age rating questionnaire
No violence, no user-generated public content, no purchases. It does allow communication between users (voice calls and chat between the two connected PCs, only after the person at the PC clicks Accept).
