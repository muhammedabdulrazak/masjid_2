from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError

from . import accounts, devices, media, scheduling, timetables
from .config import settings
from .database import engine
from .security import DB, cache

app = FastAPI(title="Smart Masjid", version="1.0.0")
for group in (accounts, timetables, devices, media, scheduling):
    app.include_router(group.router, prefix="/api")


def ensure_schema():
    """Make sure columns added after the initial migration exist, so the app
    works on hosts where migrations are not run separately (e.g. serverless).
    Idempotent and safe: ``ADD COLUMN IF NOT EXISTS`` is a no-op once present.
    """
    statements = [
        "ALTER TABLE content ADD COLUMN IF NOT EXISTS blob BYTEA",
    ]
    try:
        with engine.begin() as conn:
            for sql in statements:
                conn.execute(text(sql))
    except Exception:
        # Non-Postgres (e.g. test SQLite) or insufficient privileges: the
        # schema is then expected to be created by metadata/migrations instead.
        pass


ensure_schema()


@app.middleware("http")
async def protect(request: Request, call_next):
    if request.method not in ("GET", "HEAD", "OPTIONS"):
        if (
            request.headers.get("x-masjid") != "1"
            or request.headers.get("origin", settings.public_url) != settings.public_url
        ):
            return JSONResponse(
                {"detail": "Invalid request origin or CSRF header"}, 403
            )
        length = request.headers.get("content-length", "0")
        if not length.isdecimal() or len(length) > 12 or int(length) > 11500000:
            return JSONResponse({"detail": "Request too large"}, 413)
    response = await call_next(request)
    response.headers["Cache-Control"] = "private, no-store"
    response.headers["X-Content-Type-Options"] = "nosniff"
    return response


@app.exception_handler(RequestValidationError)
async def validation(request, error):
    return JSONResponse(
        {
            "detail": " · ".join(
                ".".join(map(str, e["loc"][1:])) + " " + e["msg"]
                for e in error.errors()[:5]
            )
        },
        422,
    )


@app.exception_handler(IntegrityError)
async def conflict(request, error):
    return JSONResponse({"detail": "Duplicate or conflicting record"}, 409)


@app.get("/api/health")
def health(db: DB):
    db.execute(text("SELECT 1"))
    if cache:
        cache.ping()
    return {"ok": True}
