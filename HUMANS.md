# How the Phoenix patch works

Discord's Android alpha ships two clients. On a fresh install it normally opens the React Native client. The native Phoenix client is already in the download. To try it, we need to change one startup decision and give Android an APK it can install alongside Discord.

## What goes into the APK

Google Play splits an app into pieces so a phone only downloads the code and resources it needs. For example, an x86-64 emulator using HDPI and English gets four files from the same alpha release.

| File                | What we use                                                                      |
| ------------------- | -------------------------------------------------------------------------------- |
| `base.apk`          | The launcher bytecode, app manifest, assets and common resources                 |
| `config.x86_64.apk` | Native libraries for that CPU, including `lib/x86_64/liblibdiscord_wasm_host.so` |
| `config.hdpi.apk`   | Resources for the selected display density                                       |
| `config.en.apk`     | English language resources                                                       |

The browser looks up the latest alpha version once and requests all four files through the site's download proxy. The proxy exists because the APK host's redirects prevent the browser from reading the downloads directly. A worker in the browser does the rest. The Node CLI calls the same build function with files from the tracker or a local directory.

## How Discord picks a client

The base APK contains `.dex` files, which hold the bytecode Android runs. In one of them, Discord's `PhoenixLaunch` class reads a preference called `launch_client`. The relevant change, written as Java, is one argument.

```diff
- preferences.getString("launch_client", null)
+ preferences.getString("launch_client", "phoenix")
```

Android uses that second argument only when the preference is missing. A fresh install therefore tries Phoenix. If Discord has saved an explicit choice, that choice still wins. The launcher also checks whether Phoenix can run and counts unhealthy starts so it can fall back to React Native.

The patcher finds the preference read inside the method that also checks `unhealthy_phoenix_launches`. It checks the surrounding instructions and their registers before editing. Loading the string `"phoenix"` takes more bytecode space than loading `null`. A nearby `getClass()` call discards its result, so the patcher can reuse that space and keep the method the same size. Branches and exception handlers still point to the same positions. It then recalculates the DEX header's SHA-1 digest and Adler-32 checksum. If a new alpha changes the code enough that the match is missing or ambiguous, the build stops. [DEX patch](src/lib/apk/dex.ts)

## Making one installable app

An APK is a ZIP archive, but copying the files together would lose information. The base, density and language APKs each have a file called `resources.arsc`. It's Android's lookup table for resources. For example, the code can ask for a drawable by its numeric ID and Android can choose the version for the current screen density.

The patcher builds one table with the original resource IDs and the entries for each selected configuration. Each input table has its own list of strings. A string index from the language split can refer to something entirely different at the same index in the base. The merger updates those references as it builds the combined table. Two definitions for the same ID and configuration are a build error. [Resource merger](src/lib/apk/resources.ts)

The manifest tells Android which package it's installing and which components belong to it. We remove the declarations that require separate split APKs and set the application ID to the name you chose. With the default ID, the file provider's authority changes from `com.discord.file-provider` to `com.discord.phoenix.file-provider`. Android needs a distinct authority for each installed provider. The activity class is still `com.discord.nativeapp.MainActivity` because that's where its code lives. This is how the renamed app can sit alongside official Discord. [Manifest editor](src/lib/apk/manifest.ts)

## Signing and updates

The patcher writes the native libraries uncompressed and pads each one to a 16 KiB boundary so Android can map it directly from the APK. Changing the archive invalidates Discord's signature. Once the layout is final, the patcher hashes the archive contents in 1 MiB chunks and uses Web Crypto to produce an APK Signature Scheme v2 signature with an RSA key on your device. [ZIP writer](src/lib/apk/zip.ts) · [APK signer](src/lib/apk/sign.ts)

Android checks both the application ID and the signer when you install an update. Every browser gets the same signing key with the website. You can clear site data or use a different browser and still build an update. Keep that key stable across website releases. Anyone with a copy can sign an APK that Android accepts as coming from the same signer. The CLI keeps a separate key on disk and accepts `--key` if you want to choose its location. A build signed with a different key can't update the installed copy, even when the package names match. [CLI usage and key location](README.md#node-cli)
