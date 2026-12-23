# NovaDesk

Free remote support for Windows. Every PC gets a 9-digit ID. You type the other PC's ID, the person there clicks **Accept**, and you see and control their screen.

Website and download: https://novadesk.download

```
 Your PC (NovaDesk) ──┐                       ┌── Their PC (NovaDesk)
                      ├─ ID server ───────────┤   only for finding each other
                      └── direct P2P video + input (WebRTC, encrypted) ──┘
```

## Built to be hard to misuse

Remote support apps are a favourite tool of phone scammers. NovaDesk leaves out what they rely on:

- **Accept is the only way in.** No passwords, no unattended access, nothing that starts with Windows.
- **The person at the PC sees everything.** A "What they're doing" list shows each action as it happens. Their screen is never blacked out and their mouse and keyboard are never blocked.
- **No free-form remote terminal.** Repairs and Windows tweaks come from a fixed list in the app ([`app/src/fixes.js`](app/src/fixes.js)). Each one is shown to the person at the PC.
- **One click ends it.** The person at the PC can disconnect at any time.

## What it does

- Live screen at up to 60 fps (H.264 on the graphics card when available), full mouse and keyboard, system audio
- Copy and paste text and files both ways, drag and drop files
- Chat, voice call and drawing on their screen
- PC health: specs, live CPU and memory, startup apps, network test, security overview, recent crashes, installed programs
- 26 one-click fixes and 22 Windows tweaks
- Session reports and notes for each PC, tags, online alerts, Ctrl+K command bar
- 8 languages: English, Greek, German, Spanish, French, Italian, Portuguese, Turkish
- Automatic updates for the installed version

## Run the ID server

The server finds PCs for each other and relays the connection setup. Video and input go directly between the PCs, encrypted with DTLS-SRTP, and never pass through it.

```bash
cd server
npm install
PORT=8080 node server.js
```

Put it behind TLS (Caddy or nginx) for internet use, then set **Settings → ID server** in the app to `wss://your.domain`.

Optional environment variables: `GITHUB_REPO` and `GITHUB_TOKEN` (to serve updates from GitHub Releases), `DISCORD_WEBHOOK`, `STATS_KEY`, `DB_FILE`.

Optional sign-in for technicians (Discord, Google): set `AUTH_SECRET` (a long random string), `PUBLIC_URL` (the server's public address, for example `https://novadesk.download`) and, for each provider you want, `DISCORD_CLIENT_ID` + `DISCORD_CLIENT_SECRET` and/or `GOOGLE_CLIENT_ID` + `GOOGLE_CLIENT_SECRET`. The return addresses to register with the providers are `<PUBLIC_URL>/auth/callback/discord` and `<PUBLIC_URL>/auth/callback/google`. Buttons for providers that aren't set up stay hidden. Changing `AUTH_SECRET` signs everyone out.

Relay for PCs that can't connect directly (phone hotspots, carrier-grade NAT, strict firewalls): without one, those sessions fail with "Couldn't connect". The app always tries the direct path first and only uses the relay when it must; the relayed stream stays end-to-end encrypted. Set one of these on the server, which hands the app short-lived logins:
- Cloudflare (has a free monthly allowance): `CF_TURN_KEY_ID` and `CF_TURN_API_TOKEN` from the Cloudflare dashboard, Realtime → TURN Server → Create.
- Your own coturn with `use-auth-secret`: `TURN_URLS` (comma-separated, e.g. `turn:turn.example.com:3478,turns:turn.example.com:443?transport=tcp`) and `TURN_SECRET`.
- Any TURN service with a fixed login: `TURN_URLS`, `TURN_USERNAME`, `TURN_CREDENTIAL`.

Badges (Owner, Staff, Partner, Supporter, Beta tester) next to a signed-in name: set `BADGES` to a comma-separated list of `<account id>=<badges>`, for example `BADGES=discord:123456789012345678=owner,google:1098765=staff+beta`. The account ID is shown in the app under **Settings → Account** with a Copy button. Only the server gives out badges, and changes show the next time the app connects.

## Run or build the app

Needs Node.js LTS. On Windows:

```bash
cd app
npm install
npm start
```

`npm run dist` builds the installer and the portable exe into `app/dist/`.

To run a second copy on the same PC for testing, give it its own profile:

```bash
set NOVADESK_PROFILE=C:\temp\nova2 && npm start
```

## Releases

Every push to `main` is built, tested on Windows and published by GitHub Actions ([`.github/workflows/build-windows.yml`](.github/workflows/build-windows.yml)). Release builds only come from that workflow.

## Code signing policy

Windows releases are built on GitHub-hosted runners from this repository. Free code signing is provided by [SignPath.io](https://about.signpath.io), with a certificate by the [SignPath Foundation](https://signpath.org).

- Committers, reviewers and approvers: the owner of this repository ([jiff-dev](https://github.com/jiff-dev))

Every release is approved by hand before it is signed.

## Privacy

NovaDesk sends nothing about you or your PC to anyone except the PC you connect to. The ID server stores each PC's ID, the app version and when it was last online, so it can connect PCs and count how many are in use. It never sees your screen, files, chat or keystrokes.

Signing in is optional. If you sign in with Discord or Google, NovaDesk asks only for your account's name, picture and ID (and your username on Discord), never your email, password or contacts. The server keeps no account database: the name goes into a signed token saved in the app on your PC, and is shown to people you connect to, on their Accept window. Sign out in Settings to delete it.

## License

[MIT](LICENSE)
