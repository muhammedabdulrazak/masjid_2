import csv
import json
from datetime import date, datetime, time, timedelta
from io import BytesIO, StringIO
from pathlib import Path
from zipfile import ZipFile
from zoneinfo import ZoneInfo

from fastapi import APIRouter, HTTPException, Response, UploadFile
from openpyxl import Workbook, load_workbook
from pydantic import TypeAdapter

from . import schemas as s
from .models import ImportBatch, PrayerDay, now, utc
from .prayer import DAY, KEYS, calculate, dates, entry, published, shift
from .security import DB, Actor, Manager, Site, find, require, save, scoped

router = APIRouter(prefix="/m/{mid}/prayers")


def records(db, m, start, end):
    return {
        r.day: r
        for r in db.scalars(
            scoped(PrayerDay, m).where(PrayerDay.day.between(start, end))
        )
    }


def row_for(db, m, rows, day):
    if day in rows:
        return rows[day]
    row = PrayerDay(day=day, tenant=m.id)
    db.add(row)
    return row


@router.get("/today")
def today(db: DB, m: Site, user: Actor):
    day = now().astimezone(ZoneInfo(m.config["timezone"])).date()
    return {"today": str(day), "days": published(db, m, day - DAY, day + DAY)}


@router.post("/generate")
def generate(body: s.Generate, db: DB, m: Site, user: Manager):
    require(0 <= body.end - body.start < 20, 422, "Choose 1 to 20 years")
    db.refresh(m, with_for_update=True)
    start, end = date(body.start, 1, 1), date(body.end, 12, 31)
    rows = records(db, m, start, end)
    count = 0
    for d in dates(start, end):
        row = row_for(db, m, rows, d)
        if not body.replace and any(
            x and x["source"] != "calculated" for x in (row.approved, row.draft)
        ):
            continue
        row.draft = entry(m, calculate(d, m.config), "calculated")
        count += 1
    save(db, user, m, "prayers.generated", count=count, **body.data())
    return {"count": count}


@router.post("/edit")
def edit(body: s.Edit, db: DB, m: Site, user: Manager):
    require(body.times or body.adjustments, 422, "Choose a prayer")
    db.refresh(m, with_for_update=True)
    rows = records(db, m, body.start, body.end)
    for d in dates(body.start, body.end):
        row = row_for(db, m, rows, d)
        previous = row.draft or row.approved
        times = {
            **(previous["times"] if previous else calculate(d, m.config)),
            **body.times,
        }
        for k, v in body.adjustments.items():
            times[k] = shift(times[k], v)
        row.draft = entry(m, times, "manual")
    return save(db, user, m, "prayers.edited", **body.data())


@router.post("/approve")
def approve(body: s.Period, db: DB, m: Site, user: Manager):
    db.refresh(m, with_for_update=True)
    count = 0
    for r in records(db, m, body.start, body.end).values():
        if r.draft:
            r.approved = {
                **r.draft,
                "approved_at": now().isoformat(),
                "approved_by": user.id,
            }
            r.draft = None
            count += 1
    require(count, 409, "No drafts in selected dates")
    save(db, user, m, "prayers.approved", count=count, **body.data())
    return {"count": count}


@router.get("/year/{year}")
def export(
    year: int,
    db: DB,
    m: Site,
    user: Manager,
    response: Response,
    approved: bool = False,
):
    require(1900 <= year <= 2199, 422, "Invalid year")
    start, end = date(year, 1, 1), date(year, 12, 31)
    rows = records(db, m, start, end)
    timings, meta = {}, {}
    for d in dates(start, end):
        row = rows.get(d)
        item = row and (row.approved if approved else row.draft or row.approved)
        if not item:
            item = entry(m, calculate(d, m.config), "automatic")
        timings[str(d)] = item["times"]
        meta[str(d)] = {
            **{k: v for k, v in item.items() if k != "times"},
            "approved": "approved_at" in item,
        }
    sources = {x["source"] for x in meta.values()}
    response.headers["Content-Disposition"] = (
        f'attachment; filename="prayers-{year}.json"'
    )
    return dict(
        schema_version=1,
        year=year,
        masjid_id=m.id,
        timezone=m.config["timezone"],
        source=next(iter(sources)) if len(sources) == 1 else "mixed",
        prayer_timings=timings,
        metadata=meta,
    )


@router.get("/template")
def template(user: Manager, m: Site, year: int = 2027):
    require(1900 <= year <= 2199, 422, "Invalid year")
    book = Workbook()
    sheet = book.active
    sheet.append(["date", *KEYS])
    for d in dates(date(year, 1, 1), date(year, 12, 31)):
        sheet.append([str(d)])
    sheet.column_dimensions["A"].width = 16
    sheet.freeze_panes = "B2"
    dest = BytesIO()
    book.save(dest)
    return Response(
        dest.getvalue(),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": 'attachment; filename="timetable.xlsx"'},
    )


def unique(pairs):
    result = {}
    for k, v in pairs:
        if k in result:
            raise ValueError("Duplicate JSON key or date")
        result[k] = v
    return result


class Timetable(s.Body):
    schema_version: int
    year: int | None = None
    masjid_id: s.ID | None = None
    timezone: str | None = None
    source: str | None = None
    metadata: dict = {}
    prayer_timings: dict[str, dict[s.TimeKey, s.Clock]]


