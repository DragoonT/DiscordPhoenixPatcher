# [Discord Phoenix Patcher](https://discord-phoenix-patcher.vendicated.workers.dev/)

A web tool to get a working Discord Phoenix build for both desktop and Android platforms.

It downloads the build from Discord's server, then applies a patch to remove the account access gate.

Unlike alternatives, this doesn't include any mods. The Phoenix build is otherwise identical to the official Discord release.

## Website

You can use the live instance at https://discord-phoenix-patcher.vendicated.workers.dev/

Run with `pnpm dev`. Under **Desktop**, select an operating system and architecture to build a patched Discord Phoenix ZIP. Under **Android**, build and sign an APK.

The website signs Android APKs with a shared key by default, so updates work across browsers and after clearing site data. The shared key is less secure because anyone can use it to sign an APK that Android could accept as an update. To use a key that stays in your browser, select **Generate local signing key** in the Android section. If you lose that key or switch signing keys, uninstall and reinstall the app before using the same package name again.

## Node CLI

Use Node.js 24 or newer.

### Desktop

Run `pnpm patch-desktop` for the current computer, or select a target explicitly:

```sh
pnpm patch-desktop --platform linux --architecture x64 --output phoenix
```

Supported platforms are `linux`, `osx` and `win`, each with `x64` and `arm64` builds. The CLI verifies the full package against the SHA-256 in Discord's manifest and saves the patched app to a new directory. The default name includes the version, platform and architecture, for example `discord-phoenix-2.0.2-linux-x64`.

| Platform | App inside the output directory |
| -------- | ------------------------------- |
| Linux    | `bin/DiscordDevelopment`        |
| macOS    | `Discord Development.app`       |
| Windows  | `DiscordDevelopment.exe`        |

Use `--output phoenix.zip` to create a ZIP and replace any existing file at that path. Extract the entire ZIP into an empty directory and keep the files together.

Patching invalidates Discord's code signature on macOS, and macOS may refuse to run the modified app.

### Android

```sh
node scripts/patchAndroid.ts --architecture arm64_v8a --density xxhdpi --language en --package com.example.phoenix --output phoenix.apk
```

The CLI replaces an existing APK at the output path. To use APKs already on disk, add `--input DIRECTORY`. The directory must contain `base.apk` and the three selected `config.*.apk` files. Run `pnpm patch-apk --help` for all options.

The CLI creates its own signing key at `$XDG_STATE_HOME/discord-phoenix-patcher/cli-signing-key.json`, defaulting to `~/.local/state/discord-phoenix-patcher/cli-signing-key.json`. It keeps using any existing key under the old `discord-phoenix` or `phoenix-android-patcher` state directories. Use `--key FILE` to choose a key explicitly. Keep your CLI key for updates.
