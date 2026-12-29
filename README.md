# Smart Masjid Management System

## Start here for Android TV

Use the [signed universal APK](dist/Smart-Masjid-TV-1.0.0.apk) for a pilot installation. The same package works for each Masjid. It includes the prayer engine, display, fonts, alert sound and mobile administration site. Standalone use requires an accurate TV clock and local storage. Hosting, registration, Python and a permanent network are optional.

1. Follow the [USB installation guide](docs/ANDROID_INSTALLATION.md). Select **Standalone setup**. Enter your coordinates and local time zone. Keep the administrator PIN private.
2. Review [the calculated timetable](docs/PRAYER_TIMINGS.md) with your local authority. Approve it after checking Azan, Iqamat and Friday settings.
3. Press OK on the display and select **Local administration** to [connect a phone](docs/LOCAL_ADMINISTRATION.md) over a trusted private network. Save a [backup](docs/BACKUP_RESTORE.md) away from the TV.
4. Check the [implementation report](DEVELOPMENT_STATUS.md), [verification results](docs/VERIFICATION.md) and [troubleshooting](docs/TROUBLESHOOTING.md) before wider use.

Developers can start with the [architecture](docs/ARCHITECTURE.md), [Windows build](android-tv/README.md), [offline frontend](offline/README.md), [storage](docs/LOCAL_STORAGE.md) and [security](docs/SECURITY.md). Keep the release signing identity private and backed up.

## Optional cloud service

The following instructions are for the separate [cloud installation](docs/CLOUD_INTEGRATION.md). The owner email prompt belongs to this service.

The managed installation serves a mobile administration PWA at `/admin/`, a paired display at `/tv/?online` and an API at `/api/`. The original local dashboard remains available by opening `index.html` or running Electron without a server setting.

## Start on Windows

Use Python 3.13, Node.js 24 with npm, and PostgreSQL 17 including its command-line tools. From this directory run

```powershell
py -3.13 scripts/dev.py
```

The launcher creates a Python environment, installs dependencies, starts a separate loopback PostgreSQL cluster on port 55432 and applies migrations. The first launch prompts for an owner email and a password of at least 12 characters. There is no default administrator password. Keep the terminal open. Ctrl+C stops the services. The private database, generated secrets and uploads persist under `.local/development/`. Keep this folder out of source control. This launcher uses ports 4173, 8000 and 8080 and leaves other PostgreSQL installations alone.

1. Sign in at [Smart Masjid](http://127.0.0.1:8080/admin/) and choose **Register Masjid**. Check the location and prayer calculation settings. Create an administrator on **People**.
2. Open **Prayer times**, generate the 2027–2036 drafts or upload a timetable, review the dates and approve the relevant range. Set local exceptions on **Iqamat rules**. Check the congregation's official timetable before connecting a public display.
3. For a local test, open [the TV](http://127.0.0.1:8080/tv/?online) in a separate browser profile. Enter its eight-digit code in **TV devices** within five minutes. Each installation needs its own profile. To connect physical TVs from other machines, use the HTTPS deployment below.
4. Choose **Live TV preview**, then upload a poster or write an announcement. Use **Display now** or **Schedule**. Check **TV devices → Controls & history** for the actual acknowledgement.

## Docker Compose

Copy `.env.example` to `.env`. Generate two independent hex values with `py -3.13 -c "import secrets; print(secrets.token_hex(48))"` twice. Set POSTGRES_PASSWORD and SECRET_KEY. Use a URL-safe database password. Set PUBLIC_URL to the exact origin without a trailing slash.

```powershell
docker compose up -d --build
docker compose exec api python -m app.bootstrap
docker compose ps
```

Open [the Compose admin site](http://localhost:8080/admin/) with the default loopback origin. For public service, terminate TLS at a trusted reverse proxy, pass HTTP and WebSocket upgrades to 127.0.0.1:8080, and set PUBLIC_URL to your HTTPS origin. Configure the trusted proxy chain so rate limits see the correct client address. The database, API and Redis ports are internal. Read [deployment and recovery](docs/OPERATIONS.md) before rollout.

## Managed Windows TV

Set the environment variable MASJID_SERVER to the HTTPS origin for the kiosk account and relaunch the application. During local testing use

```powershell
npm.cmd ci
$env:MASJID_SERVER = 'http://127.0.0.1:8080'
npm.cmd start
```

For automatic sign-in launch of a packaged installation, persist the origin in the kiosk user's environment before starting it. The optional capture command uses only that window's web contents. Browser devices do not expose screenshot controls.

## Technical guides

- [API, tests and migrations](backend/README.md)
- [Admin website and PWA](admin-web/README.md)
- [Prayer times, approvals and scheduling](docs/TIMINGS.md)
- [Device protocol and preview](shared/display-contracts/README.md)
- [Implementation plan](IMPLEMENTATION_PLAN.md) and [verification notes](docs/VERIFICATION.md)
- [Android TV application](android-tv/README.md) and [local browser interface](offline/README.md)

## Original digital prayer dashboard

A full-screen, portrait-oriented (9:16 vertical display) Digital Masjid Prayer Time Dashboard designed for Windows PC/kiosk monitors. Features real-time astronomical prayer calculations, automatic GPS/IP location detection, Open-Meteo live weather synchronization, a 5-second Arabic/English <-> Malayalam bilingual alternator, automated Adhan/Iqamah/Saf/Screensaver transitions, and an integrated admin settings drawer.

## Quick Start (Browser Preview)

You can open `index.html` directly in Chrome/Edge or serve it locally:

```powershell
node server.js
```

Press **`S`** or click the top-right **Masjid Name** (`MASJID AHLUL ISLAM`) to open the **Admin Settings Drawer** and test every state on demand in the **Demo / State Tester** tab.

## Windows Kiosk Setup (Electron)

1. Install dependencies (outside sandbox / with network access):
   ```powershell
   npm install
   ```
2. Launch in borderless full-screen portrait kiosk mode (`alwaysOnTop`, `powerSaveBlocker`, cursor auto-hide):
   ```powershell
   npm start
   ```
3. Build a Windows installer (auto-launches on Windows login):
   ```powershell
   npm run build:win
   ```

## Verify Astronomical Engine

```powershell
node tests/verify-engine.js
```
