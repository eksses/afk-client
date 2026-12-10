# Mobile shells (Capacitor)

The same React app in `/client` becomes an Android and iOS app here. Nothing is
duplicated: the build output is copied in by `npx cap sync`.

## Android

```bash
# 1. Build the web app
npm run build --workspace client

# 2. Create the native project once
cd mobile
npm install
npx cap add android

# 3. Copy the fresh build in and open Android Studio
npx cap sync android
npx cap open android
```

For a release `.apk` / `.aab` without opening the IDE:

```bash
cd mobile/android
./gradlew assembleRelease   # APK for sideloading
./gradlew bundleRelease     # AAB for the Play Store
```

The APK lands in `mobile/android/app/build/outputs/apk/release/`. Sign it with
your keystore before publishing:

```bash
keytool -genkey -v -keystore afkstudio.keystore -alias afkstudio \
  -keyalg RSA -keysize 2048 -validity 10000
```

## iOS

```bash
cd mobile
npx cap add ios
npx cap sync ios
npx cap open ios        # Xcode needs macOS and a signing team
```

## Pointing at your own server

By default the app talks to whatever origin it is served from. For a phone
build that talks to the official cloud API, set the base URL at build time:

```bash
VITE_API_URL=https://api.yourdomain.com npm run build --workspace client
cd mobile && npx cap sync
```

To test against a dev machine on the same Wi-Fi, set `server.url` in
`capacitor.config.ts` to `http://<your-lan-ip>:5173` and enable `cleartext`.

## Push notifications

`@capacitor/push-notifications` is installed. Register a device token after
login and post it to your API to receive a notification when a bot is kicked.
The UI already shows the same alerts as toasts, so push is optional at MVP.
