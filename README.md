# Phoenix Android Patcher

Build a single signed Discord alpha APK with Phoenix enabled. The default application ID is `com.discord.phoenix`, so it can be installed alongside Discord. Choose a different package name in the form or with the CLI.

The native Phoenix host must retain named ELF sections so the patcher can locate the experiment evaluator. On ARM32, the patcher follows Thumb instructions from an unwind entry to a literal load and checks that its register still holds the experiment displacement at the PC-relative add. The build stops if it cannot verify a unique entry.

## Website

Run `pnpm dev`. Run `pnpm build` and `pnpm preview` to try the production build locally, or `pnpm deploy` to build and deploy to Cloudflare Workers. The build generates Worker types from `wrangler.jsonc`. Run `pnpm generate-types` to refresh them separately. Serve the site over HTTPS or localhost so the browser can use Web Crypto.

Cloudflare serves the prerendered page and its static assets. The download Worker streams APK splits from the Vendetta tracker and caches successful downloads by version and split for up to one year. A web worker on the user's device patches the launch preference, merges the selected splits, rewrites the application ID and provider authorities, aligns the native libraries and signs the APK. The browser keeps its signing key in this site's local storage. Keep that storage and reuse the same package name to install future builds as updates.

## Node CLI

Use Node.js 24 or newer. This builds from the latest alpha using the same TypeScript implementation as the browser.

```sh
node scripts/patch.ts --architecture arm64_v8a --density xxhdpi --language en \
    --package com.example.phoenix --output phoenix.apk
```

To use APKs already on disk, add `--input DIRECTORY`. The directory must contain `base.apk` and the three selected `config.*.apk` files. Run `pnpm patch-apk --help` for all options.

The CLI generates a private signing key at `$XDG_STATE_HOME/phoenix-android-patcher/cli-signing-key.json`, defaulting to `~/.local/state/phoenix-android-patcher/cli-signing-key.json`. Existing installations continue using their key in the old `discord-phoenix` directory. Use `--key FILE` to choose another location. Keep this file for updates. Browser profiles and the CLI generate independent keys.
