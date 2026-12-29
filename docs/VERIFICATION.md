# Verification

## Repeatable checks

From the project root on Windows with Python 3.13, Node 24, PostgreSQL 17 and Chrome installed, run

```powershell
py -3.13 scripts/dev.py --check
py -3.13 scripts/dev.py --browser-test
npm.cmd ci
npm.cmd test
npm.cmd --prefix admin-web run build
```

The browser check starts a disposable PostgreSQL cluster and two independent Chrome contexts. It creates a temporary owner and Masjid, uses artificial times outside the current prayer phase, pairs the TV, sends a notice, verifies the iframe and reloads the TV during playback. It checks one completed command and mobile widths. No live account is needed.

For the Windows capture test, run `node server.js` in another terminal, then `npm.cmd run test:electron`. The test opens a hidden sandboxed Electron window, checks JPEG bytes and verifies that capture fails after navigation. A logged “Capture denied” is expected in the negative test. Run `npm.cmd run build:win` to create the NSIS installer. No installation is performed.

Run the backend suite from backend with the development environment activated and requirements-dev.txt installed. `python -m pytest -q` uses SQLite unless TEST_DATABASE_URL points to a fresh, disposable database. PostgreSQL migration verification includes upgrade, schema comparison, downgrade and re-upgrade on the disposable instance only.

## Observed in the development workspace

- The original engine and new display priority tests passed. The server produced the same six Valiyora times for the existing 11 December 2026 fixture. The test decade contained all 3,653 days.
- Eleven backend tests passed on PostgreSQL 17 and SQLite. They cover role and tenant boundaries, refresh replay, revocation, reset reuse, throttling, CSRF checks, generation and preservation, spreadsheet round trips, pairing, TV-scoped media, command transitions, recurrence, daylight saving changes and screenshot authorization. The Redis wake-up test uses fakeredis.
- Chrome exercised phone-width navigation, display pairing, the synchronized iframe and a timed announcement. A separate landscape check exercised theme change, poster delivery and playback recovery. The TypeScript check and production Vite build passed.
- The Electron capture test passed and the x64 installer was built without a signing certificate. No existing Windows installation was changed.

Docker and WSL were unavailable on this host. The Compose stack and Nginx were not run here. A real Redis deployment, S3-compatible bucket, SMTP delivery, TLS termination, physical TV, native iPhone and Android installation, production load and backup restoration still require deployment testing.
