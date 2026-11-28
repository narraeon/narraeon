# Narraeon Android

The Android app embeds the Narraeon backend in its own process. A foreground service starts
the Node runtime (digidem/nodejs-mobile `libnode.so`, Node 24.20.0). Android asks the
OS for an available loopback port and opens the WebView there after verifying a fresh
proof from that Node instance. Only `arm64-v8a` is supported. See
[ADR-0047](../docs/adr/0047-android-embeds-backend-in-app-process.md).

## Prerequisites

- JDK 17
- Android SDK with platform 35 and build-tools 34
- NDK 26.3.11579264 with CMake 3.22.1 (install through the SDK manager)
- Node.js 24.12 or later, for the bundle build
- The APK targets API 34. Compiling with API 35 lets the service implement Android 15's
  `dataSync` timeout callback. Targeting API 35 enables the system's six-hour background
  budget per 24 hours.

## Build

Run these from the repository root.

```bash
npm ci
npm run build:android
./android/scripts/fetch-libnode.sh
cd android
./gradlew assembleDebug
```

1. `npm run build:android` builds the backend and web app, then stages them into
   `android/app/src/main/assets/narraeon/` (`node/`, `web/`, `node_modules/`,
   `package.json`, `bundle-version.txt`). The folder is generated and is not committed.
2. `fetch-libnode.sh` downloads the pinned nodejs-mobile release zip, checks its sha256,
   and extracts `libnode/bin/arm64-v8a/libnode.so` and `libnode/include/node/` into
   `android/app/libnode/`. The folder is generated and is not committed.
3. `./gradlew assembleDebug` builds the APK at `app/build/outputs/apk/debug/`.

The Gradle wrapper (8.9) is checked in, so no separate Gradle install is needed. Open
`android/` in Android Studio, or use `./gradlew` as shown above.

## Runtime layout

On first launch, and whenever `bundle-version.txt` changes, `NodeService` copies
`assets/narraeon/` into `filesDir/narraeon/`. User data stays in `filesDir/data`,
`filesDir/config` and `filesDir/log`, which upgrades do not touch. The marker reads
`<version>+<commit>.<content hash>`, so a rebuild with uncommitted changes is also
recopied.

## ChatGPT sign-in

The verified main WebView asks the Android shell to open a one-time loopback URL in the system browser. The embedded Runtime redirects the browser to OpenAI and receives the OAuth callback on that same `127.0.0.1` listener. After consent, return to model settings to select the account’s model. ChatGPT credentials stay in the app’s private files and are excluded from system backups and device transfers.

## Background running

The foreground service keeps the process alive when the app leaves the screen. When the
Runtime starts play, setting improvement, or world revision generation, it requests a
partial wake lock so generation can continue with the screen off. Overlapping runs share
one lock until the last run settles, including cancellation and failure. Android releases
the lock after at most 15 minutes of continuous generation. Once the Runtime becomes idle,
the next generation gets a fresh 15-minute window.

When Android reports a `dataSync` timeout, the service releases the lock and stops.
The app process then ends. Opening the app starts Node in a fresh process and opens the
same data directory, where the Runtime recovers saved worlds and interrupted generation.
The service notification opens the app when tapped, and its **Exit** action releases the
wake lock and ends the process. On Android 13 and later the app asks for the notification
permission at launch; if it is denied, the service still runs but the notification and its
Exit action stay hidden. Vendor ROMs that kill background apps despite a foreground
service are not handled.

On a dedicated Android 15 test emulator, enable the compatibility change and shorten the
system budget. Open the app, send a generation, then leave the app in the background.
Inspect the active wake locks with `adb shell dumpsys power` and the timeout with
`adb logcat -s ActivityManager AndroidRuntime NARRAEON-SERVICE`. Check that the service
logs the timeout and the lock is released. Reopen the app and check a saved world.

```bash
adb shell am compat enable FGS_INTRODUCE_TIME_LIMITS app.narraeon.android
adb shell device_config put activity_manager data_sync_fgs_timeout_duration 12000
```

Restore the emulator settings afterward.

```bash
adb shell device_config delete activity_manager data_sync_fgs_timeout_duration
adb shell am compat reset FGS_INTRODUCE_TIME_LIMITS app.narraeon.android
```

## Back key

Back first calls `window.narraeonAndroidBack()` in the page. Overlays that are open
(dialogs, menus, side rails) register with `useAndroidBack` in `src/web/androidBridge.ts`,
and the most recently opened one closes. When none is open, Back walks the page history,
and at the first screen it moves the app to the background without ending the process.

## Logs

```bash
adb logcat -s NARRAEON-NODE NARRAEON-SERVICE
```

Node stdout and stderr appear under `NARRAEON-NODE`. The mobile entry prints
`NARRAEON_READY <port>` once the server is listening.

With the SDK and libnode set up, run `./android/scripts/test-native-startup.sh <adb-serial>`
from the repository root to check JNI arguments, log forwarding and cleanup after
injected `pipe2`, `dup2` and `pthread_create` failures on an arm64 device or emulator.

## File inputs

`<input type="file">` opens the system document picker (`ACTION_OPEN_DOCUMENT`). The
picker shows all file types, because the pages' `accept` lists mix extensions and MIME
types and file managers often label a `.zip` as `application/octet-stream`. The backend
validates whatever is chosen.

## File exports

The WebView ignores `<a download>`. Inside the app, `saveFile` in
`src/web/androidBridge.ts` sends a `save-file` message to `WebFileSaver` instead: small
files go as base64, and world backups go as a same-origin path that the native side
streams directly from the verified backend, bypassing the system HTTP proxy. Archive
downloads allow 10 seconds to connect and 30 seconds between reads. `WebFileSaver`
opens the system save dialog and stages the download in the app cache before writing
to the chosen document. It cleans up incomplete documents on failure and replies
`saved`, `cancelled` or `failed` to the page. Browsers keep the normal download.

Handled narrative checkpoint choices are saved in Android app settings so the
next launch can restore them on its new port. On upgrade the app copies those
choices from the previous WebView origin on port 4317.

## Crash handling and diagnostic export

The app keeps its own crash records in `filesDir/log/crash/`, so users can send logs
without adb:

- `node-errors.log`: uncaught exceptions and unhandled rejections in Node. The mobile
  entry records them and keeps serving, because Node calling `exit()` would close the
  whole app.
- `node-stderr.log`: a copy of Node stderr written by the native layer (1 MB, then
  rotated to `.1`). It keeps fatal V8 errors that end the process.
- `java-crash.log`, `webview.log`, `webview-console.log`, `node-service.log`: JVM
  crashes, WebView renderer deaths, page console errors, and Node start/exit.
- `exit-reasons.log` (Android 11+): why earlier app processes ended, with ANR traces and
  native tombstones when Android keeps them.

If the WebView renderer dies, the app rebuilds the WebView and reloads it instead of
being killed. After three renderer deaths within a minute, or when Node stops, the app
shows a native screen with **Export diagnostic logs** and **Close app**. After an
abnormal exit (crash, native crash, ANR, Node exit, fatal signal, or a low-memory kill
while on screen) the next launch offers an export.

**Export diagnostic logs** is also in the ☰ menu. It zips a device report, this app's
logcat, `log/crash/`, and the last 7 days of `log/runtime-errors/`, then opens the share
sheet. `log/ai-failures/` is left out because it can hold world text sent to the model.

## Release APK in CI

Published GitHub Releases build and attach the arm64 release APK automatically.
Version, signing, and the attachment name are described in
[RELEASING.md](../RELEASING.md#android-apk).
