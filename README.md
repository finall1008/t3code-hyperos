# T3 Code for Android, HyperOS edition

An Android-only fork of [T3 Code](https://github.com/pingdotgg/t3code)'s mobile app, restyled with
the HyperOS interface from [bdFun](https://github.com/QxTeak/bdFun) (TeakUI on Miuix).

The app is a remote control: it connects to a T3 Code server you run elsewhere (T3 Code's desktop
app or its `t3` CLI, from the upstream project) over your local network, a tailnet, or T3 Connect.
This repository contains only the Android app and the packages it builds from; the server, desktop,
web and iOS apps were removed.

## Privacy

This fork sends no telemetry. Crash reporting, connection traces, analytics device and account
hashes, and source map uploads were removed. The app talks only to the servers you connect it to,
and to T3 Connect if you sign in to it. Over-the-air updates are off, so the app never checks
upstream's update service.

## Building

Requirements: Node.js 26, pnpm (through Vite+), JDK 21 and the Android SDK with platform 37.2.

```sh
vp install
cd apps/mobile
APP_VARIANT=preview npx expo prebuild --platform android
cd android && ./gradlew :app:assembleRelease -PreactNativeArchitectures=arm64-v8a
```

For development, build `:app:assembleDebug`, install it, and start Metro with
`APP_VARIANT=preview npx expo start`.

## License

GPL-3.0 for the fork as a whole; see [NOTICE.md](./NOTICE.md) for what remains under T3 Code's MIT
license and for TeakUI's provenance.
