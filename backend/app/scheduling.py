"""Materialize a short look-ahead per TV. PostgreSQL holds the execution ledger."""

from calendar import monthrange
from datetime import UTC, date, datetime, timedelta
from zoneinfo import ZoneInfo

from fastapi import APIRouter
from sqlalchemy import delete, func, select, update

from .media import can_edit
from .media import remove as remove_media
from .models import Command, Content, Device, Schedule, now, uid, utc
from .prayer import DAY, dates, local, published
from .schemas import ID, Active, Rule
from .security import DB, Actor, Site, find, require, save, scoped

router = APIRouter(prefix="/m/{mid}/schedules")
OPEN = ("pending", "delivered", "executing")
SECOND = timedelta(seconds=1)


def normalize(dt, zone):
    if not dt:
        return None
    if dt.tzinfo:
        return dt.astimezone(UTC)
    instant = dt.replace(tzinfo=zone).astimezone(UTC)
    require(
        instant.astimezone(zone).replace(tzinfo=None) == dt,
        422,
        "Time falls in a daylight saving gap",
    )
    return instant


def bounds(s):
    r = s.rule
    return datetime.fromisoformat(r["start"]), datetime.fromisoformat(r["end"]) if r[
        "end"
    ] else None


def occurrences(db, m, s, lo, hi, calendar_days=None):
    r = s.rule
    zone = ZoneInfo(m.config["timezone"])
    start, end = bounds(s)
    lo = max(lo, start)
    if end:
        hi = min(hi, end)
    if hi < lo:
        return
    if r["mode"] in ("now", "once"):
        if lo <= start <= hi:
            yield start
        return
    a, b = lo.astimezone(zone).date(), hi.astimezone(zone).date()
    if r["mode"] == "prayer":
        a -= DAY
        b += DAY
        prayers = calendar_days or published(db, m, a, b)
    for day in dates(a, b):
        if r["weekdays"] and day.weekday() not in r["weekdays"]:
            continue
        opening = local(day, r["window_start"] or "00:00", zone).astimezone(UTC)
        closing = (
            local(day, r["window_end"], zone)
            if r["window_end"]
            else local(day + DAY, "00:00", zone)
        ).astimezone(UTC)
        if r["mode"] == "interval":
            base = opening if r["window_start"] else start
            step = r["interval"] * SECOND
            count = (max(lo, opening) - base) // step
            instant = base + max(0, count) * step
            if instant < max(lo, opening):
                instant += step
            while instant <= hi and instant < closing:
                yield instant
                instant += step
        elif r["mode"] == "prayer":
            for event in prayers[str(day)]["events"]:
                if event["key"] != r["prayer"]:
                    continue
                instant = datetime.fromtimestamp(
                    event[r["anchor"]] + 60 * r["offset"], UTC
                )
                if lo <= instant <= hi and (
                    not r["window_start"] or opening <= instant < closing
                ):
                    yield instant
        else:
            wall = datetime.combine(day, start.astimezone(zone).time(), zone)
            instant = wall.astimezone(UTC)
            if (
                instant.astimezone(zone) == wall
                and lo <= instant <= hi
                and opening <= instant < closing
            ):
                yield instant