def parse_file(raw, ext, m):
    year = None
    if ext == ".json":
        doc = Timetable.model_validate(
            json.loads(raw, object_pairs_hook=unique), strict=True
        )
        if (
            doc.schema_version != 1
            or doc.masjid_id not in (None, m.id)
            or doc.timezone not in (None, m.config["timezone"])
        ):
            raise ValueError("Check schema version, Masjid ID and timezone")
        year = doc.year
        rows = list(doc.prayer_timings.items())
    else:
        if ext == ".xlsx":
            with ZipFile(BytesIO(raw)) as z:
                if sum(i.file_size for i in z.infolist()) > 20000000:
                    raise ValueError("Workbook too large")
            book = load_workbook(
                BytesIO(raw), read_only=True, data_only=False, keep_links=False
            )
            sheet = book.active
            if not sheet or (sheet.max_row or 0) > 7402 or (sheet.max_column or 0) > 9:
                raise ValueError("Invalid sheet size")
            values = sheet.values
        elif ext == ".csv":
            values = csv.reader(StringIO(raw.decode("utf-8-sig")))
        else:
            raise ValueError("Use .xlsx, .csv or .json")
        headers = [str(k).strip().lower() for k in next(values)]
        if (
            headers[0] != "date"
            or len(set(headers)) != len(headers)
            or not set(KEYS) <= set(headers)
            or set(headers) - set(["date", "ishraq", "jumuah", *KEYS])
        ):
            raise ValueError("Use the column headers from the Excel template")
        rows = []
        for index, r in enumerate(values, 2):
            if not any(r):
                continue
            if len(r) != len(headers) or index > 7402:
                raise ValueError(f"Check column count or size at row {index}")
            rows.append((r[0], dict(zip(headers[1:], r[1:]))))
        if ext == ".xlsx":
            book.close()
    if not 1 <= len(rows) <= 7400:
        raise ValueError("Expected 1 to 7400 dates")
    clock = TypeAdapter(s.Clock)
    result = {}
    for index, (d, times) in enumerate(rows, 2):
        if isinstance(d, datetime):
            d = d.date()
        if not isinstance(d, date):
            d = date.fromisoformat(str(d))
        if not 1900 <= d.year <= 2199 or year is not None and d.year != year:
            raise ValueError(f"Invalid year at {d}")
        if str(d) in result:
            raise ValueError(f"Duplicate date {d}")
        if not set(KEYS) <= set(times):
            raise ValueError(f"Missing prayers on {d}")
        for k, t in times.items():
            if isinstance(t, time) and not t.second:
                t = t.strftime("%H:%M")
            try:
                times[k] = clock.validate_python(t)
            except ValueError:
                raise ValueError(f"Invalid {k} on {d} at row {index}. Use HH:MM")
        times.setdefault("jumuah", m.config["jumuahTime"])
        times.setdefault("ishraq", shift(times["sunrise"], 15))
        result[str(d)] = times
    start, end = (
        (date(year, 1, 1), date(year, 12, 31))
        if year
        else (date.fromisoformat(min(result)), date.fromisoformat(max(result)))
    )
    for d in dates(start, end):
        if str(d) not in result:
            raise ValueError(f"Missing date {d}")
    return result


@router.post("/imports")
def preview(file: UploadFile, db: DB, m: Site, user: Manager):
    raw = file.file.read(5000001)
    require(len(raw) <= 5000000, 413, "Limit 5 MB")
    name = (file.filename or "")[:200]
    try:
        rows = parse_file(raw, Path(name).suffix.lower(), m)
    except Exception as error:
        msg = (
            str(error)[:450]
            if isinstance(error, ValueError)
            else "Unreadable or malformed file"
        )
        raise HTTPException(422, msg)
    batch = ImportBatch(
        tenant=m.id, filename=name, rows=rows, count=len(rows), author=user.id
    )
    db.add(batch)
    db.commit()
    return {**batch.public("count", "filename"), "rows": rows}


@router.post("/imports/{key}")
def confirm(key: s.ID, body: s.Confirm, db: DB, m: Site, user: Manager):
    db.refresh(m, with_for_update=True)
    batch = find(db, ImportBatch, m, key, True)
    require(
        batch.author == user.id
        and batch.status == "preview"
        and utc(batch.created) > now() - timedelta(hours=1),
        409,
        "Preview expired or already used",
    )
    rows = records(
        db, m, date.fromisoformat(min(batch.rows)), date.fromisoformat(max(batch.rows))
    )
    require(not rows or body.replace, 409, "Confirm replacement of existing entries")
    for day, times in batch.rows.items():
        row = row_for(db, m, rows, date.fromisoformat(day))
        row.draft = entry(m, times, "imported")
    batch.status = "imported"
    batch.rows = {}
    return save(db, user, m, "prayers.imported", batch=key, count=batch.count)


@router.get("/imports")
def history(db: DB, m: Site, user: Manager):
    return [
        r.public("filename", "count", "status", "author")
        for r in db.scalars(
            scoped(ImportBatch, m).order_by(ImportBatch.created.desc()).limit(50)
        )
    ]
