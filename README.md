# Discord Phoenix for Android

Run `pnpm dev` to start the patcher. For production, run `pnpm build` and then `node dist/server/entry.mjs`.

The server needs Node.js 24, a JDK 17 or newer, apktool 3, zip, unzip, and Android SDK Build Tools with aapt2, zipalign and apksigner. Set `ANDROID_HOME` to the SDK or `ANDROID_BUILD_TOOLS` to a specific build-tools directory. Set `BUNDLETOOL_CLASSPATH` to Google's bundletool-all JAR. The patcher also recognizes the local Gradle installation of bundletool 1.18.3.

Each download builds one APK from the latest alpha and the selected architecture, density and language splits. The patch selects Phoenix when the launch preference is unset. Discord's existing preference and crash recovery still apply.

The server generates a dedicated signing key on first use under `$XDG_STATE_HOME/discord-phoenix/signing`, defaulting to `~/.local/state/discord-phoenix/signing`. Set `PHOENIX_SIGNING_DIR` to choose a persistent private directory. Keep the key and password together across deployments so Android accepts updates. Installing over the official Discord app requires the official signing key, so use a device without that installation for the first install.
