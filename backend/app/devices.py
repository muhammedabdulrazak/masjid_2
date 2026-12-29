import asyncio
import secrets
from anyio import move_on_after
from datetime import timedelta
from typing import Annotated
from zoneinfo import ZoneInfo

from fastapi import (
    APIRouter,
    Depends,
    Request,
    Response,
    UploadFile,
    WebSocket,
    WebSocketDisconnect,
)
from sqlalchemy import delete, select, update
from starlette.concurrency import run_in_threadpool
from redis.asyncio import Redis
from redis.exceptions import RedisError

from . import schemas as s
from .accounts import online
from .media import clean, image_response
from .models import Command, Content, Device, Masjid, Pair, Platform, now, uid, utc
from .prayer import DAY, published
from .scheduling import OPEN, pending
from .security import (
    DB,
    Actor,
    Manager,
    Session,
    Site,
    audit,
    digest,
    find,
    limit,
    require,
    save,
    scoped,
    settings,
)

router = APIRouter()


def cookie(response, key, raw, seconds):
    response.set_cookie(
        key,
        raw,
        httponly=True,
        secure=settings.secure,
        samesite="strict",
        path="/api/tv",
        max_age=seconds,
    )


def pairing_allowed(db):
    platform = db.get(Platform, "global")
    require(not platform or platform.pairing_enabled, 403, "Pairing paused")


@router.post("/tv/pair")
def request_pair(request: Request, response: Response, db: DB):
    limit(request, "pair", 12)
    pairing_allowed(db)
    db.execute(delete(Pair).where(Pair.expires <= now()))
    code = f"{secrets.randbelow(100000000):08}"
    proof = secrets.token_urlsafe(48)
    db.add(
        Pair(
            code=digest(code), proof=digest(proof), expires=now() + timedelta(minutes=5)
        )
    )
    db.commit()
    cookie(response, "pair", proof, 300)
    return {"code": code, "seconds": 300}


@router.post("/m/{mid}/devices")
def assign(body: s.PairRequest, request: Request, db: DB, m: Site, user: Manager):
    limit(request, "claim", 8, user.id)
    limit(request, "claimip", 20)
    pairing_allowed(db)
    p = db.scalar(select(Pair).where(Pair.code == digest(body.code)).with_for_update())
    require(
        m.active and p and not p.device_id and utc(p.expires) > now(),
        409,
        "Invalid or expired code",
    )
    d = Device(
        tenant=m.id,
        name=body.name,
        location=body.location,
        options=body.options.model_dump(exclude_none=True),
    )
    db.add(d)
    db.flush()
    p.device_id = d.id
    save(db, user, m, "device.assigned", device=d.id)
    return {"id": d.id}


@router.post("/tv/claim")
def claim(request: Request, response: Response, db: DB):
    limit(request, "poll", 600)
    p = db.scalar(
        select(Pair)
        .where(Pair.proof == digest(request.cookies.get("pair", "")))
        .with_for_update()
    )
    require(p and utc(p.expires) > now(), 410, "Pairing expired")
    if not p.device_id:
        return {"paired": False}
    d = db.get(Device, p.device_id)
    require(d.active and db.get(Masjid, d.tenant).active)
    raw = secrets.token_urlsafe(48)
    d.digest = digest(raw)
    db.delete(p)
    audit(db, d.id, "device.paired", d.tenant)
    db.commit()
    cookie(response, "device", raw, 60 * 60 * 24 * 365)
    response.delete_cookie("pair", path="/api/tv")
    return {"paired": True}


def identify(db, raw, locked=False):
    q = select(Device).where(Device.digest == digest(raw))
    d = db.scalar(q.with_for_update() if locked else q)
    require(d, 401, "Pair this display")
    require(d.active and db.get(Masjid, d.tenant).active, 403, "Device disabled")
    return d


def machine(request: Request, db: DB):
    return identify(
        db, request.cookies.get("device", ""), request.url.path.endswith("/sync")
    )


TV = Annotated[Device, Depends(machine)]


def info(d):
    return {
        **d.public(
            "name", "location", "active", "options", "heartbeat", "report", "captured"
        ),
        "online": online(d),
        "paired": bool(d.digest),
    }


@router.get("/m/{mid}/devices")
def devices(db: DB, m: Site, user: Actor):
    return [info(d) for d in db.scalars(scoped(Device, m).order_by(Device.created))]


