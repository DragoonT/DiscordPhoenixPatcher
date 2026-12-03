# Phoenix Patcher

## Website

Run with `pnpm dev`. Under **Desktop**, select an operating system and architecture to build a patched Discord Phoenix ZIP. Under **Android**, build and sign an APK.

## Node CLI

Use Node.js 24 or newer.

### Desktop

Run `pnpm patch-desktop` for the current computer, or select a target explicitly:

```sh
pnpm patch-desktop --platform linux --architecture x64 --output phoenix.zip
```

Supported platforms are `linux`, `osx` and `win`, each with `x64` and `arm64` builds. The CLI verifies the full package against the SHA-256 in Discord's manifest. Both the CLI and the website patch the executable before packaging the app in a ZIP. Extract the entire ZIP into an empty directory and keep the files together.

| Platform | App inside the extracted ZIP |
| -------- | ---------------------------- |
| Linux    | `bin/discord-phoenix`        |
| macOS    | `Discord Phoenix.app`        |
| Windows  | `Discord.exe`                |

Patching invalidates Discord's code signature on macOS, and macOS may refuse to run the modified app.

### Android

```sh
node scripts/patch.ts --architecture arm64_v8a --density xxhdpi --language en \
    --package com.example.phoenix --output phoenix.apk
```

To use APKs already on disk, add `--input DIRECTORY`. The directory must contain `base.apk` and the three selected `config.*.apk` files. Run `pnpm patch-apk --help` for all options.

The CLI generates a private signing key at `$XDG_STATE_HOME/phoenix-android-patcher/cli-signing-key.json`, defaulting to `~/.local/state/phoenix-android-patcher/cli-signing-key.json`. Existing installations continue using their key in the old `discord-phoenix` directory. Use `--key FILE` to choose another location. Keep this file for updates. Browser profiles and the CLI generate independent keys.
