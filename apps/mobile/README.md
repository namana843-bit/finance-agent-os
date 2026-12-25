# Finance Bots for Android

A Capacitor shell around the same desk UI the desktop app shows (`apps/dashboard`).
It builds a real installable APK, so Finance Bots opens as an app and not as a browser bookmark.

## What the app can and cannot do

The bots run through coding CLIs installed on a computer (Claude Code, OpenCode, Gemini CLI, Cline,
Codex, Cursor). A phone cannot run those, so the app is a **client**: it talks to a Finance Bots
server over the network. On first launch it asks for that server's address and remembers it.
Everything else (bots, rooms, chat history) lives on the phone; replies come from the server.

From the phone you can chat with bots and rooms, read live prices and create or edit bots.
Choosing which CLI is active, and saving connector keys, stay on the computer by design: the server
refuses those routes from anywhere but `127.0.0.1`.

## Build

Needs Node 20+, JDK 17 and the Android SDK (platform 34, build-tools 34+).

```bash
pnpm install                     # from the repo root
pnpm --filter @finance/dashboard build   # builds the web UI into apps/dashboard/dist
cd apps/mobile
pnpm sync                        # cap sync android: copies dist into the Android project
pnpm apk                         # android/gradlew assembleDebug
```

The APK lands in `apps/mobile/android/app/build/outputs/apk/debug/app-debug.apk`.
`android/local.properties` needs `sdk.dir=/path/to/Android/Sdk`.

## Install

Copy the APK to the phone (USB, Drive, WhatsApp to yourself), tap it, allow install from that app
when Android asks. Debug-signed, so Play Protect may warn once. It is not on the Play Store.

## Server prerequisite

The server listens on `127.0.0.1` only by default. To let the phone reach it, start it on the
computer with the address the phone will use:

```bash
HOST=0.0.0.0 \
ALLOWED_HOSTS=192.168.1.20 \
ALLOWED_ORIGINS=https://localhost \
pnpm start
```

- `HOST=0.0.0.0` makes it listen on the network instead of only loopback.
- `ALLOWED_HOSTS` is the address you type in the app (the DNS-rebinding guard). Comma-separate several.
- `ALLOWED_ORIGINS=https://localhost` is the app's own origin. Without it the phone's requests are
  blocked by CORS.

Then type `http://192.168.1.20:4132` on the app's first screen (same Wi-Fi), or a Tailscale
`100.x.y.z` address to reach it from anywhere.

**Keep it off the public internet.** The server has no login: anyone who can reach the port can run
your local CLIs, which means commands on your computer. Use Tailscale, or your home Wi-Fi, or put
it behind a reverse proxy that authenticates.

## Layout

- `capacitor.config.ts` — app id, name, and the `webDir` pointing at the dashboard build.
- `android/` — the generated Android project. Icons and splash are Finance Bots' own.
- Web-side changes live in `apps/dashboard`: the responsive layout, the PWA manifest, and
  `src/components/ServerSettings.tsx`.
