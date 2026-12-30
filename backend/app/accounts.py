import logging
import secrets
import smtplib
import ssl
from datetime import timedelta
from email.message import EmailMessage

import jwt
from fastapi import APIRouter, BackgroundTasks, Request, Response
from sqlalchemy import delete, select

from . import schemas as s
from .models import (
    Audit,
    Command,
    Content,
    Device,
    ImportBatch,
    Login,
    Masjid,
    Pair,
    Platform,
    PrayerDay,
    Schedule,
    User,
    now,
    utc,
)
from .security import (
    DB,
    Actor,
    Manager,
    Owner,
    Site,
    allowed,
    audit,
    client_ip,
    digest,
    dummy,
    find,
    hasher,
    limit,
    require,
    revoke,
    save,
    scoped,
    settings,
    verify,
)

router = APIRouter()


def describe(user):
    return user.public("email", "tenant", "role", "active")


def issue(db, user, session, response):
    raw = secrets.token_urlsafe(48)
    session.digest = digest(raw)
    db.add(session)
    db.flush()
    response.set_cookie(
        "refresh",
        session.id + "." + raw,
        max_age=int((utc(session.expires) - now()).total_seconds()),
        httponly=True,
        secure=settings.secure,
        samesite="strict",
        path="/api/auth",
    )
    token = jwt.encode(
        dict(
            sub=user.id, sid=session.id, exp=now() + timedelta(minutes=10), aud="admin"
        ),
        settings.secret_key,
        algorithm="HS256",
    )
    db.commit()
    return {"access": token, "user": describe(user)}


@router.post("/auth/login")
def login(body: s.Credentials, db: DB, request: Request, response: Response):
    email = body.email.lower()
    limit(request, "login", 20)
    limit(request, "email", 8, email)
    user = db.scalar(select(User).where(User.email == email))
    if not verify(body.password, user.password if user else dummy) or not allowed(
        db, user
    ):
        audit(db, user or "anonymous", "login.failed", ip=client_ip(request))
        db.commit()
        require(False, 401, "Invalid email or password")
    audit(db, user, "login")
    return issue(
        db, user, Login(user_id=user.id, expires=now() + timedelta(days=14)), response
    )


@router.post("/auth/refresh")
def refresh(db: DB, request: Request, response: Response):
    sid, _, raw = request.cookies.get("refresh", "").partition(".")
    session = db.scalar(select(Login).where(Login.id == sid).with_for_update())
    require(
        session and not session.revoked and utc(session.expires) > now(),
        401,
        "Session expired",
    )
    user = db.get(User, session.user_id)
    if not secrets.compare_digest(session.digest, digest(raw)):
        session.revoked = True
        audit(db, user, "refresh.reuse")
        db.commit()
        require(False, 401, "Session revoked")
    require(allowed(db, user), 401, "Account inactive")
    return issue(db, user, session, response)


@router.post("/auth/logout")
def logout(request: Request, response: Response, db: DB, user: Actor):
    request.state.login.revoked = True
    response.delete_cookie("refresh", path="/api/auth")
    audit(db, user, "logout")
    db.commit()
    return {"ok": True}


@router.post("/auth/change")
def change(body: s.Change, db: DB, user: Actor, request: Request):
    limit(request, "password", 6, user.id)
    require(verify(body.current, user.password), 403, "Incorrect current password")
    user.password = hasher.hash(body.password)
    revoke(db, user)
    audit(db, user, "password.changed")
    db.commit()
    return {"ok": True}


def make_link(user):
    raw = secrets.token_urlsafe(48)
    user.reset_hash = digest(raw)
    user.reset_until = now() + timedelta(minutes=20)
    return settings.public_url + "/admin/#/reset/" + raw


