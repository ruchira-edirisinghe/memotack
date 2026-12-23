<p align="center"><img src="art/readme/banner.webp" width="100%" alt="Memotack. Things get told to you. Memotack holds on to them."></p>

<p align="center">
  <a href="https://github.com/ruchira-edirisinghe/memotack/releases/latest"><img src="https://img.shields.io/github/v/release/ruchira-edirisinghe/memotack?label=download&color=7C3AED&style=for-the-badge" alt="Latest release"></a>
  <img src="https://img.shields.io/badge/Android-8%2B-7ED321?style=for-the-badge&logo=android&logoColor=white" alt="Android 8 or newer">
  <img src="https://img.shields.io/badge/Windows-10%20%7C%2011-5B12D6?style=for-the-badge" alt="Windows 10 and 11">
  <a href="LICENSE"><img src="https://img.shields.io/badge/licence-MIT-2B2833?style=for-the-badge" alt="MIT licence"></a>
</p>

<p align="center">
  <b>Someone tells you something. Two minutes later it is gone.</b><br>
  Memotack is a free task and reminder app for that moment. Catch it in seconds,<br>
  then keep it in front of you, on your phone and your PC, until it is done.
</p>

<p align="center">
  <a href="#get-it">Get it</a> &nbsp;•&nbsp;
  <a href="#what-it-does">What it does</a> &nbsp;•&nbsp;
  <a href="#phone-and-pc-together">Sync</a> &nbsp;•&nbsp;
  <a href="#your-privacy">Privacy</a> &nbsp;•&nbsp;
  <a href="#build-it-yourself">Build it</a>
</p>

<p align="center">
  <img src="art/readme/home.webp" width="24%" alt="Home screen with today's tasks">
  <img src="art/readme/pin.webp" width="24%" alt="The current task pinned in the notifications">
  <img src="art/readme/capture.webp" width="24%" alt="Adding a task by typing, talking or taking a photo">
  <img src="art/readme/remind.webp" width="24%" alt="Choosing how strongly a reminder insists">
</p>

## Get it

| | Download | Good to know |
|---|---|---|
| **Android** | [`Memotack-android.apk`](https://github.com/ruchira-edirisinghe/memotack/releases/latest) | Android 8 or newer, 64-bit. Your phone asks you to allow installs from your browser. |
| **Windows** | [`Memotack-windows-setup.exe`](https://github.com/ruchira-edirisinghe/memotack/releases/latest) | Windows 10 or 11. If Windows says "unknown publisher", choose **More info**, then **Run anyway**. |

A Google Play version is on its way. Memotack is free, with no account to create.

## What it does

| | |
|---|---|
| ⚡ **Catch it fast** | Type, talk, or take a photo or video. Write "call the bank tomorrow 4pm" and the reminder is set. |
| 📌 **Keep it in view** | Your current task is pinned in your notifications, with its steps and what comes next. Show it always, only while something is waiting, or never. |
| 🔔 **Reminders that insist** | Once, every 10 minutes until you answer, or like an alarm with a full screen page. |
| 🧩 **Widgets** | Your task and one button for each kind of memo, on your home screen and your desktop. |
| 👣 **Small steps** | Break a task down, note who asked for it, and keep personal and office things apart. |
| 🎨 **Yours to shape** | Light and dark mode, a colour for each task, text size, your name and picture. Sort tasks the way you think. Switch off what you do not use. |
| 💾 **Backup** | One encrypted file that only your password opens. |

<p align="center">
  <img src="art/readme/day.webp" width="24%" alt="Tasks in their own colours, with Undo after a wrong tap">
  <img src="art/readme/sort.webp" width="24%" alt="Choosing how tasks are sorted">
  <img src="art/readme/widget.webp" width="24%" alt="The home screen widget in light and dark">
  <img src="art/readme/pc.webp" width="24%" alt="Phone and PC with the same tasks">
</p>

## Phone and PC together

<p align="center"><img src="art/readme/desktop.webp" width="100%" alt="The desktop widget in light and dark"></p>

1. On one device, open **Settings > Sync > Add a device**. It shows a short code.
2. On the other, tap **Type a code** and enter it.

That is all. Changes made offline are merged later. You choose how they talk:

| Way | What it needs |
|---|---|
| **Same Wi-Fi** | Nothing. Devices find each other and talk directly. |
| **Wi-Fi and my server** | Your own free server, for when you are away from home. |
| **Only my server** | The same server, always. |
| **Only this device** | Nothing leaves the device. |

<details>
<summary><b>Set up your own free server</b> (optional)</summary>
<br>

There is no shared server. Each person can run their own on Cloudflare's free plan, and the app sets it up:

1. In the app, open **Settings > Sync > Set up my own free server** and tap the link to Cloudflare.
2. Create the key, with the permissions already filled in, and copy it.
3. Paste it in the app. The app creates the server, uses the key once and does not save it.

Your other devices join with a code. Removing a device gives the others a new key.

</details>

## Your privacy

- **No account, no ads, no analytics, no tracking.**
- Your tasks stay on your devices.
- If you use your own server, everything is encrypted before it leaves your device. The server only sees sizes and times.

Read the [privacy policy](PRIVACY.md), or see [how your data is protected](SECURITY.md) and how to report a problem privately.

> [!NOTE]
> Memotack is still young. It works on the devices it was tested on, but please keep a backup.

## Build it yourself

<details>
<summary><b>What is in each folder</b></summary>
<br>

| Folder | What is in it |
|---|---|
| `core/` | Rust: data, sync, pairing, encryption, backup |
| `ui/` | The screens, shared by both apps (React) |
| `android/` | Kotlin: notification, alarms, widget, sharing |
| `desktop/` | Tauri: windows, tray, shortcut key |
| `relay/` | The Cloudflare server |
| `tests/` | Server tests, and tests that drive a real phone and PC together |

</details>

You need Rust, Node.js, and for Android JDK 17+ with the SDK and NDK 27. The scripts expect Windows with Git Bash.

```sh
cd ui && npm install && npm run build && cd ..

# Windows installer
cd desktop && npx @tauri-apps/cli@2 build && cd ..

# Android app
rustup target add aarch64-linux-android
sh android/build-core.sh
cd android && ./gradlew assembleDebug
```

Run the tests:

```sh
cargo test -p memotack-core                             # data, sync, pairing, backup
node tests/ui.mjs                                       # the screens, in a browser, after building ui/
cd relay && npm install && cd .. && sh tests/relay.sh   # the server, in Cloudflare's local runtime
```

After changing a dependency, run `py tools/notices.py` to refresh the list of open source parts.

## Helping

Ideas and fixes are welcome. Read [how a change gets in](CONTRIBUTING.md) first: I approve every change myself.

## Licence

[MIT](LICENSE). Memotack is built with [open source parts](THIRD-PARTY-NOTICES.txt), listed in the app too under **Settings > About**.

The code is free for everyone. The name Memotack, the icon and the logo are not: a changed version needs [its own name and logo](NAME-AND-LOGO.md).

<p align="center"><br>
  <img src="art/icon-rounded.png" width="72" alt=""><br>
  <b>Made by <a href="https://github.com/ruchira-edirisinghe">Ruchira Edirisinghe</a></b><br>
  Useful to you? A star helps other people find it.
</p>
