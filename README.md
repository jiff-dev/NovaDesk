# NovaDesk

Your own self-hosted remote desktop app. It works like AnyDesk: every PC gets a 9-digit ID and a password, you type the other PC's ID, and you see and control its screen.

```
 PC A (NovaDesk) ──┐                     ┌── PC B (NovaDesk)
                   ├─ ID server (yours) ─┤   only for finding each other
                   └──── direct P2P video + input (WebRTC, encrypted) ────┘
```

## What it does

- 9-digit ID per PC (kept across restarts) and a random session password
- **Unattended access**: set a permanent password in Settings
- **No password?** The remote user gets an Accept / Deny prompt
- Live screen at up to 60 fps. Prefers H.264, which uses your graphics card's hardware encoder
- Full mouse (all 5 buttons and the wheel) and keyboard control. Keys are sent as scan codes, so any keyboard layout works
- System audio from Windows PCs
- Two-way clipboard sync (text)
- Quality presets: Balanced, Smooth (keeps fps up) and Sharp (keeps text crisp)
- Live stats: resolution, fps, bitrate, ping and codec
- Fullscreen mode, plus buttons for the Win key and Ctrl+Shift+Esc
- The host sees a "being shared" screen with an "Allow control" toggle and a Disconnect button
- The password is checked with a challenge/response (HMAC-SHA256), so it never crosses the network. 5 wrong tries lock connections for 60 seconds
- Video, audio and input go peer to peer, encrypted with DTLS-SRTP. Your ID server never sees them

## 1. Run the ID server

Any small VPS works (1 vCPU is plenty). It needs Node.js 18 or newer.

```bash
cd server
npm install
PORT=8080 node server.js
```

Open TCP port 8080 in the VPS firewall. In the app, go to **Settings → ID server** and enter `ws://YOUR_VPS_IP:8080`.

For use over the internet, put it behind TLS (Caddy or nginx) and use `wss://`. For example, a Caddyfile:

```
desk.yourdomain.com {
    reverse_proxy localhost:8080
}
```

To test on one LAN only, run the server on any PC on that network and use `ws://192.168.x.x:8080`.

### TURN server (recommended for internet use)

Most connections go direct. When both PCs sit behind strict routers or CGNAT, traffic has to be relayed through a TURN server. Install coturn on the same VPS:

```bash
sudo apt install coturn
```

Add to `/etc/turnserver.conf`:

```
listening-port=3478
fingerprint
lt-cred-mech
user=nova:CHANGE_ME_STRONG
realm=novadesk
```

Then enable and start it:

```bash
sudo systemctl enable --now coturn
```

Open UDP and TCP port 3478, plus UDP 49152–65535. In the app, go to **Settings → STUN / TURN servers**:

```json
[
  { "urls": "stun:stun.l.google.com:19302" },
  { "urls": "turn:YOUR_VPS_IP:3478", "username": "nova", "credential": "CHANGE_ME_STRONG" }
]
```

## 2. Run the app on Windows

Install Node.js LTS, then:

```bash
cd app
npm install
npm start
```

To build a single portable `NovaDesk.exe`, run this on Windows:

```bash
npm run dist
```

The exe lands in `app/dist/`. Copy it to any PC.

To run a second copy on the same PC for testing, give it its own profile:

```bash
set NOVADESK_PROFILE=C:\temp\nova2 && npm start
```

## Tweaker notes and limits

- **Admin windows:** Windows blocks input from normal apps into elevated windows (Task Manager, regedit, installers). Run NovaDesk as admin on the host if you need to control those.
- **UAC prompts, the login screen and Ctrl+Alt+Del** run on the secure desktop. Controlling those needs a Windows service running as SYSTEM, the way AnyDesk installs one. That's the next big step for this project.
- **Alt+Tab and the Win key** are caught by your local Windows before the app sees them. Use the toolbar buttons for now. A low-level keyboard hook would fix this.
- **Multiple monitors:** pick which one to share in Settings on the host.
- **Platforms:** input injection works on Windows (SendInput) and Linux X11 (needs `xdotool`). macOS hosts are view-only for now. Any of them can be the viewer.
- **Bitrate:** a static desktop uses very little bandwidth. Motion goes up to roughly 8 Mbps (Balanced) or 20 Mbps (Sharp). The limits are in `QUALITY` in `src/renderer/renderer.js`.

## Project layout

```
server/server.js          ID registry and signaling relay (WebSocket)
app/src/main.js           Electron main: window, screen picker, settings, IPC
app/src/input.js          Mouse and keyboard injection (Windows SendInput / Linux xdotool)
app/src/preload.js        Safe bridge between the UI and the main process
app/src/renderer/         UI and all WebRTC session logic (renderer.js)
```

## Auto-updates

Every push to `main` builds a new version on GitHub Actions and publishes it as a GitHub Release (`v0.2.<build number>`).
Installed copies check `<ID server>/update/latest.yml` on start and every 30 minutes, download in the background,
and show **Restart to update** in the sidebar. The portable exe doesn't auto-update.

The ID server reads the newest release from GitHub. Because the repo is private, give the server a read-only token:

1. GitHub → Settings → Developer settings → Fine-grained tokens → Generate new token
2. Repository access: only `NovaDesk`. Permissions: **Contents: Read-only**
3. Railway → your service → Variables → add `GITHUB_TOKEN` = the token

`https://novadesk.download/download` always serves the newest installer, so that's the link to send friends.

## Ideas for next steps

File transfer over a data channel, chat, a Windows service for UAC and the login screen, multi-monitor switching from the viewer, an address book, session recording, and a tray icon that starts with Windows.
