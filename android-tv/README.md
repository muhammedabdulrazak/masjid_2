# Smart Masjid TV for Windows developers

For an existing APK, follow [installation](../docs/ANDROID_INSTALLATION.md). Build from the repository root in PowerShell. The app is Kotlin with a bundled WebView and has no dependency on Android Studio, Electron or Capacitor at runtime.

## Toolchain

This workstation has JDK 17, the SDK and build tools under `%LOCALAPPDATA%\SmartMasjidBuild`. The wrapper selects Gradle 8.11.1. The build uses Android Gradle plugin 8.9.2, Kotlin 2.1.21, compile and target 35, min 26. See [Android tool compatibility](https://developer.android.com/build/releases/past-releases/agp-8-9-0-release-notes) and [SDK Manager](https://developer.android.com/tools/sdkmanager).

```powershell
Set-ExecutionPolicy -Scope Process Bypass
. .\android-tv\environment.ps1
java -version
adb version
node -v
npm.cmd ci --prefix offline
npm.cmd --prefix offline run build
.\android-tv\gradlew.bat -p android-tv :app:bundleFrontend :app:assembleDebug
```

On a new Windows computer install only the missing tools. Android Studio is an optional convenient way to obtain the SDK and command line tools. In its SDK Manager install Android SDK Command-line Tools (latest), then run the following SDK command and review the license prompts. Use the actual SDK path if you chose a custom one.

```powershell
winget install --id EclipseAdoptium.Temurin.17.JDK -e
winget install --id OpenJS.NodeJS.LTS -e
winget install --id Google.AndroidStudio -e
winget install --id Python.Python.3.13 -e
winget install --id Google.Chrome -e
# Reopen PowerShell after installing and initializing the SDK.
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
$env:JAVA_HOME = (Get-ChildItem 'C:\Program Files\Eclipse Adoptium' -Directory -Filter 'jdk-17*' | Select-Object -First 1).FullName
& "$env:ANDROID_HOME\cmdline-tools\latest\bin\sdkmanager.bat" 'platform-tools' 'platforms;android-35' 'build-tools;35.0.0'
```

## Checks

Chrome and Python are needed for integration tests. The first build downloads dependencies. Once provisioned, the APK works independently of this laptop.

```powershell
py -3.13 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r backend\requirements-dev.txt
node tests\verify-engine.js
node tests\verify-display.js
.\android-tv\gradlew.bat -p android-tv :core:test :core:reference :core:browserCheck :core:cloudCheck :app:lintDebug
.\.venv\Scripts\python.exe offline\parity.py
npm.cmd ci --prefix admin-web
npm.cmd --prefix admin-web run build
Push-Location backend
Remove-Item -LiteralPath Env:TEST_DATABASE_URL -ErrorAction SilentlyContinue
..\.venv\Scripts\python.exe -m pytest -q
Pop-Location
```

## Release and device installation

The signing folder `%USERPROFILE%\.smartmasjid-tv` already exists on this workstation. Back up **both** files to protected encrypted storage. Never share that directory with installers or include it in Git. `release.properties` contains the store password. Restore the same folder on a replacement workstation. The environment variable `MASJID_SIGNING` can point to a private properties file beside its keystore. Only for a completely new signing identity before any distribution, run `.\android-tv\new-release-key.ps1` once. Without these files the release build is unsigned.

```powershell
. .\android-tv\environment.ps1
.\android-tv\gradlew.bat -p android-tv :app:assembleDebug :app:assembleRelease
$release = 'android-tv\app\build\outputs\apk\release\app-release.apk'
& "$env:ANDROID_HOME\build-tools\35.0.0\apksigner.bat" verify --verbose --print-certs $release
if ($LASTEXITCODE -ne 0) { throw 'Release verification failed' }
Get-FileHash $release -Algorithm SHA256
adb devices
# Select one authorized device. Choose only one install command for that device.
$serial = Read-Host 'Device serial from adb devices'
adb -s $serial install -r $release
adb -s $serial shell am start -n org.masjid.tv/.MainActivity
# For a separate test device only
$test = Read-Host 'Debug test device serial'
adb -s $test install -r android-tv\app\build\outputs\apk\debug\app-debug.apk
```

Use USB debugging only on trusted equipment, approve the laptop on the device and disable debugging after testing. Both variants use `org.masjid.tv` with different signatures. Only the debug variant enables WebView inspection. For updates keep this ID, preserve the [signing key](https://developer.android.com/studio/publish/app-signing), increment versionCode and update versionName in app/build.gradle. Synchronize the version labels in the frontend. Verify upgrades and backups on a spare TV first.
