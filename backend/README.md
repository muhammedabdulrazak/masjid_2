# API service

Python 3.13 is the tested runtime. For the combined native Windows launcher see the [root guide](../README.md). For a separate installation, work in this directory. Use a new PostgreSQL database, an isolated Python environment and a private copy of .env.example called .env. Set DATABASE_URL, a random SECRET_KEY and the exact PUBLIC_URL used by browsers.

```powershell
python -m pip install -r requirements.txt
python -m alembic upgrade head
python -m app.bootstrap
python -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

Interactive API schema is available on the internal service at [Swagger UI](http://127.0.0.1:8000/docs). Public traffic goes through the same-origin web service. Send `X-Masjid: 1` with every write and the admin bearer token for authenticated operations. Browsers send cookies automatically. The API returns a generic sign-in failure and never includes invalid password values in validation responses.

## Roles

| Identity | Capabilities |
| --- | --- |
| SUPER_ADMIN | Platform, Masjid lifecycle, admin accounts, audit and tenant functions |
| MASJID_ADMIN | Their Masjid, editor accounts, configuration, timings, content, TV controls, history and preview |
| MASJID_EDITOR | View TV status and timings, maintain announcements and posters, schedule ordinary content and manage their own schedules |
| TV_DEVICE | Dedicated cookie and restricted routes under /api/tv |

All tenant URLs start with /api/m/{mid}. The request dependency checks the authenticated user's database assignment, activity and session. Resource queries constrain the tenant and the resource identifier. The platform owner can select any tenant. Staff emails are globally unique. The Masjid plan column is reserved for future subscription work.

## Maintenance

- Auth access tokens last ten minutes. Rotating refresh sessions have a fourteen-day absolute lifetime. Reset links expire after twenty minutes. Reuse of a previous refresh value revokes the session. Login throttles use Redis or process memory in single-worker development.
- Run `python -m alembic revision --autogenerate -m description` after model changes. Inspect the revision, test on a staging database and run `python -m alembic check`. Revision downgrade removes the initial tables. Never test that on a live database.
- Regenerate the portable JSON schemas with `python -m app.contracts`. Cross-field, calendar and ownership validation still runs in Python.
- Install requirements-dev.txt for tests. Run `python -m pytest -q` here. Default tests use a temporary SQLite file. Set TEST_DATABASE_URL only to a fresh, disposable PostgreSQL database for integration testing. Test records remain in a supplied database.
- PostgreSQL holds sessions, occurrences and reports. Redis publishes post-commit notifications and shares rate limits. Reading a device snapshot materializes its upcoming schedule commands. No scheduler daemon is needed.
