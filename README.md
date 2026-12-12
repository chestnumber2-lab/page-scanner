# Page Scanner (Android)

A WebView wrapper around page-scanner.html (in app/src/main/assets).

## Build in Android Studio
1. File > Open > select this folder. Let Gradle sync.
2. Build > Build App Bundle(s) / APK(s) > Build APK(s).
3. The APK is at app/build/outputs/apk/debug/app-debug.apk.
   For the release build: run `./gradlew assembleRelease` → app/build/outputs/apk/release/app-release.apk
   (signed with the debug key, installs directly).

## Build on GitHub (no Android Studio needed)
Push this folder to a GitHub repo. The "Build APK" workflow runs automatically;
download the APK from the run's Artifacts (PageScanner-apk).

## Updating the scanner
Replace app/src/main/assets/index.html and rebuild.

Saved files go to Downloads/Page Scanner/ (Android 10+).