@router.put("/m/{mid}/devices/{key}")
def edit(key: s.ID, body: s.DeviceInfo, db: DB, m: Site, user: Manager):
    d = find(db, Device, m, key)
    d.name, d.location = body.name, body.location
    d.options = body.options.model_dump(exclude_none=True)
    return save(db, user, m, "device.updated", device=d.id)


@router.put("/m/{mid}/devices/{key}/active")
def active(key: s.ID, body: s.Active, db: DB, m: Site, user: Manager):
    d = find(db, Device, m, key)
    d.active = body.active
    d.heartbeat = None
    return save(db, user, m, "device.active", device=d.id, active=d.active)


@router.delete("/m/{mid}/devices/{key}")
def revoke(key: s.ID, db: DB, m: Site, user: Manager):
    d = find(db, Device, m, key, True)
    d.digest = d.heartbeat = d.screenshot = d.captured = None
    d.active = False
    db.execute(delete(Pair).where(Pair.device_id == d.id))
    db.execute(
        update(Command)
        .where(
            Command.tenant == m.id, Command.device_id == key, Command.status.in_(OPEN)
        )
        .values(status="expired")
    )
    return save(db, user, m, "device.revoked", device=d.id)


def snapshot(db, m, d):
    c = {**m.config, **d.options}
    for key in ("contact", "address", "district", "country", "iqamat"):
        c.pop(key, None)
    at = now()
    day = at.astimezone(ZoneInfo(c["timezone"])).date()
    return dict(
        schema_version=1,
        masjid_id=m.id,
        device_id=d.id,
        version=m.version,
        config=c,
        server=at.timestamp(),
        days=published(db, m, day - DAY, day + DAY),
    )


@router.get("/tv/sync")
def sync(db: DB, d: TV):
    m = db.get(Masjid, d.tenant)
    commands = pending(db, m, d)
    data = snapshot(db, m, d)
    db.commit()
    return {**data, "commands": commands}


@router.post("/tv/heartbeat")
def heartbeat(body: s.Report, db: DB, d: TV):
    d.report = body.data()
    d.heartbeat = now()
    db.commit()
    return {"ok": True}


@router.get("/tv/media/{key}")
def media(key: s.ID, db: DB, d: TV):
    m = db.get(Masjid, d.tenant)
    item = find(db, Content, m, key)
    require(item.enabled)
    if key != m.config.get("logo"):
        q = scoped(Command, m).where(
            Command.device_id == d.id,
            Command.action == "display",
            Command.status.in_(OPEN),
            Command.expires > now(),
        )
        require(any(c.payload["content_id"] == key for c in db.scalars(q)))
    return image_response(item)


@router.get("/m/{mid}/devices/{key}/preview")
def preview(key: s.ID, db: DB, m: Site, user: Manager):
    d = find(db, Device, m, key)
    snap = snapshot(db, m, d)
    content = None
    if d.report.get("content_id"):
        item = db.scalar(scoped(Content, m).where(Content.id == d.report["content_id"]))
        if item:
            content = item.public("title", "description", "kind", "fit")
    return {**snap, "device": info(d), "content": content}


@router.post("/m/{mid}/devices/{key}/commands")
def control(key: s.ID, body: s.Control, db: DB, m: Site, user: Manager):
    d = find(db, Device, m, key, True)
    require(d.active and d.digest, 409, "Device inactive")
    options = body.options.model_dump(exclude_unset=True)
    if body.action == "configure":
        require(options, 422, "Choose settings")
        d.options = {k: v for k, v in {**d.options, **options}.items() if v is not None}
    else:
        require(not options, 422, "Unexpected options")
    if body.action == "screenshot":
        require(d.report.get("screenshot"), 409, "Capture unavailable")
    c = Command(
        id=uid(),
        tenant=m.id,
        device_id=d.id,
        action=body.action,
        payload=options,
        due=now(),
        expires=now() + timedelta(minutes=5),
    )
    db.add(c)
    save(db, user, m, "command.sent", command=c.id, device=key, **body.data())
    return c.public("action", "status")


@router.get("/m/{mid}/commands")
def history(
    db: DB, m: Site, user: Manager, device: s.ID | None = None, offset: int = 0
):
    q = scoped(Command, m)
    if device:
        q = q.where(Command.device_id == device)
    rows = []
    for c in db.scalars(
        q.order_by(Command.created.desc()).offset(max(0, offset)).limit(100)
    ):
        data = c.public(
            "action",
            "payload",
            "device_id",
            "schedule_id",
            "status",
            "finished",
            "error",
            "due",
            "expires",
        )
        if c.status in OPEN and utc(c.expires) <= now():
            data["status"] = "expired"
        rows.append(data)
    return rows