def next_due(db, m, s, at):
    if s.cancelled or not s.enabled:
        return None
    start, end = bounds(s)
    if end and end < at:
        return None
    lo = max(at, start)
    interval = s.rule.get("interval") or 0
    return next(occurrences(db, m, s, lo, lo + DAY * (10 + interval // 86400)), None)


def purge_shown(db, m):
    """Delete posters flagged 'delete after showing' once their one-time
    display window has passed (occurrence + duration + a 2h safety buffer).
    Removes the poster, every schedule that points at it, and their commands.
    Idempotent: uses set-based deletes so concurrent syncs can't double-fail.
    """
    at = now()
    for s in db.scalars(
        scoped(Schedule, m).where(Schedule.cancelled == False)
    ).all():
        r = s.rule
        if not r.get("purge") or r["mode"] not in ("now", "once"):
            continue
        start, _ = bounds(s)
        # Don't even consider purging until the display window itself has passed.
        if at < start + (r["duration"] + 30) * SECOND:
            continue
        # Fast path: a TV actually picked up the command and none are still open
        # (every device that polled has finished showing it, or its command
        # expired). Delete right away in that case — usually within one poll
        # cycle of the display ending.
        total = db.scalar(
            select(func.count())
            .select_from(Command)
            .where(Command.tenant == m.id, Command.schedule_id == s.id)
        )
        open_cmds = db.scalar(
            select(func.count())
            .select_from(Command)
            .where(
                Command.tenant == m.id,
                Command.schedule_id == s.id,
                Command.status.in_(OPEN),
            )
        )
        shown = bool(total) and not open_cmds
        # Fallback: if no command was ever created (e.g. every TV was offline for
        # the whole slot), still clean up after the command's full ~2h live
        # window (duration + grace + 7200) so posters never pile up.
        if not shown and at < start + (r["duration"] + 7800) * SECOND:
            continue
        cid = s.content_id
        item = db.get(Content, cid)
        if item and item.image:
            try:
                remove_media(item)
            except Exception:
                pass
        sched_ids = select(Schedule.id).where(
            Schedule.tenant == m.id, Schedule.content_id == cid
        )
        db.execute(
            delete(Command).where(
                Command.tenant == m.id, Command.schedule_id.in_(sched_ids)
            )
        )
        db.execute(
            delete(Schedule).where(
                Schedule.tenant == m.id, Schedule.content_id == cid
            )
        )
        db.execute(
            delete(Content).where(Content.tenant == m.id, Content.id == cid)
        )
    db.flush()


def pending(db, m, d):
    at = now()
    purge_shown(db, m)
    q = scoped(Command, m).where(Command.device_id == d.id, Command.status.in_(OPEN))
    db.execute(
        update(Command)
        .where(
            Command.tenant == m.id,
            Command.device_id == d.id,
            Command.status.in_(OPEN),
            Command.expires <= at,
        )
        .values(status="expired")
    )
    scheduled = d.options.get("scheduled", m.config["scheduled"])
    rules = {
        s.id: s
        for s in db.scalars(
            scoped(Schedule, m).where(
                Schedule.enabled == True, Schedule.cancelled == False
            )
        )
        if (not s.rule["targets"] or d.id in s.rule["targets"])
        and (scheduled or s.rule["mode"] == "now")
    }
    items = {
        c.id: c
        for c in db.scalars(
            scoped(Content, m).where(
                Content.enabled == True,
                Content.id.in_([r.content_id for r in rules.values()]),
            )
        )
    }
    for s in rules.values():
        if s.content_id not in items:
            continue
        r = s.rule
        _, end = bounds(s)
        # Catch up only the latest missed slot within a day. Never replay an entire offline backlog.
        grace = 86400 if r["missed"] == "catch_up" else min(r["duration"], 15)
        if r["mode"] == "interval":
            grace = min(grace, r["interval"])
        lo = max(at - grace * SECOND, utc(d.created))
        slots = list(occurrences(db, m, s, lo, at + 25 * SECOND))
        if r["missed"] == "catch_up":
            past = [slot for slot in slots if slot <= at]
            slots = past[-1:] + [slot for slot in slots if slot > at]
        if not slots:
            continue
        seen = {
            utc(t)
            for t in db.scalars(
                select(Command.due).where(
                    Command.tenant == m.id,
                    Command.device_id == d.id,
                    Command.schedule_id == s.id,
                    Command.due.in_(slots),
                )
            )
        }
        for due in slots:
            if due in seen:
                continue
            deadline = due + (r["duration"] + grace + 7200) * SECOND
            if end and r["expiry"] == "stop":
                deadline = min(deadline, end)
            if deadline <= at:
                continue
            payload = dict(
                content_id=s.content_id,
                duration=r["duration"],
                interruption=r["interruption"],
                priority=r["priority"],
                latest=(due + grace * SECOND).timestamp(),
                immediate=r["mode"] == "now",
            )
            db.add(
                Command(
                    tenant=m.id,
                    device_id=d.id,
                    schedule_id=s.id,
                    action="display",
                    payload=payload,
                    due=due,
                    expires=deadline,
                )
            )
    db.flush()
    result = []
    for c in db.scalars(q.order_by(Command.due)):
        info = c.public("action", "payload", "status", "schedule_id")
        if c.action == "display":
            if c.schedule_id not in rules or c.payload["content_id"] not in items:
                continue
            if c.status == "pending" and at.timestamp() > c.payload["latest"]:
                c.status = "expired"
                continue
            item = items[c.payload["content_id"]]
            info["content"] = item.public("kind", "title", "description", "fit")
        result.append(
            {
                **info,
                "due": utc(c.due).timestamp(),
                "expires": utc(c.expires).timestamp(),
            }
        )
    return result


@router.post("")
def create(body: Rule, db: DB, m: Site, user: Actor):
    item = find(db, Content, m, body.content_id)
    can_edit(user, item.kind)
    require(item.enabled and item.kind != "logo", 422, "Select enabled content")
    if user.role == "MASJID_EDITOR":
        require(body.priority <= 10 and body.mode != "now")
    if body.targets:
        ids = set(
            db.scalars(
                select(Device.id).where(
                    Device.tenant == m.id, Device.id.in_(body.targets)
                )
            )
        )
        require(ids == set(body.targets), 422, "Invalid TV selection")
    zone = ZoneInfo(m.config["timezone"])
    at = now()
    start = at if body.mode == "now" else normalize(body.start, zone)
    end = normalize(body.end, zone)
    require(
        not end or end > max(at, start),
        422,
        "End must be after start and in the future",
    )
    require(
        body.mode != "once" or start >= at - timedelta(seconds=2),
        422,
        "Select a future time",
    )
    r = body.data()
    r.update(start=start.isoformat(), end=end.isoformat() if end else None)
    s = Schedule(
        id=uid(),
        tenant=m.id,
        content_id=item.id,
        enabled=body.enabled,
        rule=r,
        author=user.id,
    )
    if s.enabled and body.mode != "now":
        require(
            next_due(db, m, s, min(start, at) if body.mode == "once" else at),
            422,
            "No matching occurrence. Check dates and weekdays.",
        )
    db.add(s)
    save(
        db,
        user,
        m,
        "schedule.created",
        schedule=s.id,
        mode=body.mode,
        targets=body.targets,
        content=item.id,
    )
    return s.public("rule", "enabled")


@router.get("")
def listing(db: DB, m: Site, user: Actor, month: str | None = None):
    at = now()
    calendar_days = None
    if month:
        try:
            first = date.fromisoformat(month + "-01")
        except ValueError:
            require(False, 422, "Use YYYY-MM")
        require(1900 <= first.year <= 2199, 422, "Invalid year")
        month_last = first.replace(day=monthrange(first.year, first.month)[1])
        zone = ZoneInfo(m.config["timezone"])
        calendar_days = published(db, m, first - DAY, month_last + DAY)
    stats = {
        sid: (n, last)
        for sid, n, last in db.execute(
            select(Command.schedule_id, func.count(), func.max(Command.finished))
            .where(Command.tenant == m.id, Command.status == "completed")
            .group_by(Command.schedule_id)
        )
    }
    result = []
    for s in db.scalars(
        scoped(Schedule, m)
        .where(Schedule.cancelled == False)
        .order_by(Schedule.created.desc())
    ):
        count, last = stats.get(s.id, (0, None))
        starts = {}
        if calendar_days and s.enabled:
            for day in dates(first, month_last):
                lo = local(day, "00:00", zone).astimezone(UTC)
                hi = local(day + DAY, "00:00", zone).astimezone(UTC) - timedelta(
                    microseconds=1
                )
                instant = next(occurrences(db, m, s, lo, hi, calendar_days), None)
                if instant:
                    starts[str(day)] = instant
        result.append(
            {
                **s.public("content_id", "rule", "enabled", "author"),
                "count": count,
                "last": last,
                "calendar": starts,
                "next": next_due(db, m, s, at),
            }
        )
    return result


def change(db, m, user, key, enabled, cancel=False):
    s = find(db, Schedule, m, key, True)
    require(not s.cancelled, 409, "Cancelled")
    require(user.role != "MASJID_EDITOR" or s.author == user.id)
    s.enabled = enabled
    s.cancelled = cancel
    if not enabled:
        close = update(Command).where(
            Command.tenant == m.id,
            Command.schedule_id == key,
            Command.status.in_(OPEN),
        )
        if not cancel:
            close = close.where(Command.due <= now())
        db.execute(close.values(status="expired"))
    return save(
        db,
        user,
        m,
        "schedule.cancelled" if cancel else "schedule.updated",
        schedule=key,
        enabled=enabled,
    )


@router.put("/{key}")
def toggle(key: ID, body: Active, db: DB, m: Site, user: Actor):
    return change(db, m, user, key, body.active)


@router.delete("/{key}")
def cancel(key: ID, db: DB, m: Site, user: Actor):
    return change(db, m, user, key, False, True)
