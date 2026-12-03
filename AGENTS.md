# Discord Phoenix Patcher

A web patcher for Discord Phoenix on desktop and Android.

## Tooling

- Always use pnpm, not npm
- Format with `pnpm fmt`, test with `pnpm test`
- After changing the patcher, verify with `pnpm patch-apk --architecture arm64_v8a --density xxhdpi --language en --package com.discord.phoenix --output phoenix.apk`
