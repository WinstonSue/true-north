# True North Mobile Companion (`apps/mobile`)

English | [中文](README.zh.md)

True North Mobile Companion is a mobile website and Tauri v2 iOS and Android companion that connects to an existing True North desktop host over HTTPS + WebSocket.

The iOS bundle and executable use the ASCII name `TrueNorth` to avoid a CoreFoundation crash during WebView startup. The Home Screen shows `知止` via `CFBundleDisplayName` in `src-tauri/Info.ios.plist`.

For a personal stable release, run `pnpm run release:dsh x.y.z` in a clean checkout. This commits the workspace version, Tauri and Cargo inputs, browser fallback, and Android build number. Check them with `node scripts/release/product-version.ts`. The Android build number reserves one extra increment for migration from the old test key. Keep the signing key and rotation lineage on the private build machine.

After the first manual installation, native apps check the [GitHub release](../desktop/README.md#updates) at startup, on foregrounding and every ten minutes in the foreground. Settings also offers a check without a connected host. On request, Android downloads the APK and verifies SHA-256, package identity, signature and version before opening the system installer. On iPhone, requesting installation saves the target version in the app container. The signing Mac reads each registered phone’s request through Xcode and installs only the matching newer version on reconnection. Phones without consent renew their existing version from the IPA archived during deployment.

On a trusted network, enable access under Settings → Remote access on the desktop and select Copy one-time link. On iPhone or Android, select Scan pairing QR code, allow camera access, point the camera at the code, verify the host address and select Pair device. For photos, center the entire code in the frame. The phone reads the center at full resolution before checking the whole photo locally. You can also copy and paste the mobile pairing code.

In Growth → Habits, choose Any days per week and set a target of 1–7 distinct days. The host counts Monday through Sunday in its calendar time zone. Check in from Habits or today’s Schedule, choose a past date to log it, or choose a recorded date to undo it. Switching an existing habit removes unfinished scheduled todos and keeps check-ins. Update the host and all clients before saving this rule.

Growth opens Todos → Schedule. Select a day before adding a todo. Switching between month and week retains that date. Tap Schedule again to return to today. Calendar dots mark only days with unfinished todos or active task spans, and the idle Focus trigger lives in the top bar while an active timer uses a compact single-row strip. Tasks are grouped by goal. The other modules support budget and account changes, reviewed statement imports, nested inventory locations, travel details, recovery hint removal, rule editing and Library folders. Save document text explicitly for offline reading. Removing a host clears its copies. Desktop capture requires an updated paired desktop. Review the article or video and choose Save or Discard. External service credentials stay on the desktop.

## Architecture invariants

- **Strict UI isolation with shared design tokens**: `apps/mobile` implements an independent iOS-first UI (5-tab bottom bar: Home, Modules, Sessions, Notifications, Settings; stack navigation; bottom sheets; safe-area tokens) and never imports PC desktop UI components or scripts (`dsh-client-web`, `dsh-client-modules`, `dsh-client-ui-*` except pure type contract `dsh-client-ui-slots` and the 5 pure CSS token sheets from `dsh-client-ui-theme/src/styles/`, `dsh-true-north-*-ui`, `@sue/board-*`, or `apps/desktop*`). Enforced statically in `tests/ui-isolation.spec.ts` and at build time by `mobileUiIsolationPlugin()` in `vite.config.ts`.
- **Shared business logic**: Reuses UI-free DSH client runtime packages (`dsh-client-connection`, `dsh-api-gateway`, `dsh-api-session-controller`, `dsh-api-workspace-controller`, `dsh-client-resources`) and `@deepseek-ai/dsh-true-north-client-core`.
- **Companion-only (`ownsHost: false`)**: Contains no Node.js runtime, SQLite database, Cordis Host, local model execution, or host administration UI.
- **Native Rust transport & TLS CA pinning (`src-tauri/`)**: Exchanges one-time pairing codes (`truenorth-pair://v1?...` or HTTPS invite links), stores device session cookies in iOS Keychain, and pins the desktop installation's Root CA SHA-256 fingerprint via `rustls` + `rustls-webpki` so 365-day leaf certificate renewal works without re-pairing.

## Commands

```sh
pnpm run dev:mobile
pnpm run build:mobile:web
pnpm run test:mobile
pnpm run test:mobile:e2e
pnpm --filter @deepseek-ai/dsh-mobile run icons:ios
pnpm --filter @deepseek-ai/dsh-mobile run tauri:ios:init
pnpm run build:mobile:ios:unsigned
pnpm run build:mobile:ios
```

## Mobile web and personal iOS renewal

Run `pnpm run build:desktop-renderer` to include the mobile site. In Settings → Remote access, open a new mobile web link in a browser that trusts the host HTTPS certificate. The desktop, mobile web and iOS pairing options share one use. Add `/m/` to the home screen after signing in. It shares the browser grant with `/` and caches only public assets and an offline retry page.

On the signing Mac, install full Xcode with iOS support, sign in to the release team, enable Developer Mode and pair each iPhone. Allow development signing in the login keychain. From the development checkout, run `sh apps/mobile/scripts/ios-refresh/deploy.sh user@mac` with a signed TrueNorth.ipa in the Tauri arm64 build directory. Append `--build` to rebuild before transfer. No signing keys are copied.

The per-user LaunchAgent checks every five minutes while logged in. It uses the IPA expiry until a verified installation supplies a per-device expiry. With under 48 hours left it requests an extended profile for each reachable registered iPhone, signs a temporary copy and verifies installation. Xcode may reuse a profile or require interaction. Check `~/.true-north/ios-refresh/refresh.log` and run `python3 ~/.true-north/ios-refresh/refresh.py --check` on the signing Mac. To disable, run `launchctl bootout gui/$(id -u)/ai.truenorth.mobile.refresh` and move its plist out of `~/Library/LaunchAgents`.

## Android APK

Android 10 (API 29) and later use the same desktop pairing flow. Allow camera access to scan, or paste the pairing code. At 540 CSS pixels, the Android app moves all five tabs to the left. At 840 CSS pixels, Modules and Sessions also show the list and detail side by side. Resizing keeps the current detail open. Android Keystore protects the local encryption key for device cookies. Removing the host clears its credential.

Use JDK 21, Tauri CLI 2.13.1, Android SDK 36, Build Tools 36 and NDK 27.2.12479018. Set `JAVA_HOME`, `ANDROID_HOME` and `NDK_HOME`. Install the Rust targets for arm64, armv7, x86 and x86_64. Run `pnpm run build:mobile:android` at the repository root. The script initializes the ignored Android project and copies native sources from `apps/mobile/android`. Edit those sources directly. For a debug build use `pnpm run build:mobile:android --debug -t aarch64`.

Find the APK under `apps/mobile/src-tauri/gen/android/app/build/outputs/apk/`. Sign the release APK with `apksigner sign --ks /path/to/release.jks --out TrueNorth.apk /path/to/unsigned.apk`, then run `apksigner verify --verbose TrueNorth.apk`. Keep the signing key outside the checkout. For updates, use the same key and a higher version code. A debug signature cannot update a production installation.
