# Phoenix Android Patcher

A web patcher for Discord's Android APK, enabling Phoenix

## Tooling

- Always use pnpm, not npm
- Format with `pnpm fmt`, test with `pnpm test`
- After changing the patcher, verify with `pnpm patch-apk --architecture arm64_v8a --density xxhdpi --language en --package com.discord.phoenix --output phoenix.apk`