def mail(to, link):
    msg = EmailMessage()
    msg["Subject"] = "Reset your Masjid password"
    msg["From"] = settings.smtp_from
    msg["To"] = to
    msg.set_content(
        f"Use this link within 20 minutes to choose a password. Ignore this message if you did not request it.\n{link}"
    )
    try:
        with smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=10) as smtp:
            smtp.starttls(context=ssl.create_default_context())
            if settings.smtp_user:
                smtp.login(settings.smtp_user, settings.smtp_password)
            smtp.send_message(msg)
    except (OSError, smtplib.SMTPException):
        logging.error("Password reset delivery failed")


@router.post("/auth/forgot")
def forgot(body: s.Email, db: DB, request: Request, tasks: BackgroundTasks):
    limit(request, "forgot", 5)
    user = db.scalar(select(User).where(User.email == body.email.lower()))
    if allowed(db, user) and settings.smtp_host:
        link = make_link(user)
        audit(db, user, "reset.requested")
        db.commit()
        tasks.add_task(mail, user.email, link)
    return {"ok": True}


@router.post("/auth/reset")
def reset(body: s.Reset, db: DB, request: Request):
    limit(request, "reset", 8)
    user = db.scalar(
        select(User).where(User.reset_hash == digest(body.token)).with_for_update()
    )
    require(
        allowed(db, user) and utc(user.reset_until) > now(),
        400,
        "Link expired or invalid",
    )
    user.password = hasher.hash(body.password)
    revoke(db, user)
    audit(db, user, "password.reset")
    db.commit()
    return {"ok": True}


@router.get("/platform")
def platform(db: DB, user: Owner):
    p = db.get(Platform, "global")
    devices = db.scalars(select(Device)).all()
    return {
        "name": p.name if p else "Smart Masjid",
        "pairing_enabled": p.pairing_enabled if p else True,
        "devices": [
            {
                **d.public("name", "location", "tenant", "active", "heartbeat"),
                "online": online(d),
            }
            for d in devices
        ],
        "activity": [
            a.public("tenant", "actor", "event", "detail")
            for a in db.scalars(select(Audit).order_by(Audit.created.desc()).limit(100))
        ],
    }


def online(d):
    return bool(
        d.active
        and d.digest
        and d.heartbeat
        and utc(d.heartbeat) > now() - timedelta(seconds=35)
    )


@router.put("/platform")
def platform_update(body: s.PlatformSettings, db: DB, user: Owner):
    db.merge(Platform(id="global", **body.data()))
    audit(db, user, "platform.updated")
    db.commit()
    return {"ok": True}


@router.get("/masjids")
def sites(db: DB, user: Actor):
    q = select(Masjid).order_by(Masjid.created)
    if user.tenant:
        q = q.where(Masjid.id == user.tenant)
    return [
        m.public("config", "active", "updated", "version", "plan")
        for m in db.scalars(q)
    ]


@router.post("/masjids")
def register(body: s.Config, db: DB, user: Owner):
    require(not body.logo, 422, "Upload the logo after registration")
    m = Masjid(config=body.data())
    db.add(m)
    db.flush()
    audit(db, user, "masjid.registered", m.id)
    db.commit()
    return m.public("config", "version", "active")


@router.put("/m/{mid}")
def configure(body: s.Config, db: DB, user: Manager, m: Site, version: int):
    db.refresh(m, with_for_update=True)
    require(m.version == version, 409, "Settings changed. Reload and try again.")
    if body.logo:
        logo = find(db, Content, m, body.logo)
        require(logo.kind == "logo" and logo.enabled, 422, "Select an enabled logo")
    m.config = body.data()
    return save(db, user, m, "configuration.updated")


@router.put("/m/{mid}/active")
def toggle(body: s.Active, db: DB, user: Owner, m: Site):
    m.active = body.active
    if not body.active:
        for u in db.scalars(scoped(User, m)):
            revoke(db, u)
        for d in db.scalars(scoped(Device, m)):
            d.heartbeat = None
    return save(db, user, m, "masjid.active", active=m.active)