def get_command(db, d, key):
    c = db.scalar(
        select(Command)
        .where(Command.tenant == d.tenant, Command.device_id == d.id, Command.id == key)
        .with_for_update()
    )
    require(c, 404, "Unknown command")
    return c


@router.post("/tv/commands/{key}")
def ack(key: s.ID, body: s.Ack, db: DB, d: TV):
    c = get_command(db, d, key)
    if c.status == body.status:
        return {"status": c.status}
    require(c.status in OPEN and utc(c.expires) > now(), 409, "Command closed")
    next_status = {
        "pending": "delivered",
        "delivered": "executing",
        "executing": "completed",
    }
    require(
        body.status in ("failed", next_status[c.status]),
        409,
        "Invalid status transition",
    )
    if body.status == "completed":
        require(utc(c.due) <= now(), 409, "Not due yet")
        if c.action == "screenshot":
            require(
                d.captured and utc(d.captured) >= utc(c.created), 409, "Missing capture"
            )
    c.status = body.status
    c.error = body.error
    if c.status not in OPEN:
        c.finished = now()
        audit(db, d.id, "command." + c.status, d.tenant, command=c.id, action=c.action)
    db.commit()
    return {"status": c.status}


@router.post("/tv/commands/{key}/screenshot")
def capture(key: s.ID, file: UploadFile, db: DB, d: TV):
    c = get_command(db, d, key)
    require(
        c.action == "screenshot" and c.status == "executing" and utc(c.expires) > now()
    )
    d.screenshot, _ = clean(file, True)
    d.captured = now()
    db.commit()
    return {"ok": True}


@router.get("/m/{mid}/devices/{key}/screenshot")
def screenshot(key: s.ID, db: DB, m: Site, user: Manager):
    d = find(db, Device, m, key)
    require(d.screenshot, 404, "No capture")
    return Response(d.screenshot, media_type="image/jpeg")


def connection_state(raw):
    with Session() as db:
        return db.execute(
            select(Masjid.id, Masjid.version)
            .join(Device, Device.tenant == Masjid.id)
            .where(
                Device.digest == digest(raw),
                Device.active == True,
                Masjid.active == True,
            )
        ).first()


@router.websocket("/tv/events")
async def events(ws: WebSocket):
    raw = ws.cookies.get("device", "")
    if ws.headers.get("origin") != settings.public_url or not raw:
        await ws.close(code=1008)
        return
    identity = await run_in_threadpool(connection_state, raw)
    if not identity:
        await ws.close(code=1008)
        return
    await ws.accept()
    previous = None
    redis = (
        Redis.from_url(settings.redis_url, socket_connect_timeout=2)
        if settings.redis_url
        else None
    )
    subscription = redis.pubsub() if redis else None
    reader = asyncio.create_task(ws.receive_text())
    notification = None
    try:
        if subscription:
            await subscription.subscribe("display:" + identity.id)
        while True:
            state = await run_in_threadpool(connection_state, raw)
            if not state:
                await ws.close(code=1008)
                return
            value = state.version
            if previous != value:
                await ws.send_json({"event": "configuration.updated", "version": value})
                previous = value
            if subscription and not notification:
                notification = asyncio.create_task(
                    subscription.get_message(ignore_subscribe_messages=True, timeout=20)
                )
            waiting = [reader, notification] if notification else [reader]
            done, _ = await asyncio.wait(
                waiting,
                timeout=20 if subscription else 2,
                return_when=asyncio.FIRST_COMPLETED,
            )
            if notification in done:
                notification.result()
                notification = None
            if reader in done:
                if reader.result() != "ping":
                    break
                await ws.send_json({"event": "pong"})
                reader = asyncio.create_task(ws.receive_text())
                await asyncio.sleep(0.25)
    except WebSocketDisconnect:
        pass
    except RedisError:
        await ws.close(code=1013)
    finally:
        tasks = [task for task in (reader, notification) if task]
        for task in tasks:
            task.cancel()
        # Let subscriptions finish closing even if the ASGI client disconnects.
        with move_on_after(3, shield=True):
            await asyncio.gather(*tasks, return_exceptions=True)
            if subscription:
                await subscription.aclose()
                await redis.aclose()
