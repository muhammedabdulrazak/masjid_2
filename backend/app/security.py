import hashlib
import hmac
import logging
import secrets
import threading
import time
from typing import Annotated

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import VerificationError
from fastapi import Depends, HTTPException, Request
from redis import Redis, RedisError
from sqlalchemy import select, update

from .config import settings
from .database import Session, database
from .models import Audit, Login, Masjid, User, now, utc
from .schemas import ID

DB = Annotated[Session, Depends(database)]
hasher = PasswordHasher()
dummy = hasher.hash(secrets.token_hex())
cache = (
    Redis.from_url(settings.redis_url, socket_timeout=3) if settings.redis_url else None
)
buckets = {}
lock = threading.Lock()


def require(condition, code=403, message="Forbidden"):
    if not condition:
        raise HTTPException(code, message)


def digest(raw):
    return hmac.new(
        settings.secret_key.encode(), raw.encode(), hashlib.sha256
    ).hexdigest()


def verify(password, encoded):
    try:
        return hasher.verify(encoded, password)
    except VerificationError:
        return False


def client_ip(request: Request):
    # Behind a proxy/serverless platform (e.g. Vercel) request.client may be
    # None and the real caller is in X-Forwarded-For. Fall back safely so a
    # missing peer never turns into a 500 on login or rate-limiting.
    forwarded = request.headers.get("x-forwarded-for", "")
    if forwarded:
        return forwarded.split(",")[0].strip()
    return request.client.host if request.client else "unknown"


def limit(request: Request, action, maximum, subject=None):
    minute = int(time.time() // 60)
    key = f"limit:{action}:{minute}:{digest(subject or client_ip(request))}"
    if cache:
        n = cache.pipeline().incr(key).expire(key, 120).execute()[0]
    else:
        with lock:
            if len(buckets) > 4096:
                for k in list(buckets):
                    if int(k.split(":")[2]) < minute:
                        del buckets[k]
            n = buckets[key] = buckets.get(key, 0) + 1
    require(n <= maximum, 429, "Too many attempts. Try again shortly.")


def audit(db, actor, event, tenant=None, **detail):
    db.add(
        Audit(
            tenant=tenant or getattr(actor, "tenant", None),
            actor=getattr(actor, "email", str(actor)),
            event=event,
            detail=detail,
        )
    )


def bump(db, m):
    db.execute(
        update(Masjid)
        .where(Masjid.id == m.id)
        .values(version=Masjid.version + 1, updated=now())
    )


def save(db, user, m, event, **detail):
    audit(db, user, event, m.id, **detail)
    bump(db, m)
    db.commit()
    if cache:
        try:
            cache.publish("display:" + m.id, event)
        except RedisError:
            # A missed wake-up is reconciled from PostgreSQL by the next sync.
            logging.getLogger(__name__).warning(
                "Redis display notification unavailable"
            )
    return {"ok": True}


def scoped(model, m):
    return select(model).where(model.tenant == m.id)


def find(db, model, m, key, locked=False):
    q = scoped(model, m).where(model.id == key)
    obj = db.scalar(q.with_for_update() if locked else q)
    require(obj, 404, "Resource not found")
    return obj


def revoke(db, user):
    user.reset_hash = user.reset_until = None
    db.execute(update(Login).where(Login.user_id == user.id).values(revoked=True))


def allowed(db, user):
    return (
        user and user.active and (not user.tenant or db.get(Masjid, user.tenant).active)
    )


def current(db: DB, request: Request):
    try:
        token = request.headers.get("authorization", "").removeprefix("Bearer ")
        data = jwt.decode(
            token,
            settings.secret_key,
            algorithms=["HS256"],
            audience="admin",
            options={"require": ["exp", "sid", "sub"]},
        )
    except jwt.InvalidTokenError:
        raise HTTPException(401, "Sign in again")
    session = db.get(Login, data["sid"])
    require(
        session
        and not session.revoked
        and session.user_id == data["sub"]
        and utc(session.expires) > now(),
        401,
        "Session expired",
    )
    user = db.get(User, session.user_id)
    require(allowed(db, user), 401, "Account inactive")
    request.state.login = session
    return user


Actor = Annotated[User, Depends(current)]


def owner(user: Actor):
    require(user.role == "SUPER_ADMIN")
    return user


Owner = Annotated[User, Depends(owner)]


def manager(user: Actor):
    require(user.role != "MASJID_EDITOR")
    return user


Manager = Annotated[User, Depends(manager)]


def tenant(mid: ID, user: Actor, db: DB):
    require(user.role == "SUPER_ADMIN" or user.tenant == mid)
    m = db.get(Masjid, mid)
    require(m, 404, "Masjid not found")
    return m


Site = Annotated[Masjid, Depends(tenant)]
