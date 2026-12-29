# Local administration and bundling

Run `npm.cmd ci --prefix offline` and `npm.cmd --prefix offline run build` from the root. Gradle also runs the build when its inputs change. `dist/` inside this directory is generated. The Android project packages it as assets.

- `src/main.tsx` handles login, dashboard, onboarding, administration and cloud consent. `src/forms.tsx` owns settings, Iqamat, Dhikr, yearly generation and approval. `src/media.tsx` handles the library, schedules and preview.
- `src/data.ts` routes TV calls to the native bridge and phone calls to the same-origin local API. It parses spreadsheet, CSV and yearly JSON imports. The React site shares the existing admin styling. Its local login and forms are separate from cloud account management.
- `public/bridge.js` handles native replies and alert playback. `bundle.mjs` packages the original renderer, removes example installation defaults and external weather and font dependencies, and supplies bundled fonts, schemas, a generated beep and shared theme assets.
- `browser_test.py` uses real Chrome on a disposable Kotlin server with a simulated device bridge. `parity.py` compares the Kotlin output to the existing Python engine. `cloud_test.py` provides a temporary local HTTPS backend for the JVM integration test. Test fixtures are excluded from the APK.

Opening the output directly from disk lacks the native bridge and authenticated server. Use [the Android build](../android-tv/README.md) or the browser harness. See [phone instructions](../docs/LOCAL_ADMINISTRATION.md).