@router.delete("/m/{mid}")
def remove_masjid(db: DB, user: Owner, m: Site):
    # Permanently delete a masjid and every row that belongs to it, in
    # foreign-key order (children before parents).
    mid = m.id
    name = m.config.get("name")
    device_ids = select(Device.id).where(Device.tenant == mid)
    user_ids = select(User.id).where(User.tenant == mid)
    db.execute(delete(Command).where(Command.tenant == mid))
    db.execute(delete(Schedule).where(Schedule.tenant == mid))
    db.execute(delete(Pair).where(Pair.device_id.in_(device_ids)))
    db.execute(delete(Content).where(Content.tenant == mid))
    db.execute(delete(Device).where(Device.tenant == mid))
    db.execute(delete(PrayerDay).where(PrayerDay.tenant == mid))
    db.execute(delete(ImportBatch).where(ImportBatch.tenant == mid))
    db.execute(delete(Login).where(Login.user_id.in_(user_ids)))
    db.execute(delete(Audit).where(Audit.tenant == mid))
    db.execute(delete(User).where(User.tenant == mid))
    db.delete(m)
    db.flush()
    # Platform-level audit (not tied to the now-deleted masjid).
    audit(db, user, "masjid.deleted", None, masjid=mid, name=name)
    db.commit()
    return {"ok": True}


@router.get("/m/{mid}/users")
def staff(db: DB, user: Manager, m: Site):
    return [describe(u) for u in db.scalars(scoped(User, m))]


@router.post("/m/{mid}/users")
def add(body: s.NewUser, db: DB, user: Manager, m: Site):
    require(body.role == "MASJID_EDITOR" or user.role == "SUPER_ADMIN")
    u = User(
        tenant=m.id,
        email=body.email.lower(),
        password=hasher.hash(body.password),
        role=body.role,
    )
    db.add(u)
    db.flush()
    audit(db, user, "staff.created", m.id, account=u.id)
    db.commit()
    return describe(u)


@router.put("/m/{mid}/users/{key}")
def staff_toggle(key: s.ID, body: s.Active, db: DB, user: Manager, m: Site):
    u = find(db, User, m, key)
    require(u.role == "MASJID_EDITOR" or user.role == "SUPER_ADMIN")
    u.active = body.active
    revoke(db, u)
    audit(db, user, "staff.active", m.id, account=key, active=u.active)
    db.commit()
    return describe(u)


@router.post("/m/{mid}/users/{key}/reset")
def staff_reset(key: s.ID, db: DB, user: Manager, m: Site):
    u = find(db, User, m, key)
    require(u.role == "MASJID_EDITOR" or user.role == "SUPER_ADMIN")
    revoke(db, u)
    link = make_link(u)
    audit(db, user, "staff.reset", m.id, account=key)
    db.commit()
    return {"link": link}


@router.post("/m/{mid}/users/{key}/password")
def staff_set_password(
    key: s.ID, body: s.SetPassword, db: DB, user: Owner, m: Site
):
    # Super-admin assigns a known password and sees it once (to hand to the
    # masjid). Passwords are never stored in readable form, so an existing one
    # can never be shown — only replaced here.
    u = find(db, User, m, key)
    pw = body.password or secrets.token_urlsafe(10)
    u.password = hasher.hash(pw)
    revoke(db, u)
    audit(db, user, "staff.password_set", m.id, account=key)
    db.commit()
    return {"password": pw}


@router.get("/platform/logins")
def logins(db: DB, user: Owner):
    out = []
    for m in db.scalars(select(Masjid).order_by(Masjid.created)):
        users = db.scalars(
            select(User).where(User.tenant == m.id).order_by(User.role, User.email)
        )
        out.append(
            {
                "id": m.id,
                "name": m.config.get("name"),
                "active": m.active,
                "users": [describe(u) for u in users],
            }
        )
    return out


@router.get("/m/{mid}/activity")
def activity(db: DB, user: Manager, m: Site, offset: int = 0):
    return [
        a.public("actor", "event", "detail")
        for a in db.scalars(
            scoped(Audit, m)
            .order_by(Audit.created.desc())
            .offset(max(0, offset))
            .limit(100)
        )
    ]
