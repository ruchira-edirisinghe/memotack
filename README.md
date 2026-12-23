<p align="center"><img src="art/icon-rounded.png" width="110" alt="Memotack logo"></p>
<h1 align="center">Memotack</h1>
<p align="center">Things get told to you. Memotack holds on to them.</p>

A free task and reminder app for Android and Windows, made for people who forget what they were just told. Your current task stays in view: as a pinned notification on the phone and as a small widget on the PC.

![Home, daily tasks, adding a memo, dark mode and a task](art/readme/screens.webp)

## What it does

- **Catch it fast:** text, voice, photo or video. Type "call the bank tomorrow 4pm" and the reminder is set.
- **Keep it in view:** a pinned notification that is there only while something is waiting, always, or never. You choose.
- **Widgets:** your current task and one button for each kind of memo, on the phone's home screen and on the desktop.
- **Reminders that insist:** once, every 10 minutes until answered, or like an alarm with a full screen page.
- **Phone and PC stay the same:** pair them with a short code. Edits made offline are merged later.
- **Backup and restore:** one encrypted file, protected by your password.
- **Your look:** light and dark mode, colours, text size, name and picture, and features you can switch off.
- **No account, no ads, no tracking.**

## How sync works

Choose one in Settings:

| Way | What it needs |
|---|---|
| Same Wi-Fi | Nothing. Devices find each other and talk directly. |
| Wi-Fi and my server | Your own free Cloudflare server for when you are away from home. |
| Only my server | The same server, always. |
| Only this device | Nothing leaves the device. |

### Your own free server

There is no shared server. Each person can run their own on Cloudflare's free plan, and the app sets it up:

1. In the app, open Settings > Set up my own free server, and tap the link to Cloudflare.
2. Create the key with the permissions already filled in, and copy it.
3. Paste it in the app. The app creates the server, uses the key once and does not save it.

Other devices join with a code. Everything is encrypted on your device before it is sent, so the server only sees sizes and times. Removing a device gives the others a new key.

## Status

Early version. It works on the devices it was tested on, but it is not in any store yet. Keep a backup.

## Build it

| Folder | What is in it |
|---|---|
| `core/` | Rust: data, sync, pairing, encryption, backup |
| `ui/` | The screens, shared by both apps (React) |
| `android/` | Kotlin: notification, alarms, widget, sharing |
| `desktop/` | Tauri: windows, tray, shortcut key |
| `relay/` | The Cloudflare server |
| `tests/` | Server tests, and tests that drive a real phone and PC together |

You need Rust, Node.js, and for Android JDK 17+ with SDK and NDK 27. The scripts expect Windows with Git Bash.

```sh
cd ui && npm install && npm run build && cd ..

# Windows installer
cd desktop && npx @tauri-apps/cli@2 build && cd ..

# Android app
rustup target add aarch64-linux-android
sh android/build-core.sh
cd android && ./gradlew assembleDebug
```

## Test it

```sh
cargo test -p memotack-core                  # data, sync, pairing, backup
cd relay && npm install && cd .. && sh tests/relay.sh   # the server, in Cloudflare's local runtime
```

## Licence, privacy and security

- [MIT licence](LICENSE)
- [Privacy policy](PRIVACY.md)
- [Security](SECURITY.md): how data is protected, its limits, and how to report a problem privately
- [Open source parts](THIRD-PARTY-NOTICES.txt) inside the apps. After changing a dependency, run `py tools/notices.py`.

The same documents are in the app under Settings > About.
