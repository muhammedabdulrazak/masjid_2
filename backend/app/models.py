from datetime import UTC, datetime
from uuid import uuid4

from sqlalchemy import (
    JSON,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Index,
    LargeBinary,
    String,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped
from sqlalchemy.orm import mapped_column as col

from .database import Base


def uid():
    return str(uuid4())


def now():
    return datetime.now(UTC)


def utc(d):
    return d.replace(tzinfo=UTC) if d.tzinfo is None else d.astimezone(UTC)


class Record(Base):
    __abstract__ = True
    id: Mapped[str] = col(String(36), primary_key=True, default=uid)
    created = col(DateTime(timezone=True), default=now, nullable=False)

    def public(self, *fields):
        return {k: getattr(self, k) for k in ("id", "created", *fields)}


class Masjid(Record):
    __tablename__ = "masjids"
    config: Mapped[dict] = col(JSON)
    active: Mapped[bool] = col(default=True)
    version: Mapped[int] = col(default=1)
    updated = col(DateTime(timezone=True), default=now, onupdate=now, nullable=False)
    plan: Mapped[str] = col(default="standard")


class TenantRecord(Record):
    __abstract__ = True
    tenant: Mapped[str] = col(ForeignKey("masjids.id"), index=True)


class User(Record):
    __tablename__ = "users"
    tenant: Mapped[str | None] = col(ForeignKey("masjids.id"), index=True)
    email: Mapped[str] = col(unique=True)
    role: Mapped[str]
    password: Mapped[str]
    active: Mapped[bool] = col(default=True)
    reset_hash: Mapped[str | None] = col(unique=True)
    reset_until = col(DateTime(timezone=True))
    __table_args__ = (
        CheckConstraint(
            "(role='SUPER_ADMIN' AND tenant IS NULL) OR (role IN ('MASJID_ADMIN','MASJID_EDITOR') AND tenant IS NOT NULL)"
        ),
    )


class Login(Record):
    __tablename__ = "logins"
    user_id: Mapped[str] = col(ForeignKey("users.id"), index=True)
    digest: Mapped[str] = col(unique=True)
    expires = col(DateTime(timezone=True), nullable=False)
    revoked: Mapped[bool] = col(default=False)


class Audit(Record):
    __tablename__ = "audit"
    tenant: Mapped[str | None] = col(ForeignKey("masjids.id"), index=True)
    actor: Mapped[str]
    event: Mapped[str]
    detail: Mapped[dict] = col(JSON, default=dict)
    __table_args__ = (Index("audit_tenant_created", "tenant", "created"),)


class Platform(Record):
    __tablename__ = "platform"
    name: Mapped[str]
    pairing_enabled: Mapped[bool]


class PrayerDay(TenantRecord):
    __tablename__ = "prayer_days"
    day = col(Date, nullable=False)
    draft: Mapped[dict | None] = col(JSON)
    approved: Mapped[dict | None] = col(JSON)
    __table_args__ = (UniqueConstraint("tenant", "day"),)


class ImportBatch(TenantRecord):
    __tablename__ = "imports"
    filename: Mapped[str]
    rows: Mapped[dict] = col(JSON)
    status: Mapped[str] = col(default="preview")
    author: Mapped[str]
    count: Mapped[int]


class Content(TenantRecord):
    __tablename__ = "content"
    kind: Mapped[str]
    title: Mapped[str]
    description: Mapped[str]
    fit: Mapped[str]
    enabled: Mapped[bool]
    image: Mapped[dict | None] = col(JSON)
    # Image bytes, used only when the host has no writable disk and no S3
    # bucket (e.g. serverless). Deferred so listing the library never loads it.
    blob: Mapped[bytes | None] = col(LargeBinary, nullable=True, deferred=True)


class Device(TenantRecord):
    __tablename__ = "devices"
    name: Mapped[str]
    location: Mapped[str]
    options: Mapped[dict] = col(JSON, default=dict)
    active: Mapped[bool] = col(default=True)
    digest: Mapped[str | None] = col(unique=True)
    heartbeat = col(DateTime(timezone=True))
    report: Mapped[dict] = col(JSON, default=dict)
    screenshot = col(LargeBinary, deferred=True)
    captured = col(DateTime(timezone=True))


class Pair(Record):
    __tablename__ = "pairs"
    code: Mapped[str] = col(unique=True)
    proof: Mapped[str] = col(unique=True)
    device_id: Mapped[str | None] = col(ForeignKey("devices.id"))
    expires = col(DateTime(timezone=True), nullable=False)


class Schedule(TenantRecord):
    __tablename__ = "schedules"
    content_id: Mapped[str] = col(ForeignKey("content.id"), index=True)
    rule: Mapped[dict] = col(JSON)
    enabled: Mapped[bool]
    cancelled: Mapped[bool] = col(default=False)
    author: Mapped[str]


class Command(TenantRecord):
    __tablename__ = "commands"
    device_id: Mapped[str] = col(ForeignKey("devices.id"), index=True)
    schedule_id: Mapped[str | None] = col(ForeignKey("schedules.id"), index=True)
    action: Mapped[str]
    payload: Mapped[dict] = col(JSON)
    status: Mapped[str] = col(default="pending")
    due = col(DateTime(timezone=True), nullable=False)
    expires = col(DateTime(timezone=True), nullable=False)
    finished = col(DateTime(timezone=True))
    error: Mapped[str] = col(default="")
    __table_args__ = (
        UniqueConstraint("device_id", "schedule_id", "due"),
        Index("pending_commands", "tenant", "device_id", "status", "expires"),
    )
