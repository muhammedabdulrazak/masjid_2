# Smart Masjid universal TV implementation plan

The Android implementation is now at the pilot stage. See [current results and scope](DEVELOPMENT_STATUS.md) and [the device acceptance procedure](docs/VERIFICATION.md). Next, compare the approved local timetable, run a physical TV and hotspot drill, verify USB restore to a spare device and test a staging HTTPS deployment before any cloud rollout.

## Offline-first revision, December 2026

The online phase below is historical. The new default is a single, configurable Android TV installation. Inspection found a working cloud API and an HTML display driven by js/provider.js, two existing JavaScript tests, and empty native/offline implementation directories. The desktop and cloud paths must continue working. No customer data should be bundled.

1. Use the server's prayer equations and date rules as the reference for an offline Kotlin engine. Keep the local JavaScript solar engine for desktop. Compare both with existing fixtures and check the calendar, DST, Friday and leap years.
2. Store versioned snapshots, yearly timetables, independent Iqamat rules, media and an occurrence ledger in private files. Validate data before activation, retain previous versions and separate secrets. Add setup, review and approval.
3. Feed the existing renderer through the same day/configuration and command protocol. Compute occurrences on the TV using its clock. Keep prayer precedence and persist progress and completion independently of network availability.
4. Create one Kotlin Android project with bundled assets, a TV launcher, D-pad controls, recovery, clock warnings and an on-demand local server. Share setup and administration forms between TV and handset. Bind only on an authorized private network and expire sessions.
5. Implement local uploads, schedules, preview, credentials and portable backup/restore. Keep the cloud device identity and snapshot separate from local data. Test cloud regression and reconnect behaviour.
6. Build and verify APKs, run host and browser tests, document exact results and remaining physical TV checks. A successful host build alone does not establish hotspot, reboot, audio or TV compatibility.

## Original online implementation plan

## Starting point

Inspected the complete source tree, four theme assets, Electron entry point, Node development server, package configuration and engine tests before editing. This workspace is an extracted folder without .git, so there is no working tree diff to rely on. Keep all local functionality in place. The supplied specification ends in section 17 after configuration.updated.

The kiosk has a local activation gate, six themes, rotated portrait stage, weather and location integration, local audio, a settings drawer and demos. Its solar engine uses local Date objects and an approximate polar fallback. Friday replaces Dhuhr visually but skips the normal Iqamah and Salah sequence. The existing Valiyora, Hanafi, Makkah, override and Hijri tests pass on Node 24. Python 3.13 and PostgreSQL 17 are available. Docker is absent from PATH.

## Sequence and acceptance checks

1. Add a FastAPI and SQLAlchemy service with versioned PostgreSQL migrations, typed validation, protected sessions, tenant-scoped queries, admin roles, lifecycle, audit and recovery. Test rejected cross-tenant reads and writes, revoked tokens and editor restrictions.
2. Port the existing solar equations for server generation, add IANA-zone handling, twilight rules and Iqamat exceptions. Store drafts separately from published times. Verify parity, leap dates, manual protection, atomic preview and import, and yearly export.
3. Add validated media storage, deterministic schedule evaluation, persisted device occurrences, secure pairing, acknowledgements and real-time invalidation. Check expiry, reconnection, duplication and priority.
4. Integrate an opt-in managed provider with the original TV renderer and Electron. Reuse the renderer for the preview and keep local operation, access gate, demo and styling. Add only managed overlays and responsive landscape rules.
5. Build an installable React admin site with role-specific workflows, device control and a clearly labelled synchronized preview. Type-check, build and exercise the online flow in a browser.
6. Provide Compose, Nginx, storage and environment instructions, operational checks and future Android/offline contracts. Run regression and integration tests and document what was verified locally.

Production deployment requires site-specific secrets, a trusted HTTPS endpoint, mail delivery, backup configuration and local review of prayer timings. No standalone Android app is planned in this phase.
