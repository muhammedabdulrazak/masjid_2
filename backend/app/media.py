from functools import lru_cache
from io import BytesIO
from pathlib import Path
from typing import Literal

import boto3
from fastapi import APIRouter, File, Form, HTTPException, Response, UploadFile
from PIL import Image, ImageOps

from .config import settings
from .models import Content, Schedule, uid
from .schemas import ID, ContentInfo
from .security import DB, Actor, Site, find, require, save, scoped

router = APIRouter(prefix="/m/{mid}/content")
MAX = 10 * 1024 * 1024


@lru_cache
def s3():
    return boto3.client("s3", endpoint_url=settings.s3_endpoint or None)


def _key(item):
    return item.tenant + "/" + item.id


def put(item, data):
    """Store an item's image bytes and record where they went in item.image["store"].

    Order of preference: S3 bucket, writable local disk, then the database
    itself (item.blob) as a last resort for read-only/serverless hosts.
    """
    mime = item.image["mime"]
    if settings.s3_bucket:
        s3().put_object(
            Bucket=settings.s3_bucket, Key=_key(item), Body=data, ContentType=mime
        )
        item.image = {**item.image, "store": "s3"}
        return
    try:
        path = Path(settings.media_root) / _key(item)
        path.parent.mkdir(parents=True, exist_ok=True)
        with path.open("wb") as f:
            f.write(data)
        item.image = {**item.image, "store": "disk"}
    except OSError:
        item.blob = data
        item.image = {**item.image, "store": "db"}


def read(item):
    store = (item.image or {}).get("store")
    if store == "db":
        return item.blob
    if store == "s3" or (store is None and settings.s3_bucket):
        return s3().get_object(Bucket=settings.s3_bucket, Key=_key(item))["Body"].read()
    return (Path(settings.media_root) / _key(item)).read_bytes()


def remove(item):
    store = (item.image or {}).get("store")
    if store == "db":
        return  # the bytes live in this row and go when it is deleted
    if store == "s3" or (store is None and settings.s3_bucket):
        s3().delete_object(Bucket=settings.s3_bucket, Key=_key(item))
        return
    (Path(settings.media_root) / _key(item)).unlink(missing_ok=True)


def clean(file, screenshot=False):
    raw = file.file.read(MAX + 1)
    require(0 < len(raw) <= MAX, 413, "Image must be 1 byte to 10 MiB")
    try:
        with Image.open(BytesIO(raw), formats=["JPEG", "PNG", "WEBP"]) as im:
            if (
                im.width * im.height > 20000000
                or max(im.size) > 8192
                or getattr(im, "n_frames", 1) != 1
            ):
                raise ValueError()
            fmt = "JPEG" if screenshot else im.format
            image = ImageOps.exif_transpose(im).convert(
                "RGB" if fmt == "JPEG" else "RGBA"
            )
            image.info.clear()
            out = BytesIO()
            image.save(out, fmt, quality=92)
    except (ValueError, Image.DecompressionBombError, OSError, SyntaxError):
        raise HTTPException(
            422, "Use a still JPEG, PNG or WebP up to 20 MP and 8192 pixels per side"
        )
    data = out.getvalue()
    require(len(data) <= MAX, 413, "Encoded image too large")
    return data, dict(
        width=image.width, height=image.height, size=len(data), mime=Image.MIME[fmt]
    )


def describe(item):
    return item.public("kind", "title", "description", "fit", "enabled", "image")


def can_edit(user, kind):
    require(user.role != "MASJID_EDITOR" or kind in ("poster", "announcement"))


def image_response(item):
    require(item.image, 404, "No image")
    return Response(read(item), media_type=item.image["mime"])


@router.get("")
def library(db: DB, m: Site, user: Actor):
    return [
        describe(c)
        for c in db.scalars(scoped(Content, m).order_by(Content.created.desc()))
    ]


@router.get("/{key}/image")
def image(key: ID, db: DB, m: Site, user: Actor):
    return image_response(find(db, Content, m, key))


@router.post("")
def create(
    db: DB,
    m: Site,
    user: Actor,
    kind: Literal["poster", "announcement", "qr", "logo"] = Form(),
    title: str = Form(min_length=1, max_length=140),
    description: str = Form("", max_length=3000),
    fit: Literal["contain", "cover", "stretch", "center"] = Form("contain"),
    file: UploadFile | None = File(None),
):
    can_edit(user, kind)
    require(title.strip(), 422, "Title required")
    item = Content(
        id=uid(),
        tenant=m.id,
        kind=kind,
        title=title,
        description=description,
        fit=fit,
        enabled=True,
    )
    if kind != "announcement":
        require(file, 422, "Image required")
        data, item.image = clean(file)
        put(item, data)
    db.add(item)
    save(db, user, m, "content.created", content=item.id)
    return describe(item)


@router.put("/{key}")
def edit(key: ID, body: ContentInfo, db: DB, m: Site, user: Actor):
    item = find(db, Content, m, key)
    can_edit(user, item.kind)
    if not body.enabled and m.config["logo"] == key:
        m.config = {**m.config, "logo": None}
    for field, v in body.data().items():
        setattr(item, field, v)
    return save(db, user, m, "content.updated", content=key)


@router.post("/{key}/duplicate")
def duplicate(key: ID, db: DB, m: Site, user: Actor):
    item = find(db, Content, m, key)
    can_edit(user, item.kind)
    new = Content(
        id=uid(),
        tenant=m.id,
        kind=item.kind,
        title=item.title[:133] + " (copy)",
        description=item.description,
        fit=item.fit,
        image=dict(item.image) if item.image else None,
        enabled=item.enabled,
    )
    if item.image:
        put(new, read(item))
    db.add(new)
    return save(db, user, m, "content.duplicated", content=new.id)


@router.delete("/{key}")
def delete(key: ID, db: DB, m: Site, user: Actor):
    item = find(db, Content, m, key, True)
    can_edit(user, item.kind)
    require(
        not db.scalar(
            scoped(Schedule, m).where(
                Schedule.content_id == key, Schedule.cancelled == False
            )
        ),
        409,
        "Cancel linked schedules first",
    )
    if m.config["logo"] == key:
        m.config = {**m.config, "logo": None}
    # Cancelled rules remain in the command history through their payload.
    from sqlalchemy import update

    from .models import Command

    for rule in db.scalars(scoped(Schedule, m).where(Schedule.content_id == key)):
        db.execute(
            update(Command)
            .where(Command.tenant == m.id, Command.schedule_id == rule.id)
            .values(schedule_id=None)
        )
        db.delete(rule)
    db.flush()
    db.delete(item)
    save(db, user, m, "content.deleted", content=key)
    if item.image:
        remove(item)
    return {"ok": True}
