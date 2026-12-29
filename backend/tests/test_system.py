import os, secrets, tempfile, io
from datetime import date, datetime, timedelta, UTC
from pathlib import Path
import pytest

tmp = tempfile.TemporaryDirectory()
os.environ.update(
    DATABASE_URL=os.environ.get(
        "TEST_DATABASE_URL", "sqlite:///" + str(Path(tmp.name) / "test.db")
    ),
    SECRET_KEY=secrets.token_hex(32),
    MEDIA_ROOT=tmp.name,
    PUBLIC_URL="http://localhost:8080",
    REDIS_URL="",
    S3_BUCKET="",
    SMTP_HOST="",
)
from fastapi.testclient import TestClient
from PIL import Image
from app.main import app
from app.database import Session, engine, Base
from app.models import User, Masjid, Schedule
from app.security import hasher, buckets
from app.schemas import Config, Rule
from app.prayer import calculate, events
from app.scheduling import occurrences

password = secrets.token_urlsafe(20)
owner = "owner@example.org"
config = dict(
    name="Valiyora",
    city="Kerala",
    latitude=11.0315,
    longitude=75.9510,
    weatherEnabled=False,
)
headers = {"X-Masjid": "1"}


def client():
    return TestClient(app, headers=headers)


def ok(r):
    assert r.status_code == 200, r.text[:500]
    return r.json()


def login(email=owner):
    c = client()
    result = ok(c.post("/api/auth/login", json=dict(email=email, password=password)))
    c.headers["authorization"] = "Bearer " + result["access"]
    return c


@pytest.fixture(scope="module", autouse=True)
def prepare():
    Base.metadata.create_all(engine)
    with Session.begin() as db:
        db.add(User(email=owner, role="SUPER_ADMIN", password=hasher.hash(password)))
    yield
    engine.dispose()


@pytest.fixture
def site():
    buckets.clear()
    admin = login()
    m = ok(admin.post("/api/masjids", json=config))
    return admin, "/api/m/" + m["id"]


def test_access(site):
    admin, path = site
    other = ok(admin.post("/api/masjids", json=config))["id"]
    for email, role in [
        ("a@example.org", "MASJID_ADMIN"),
        ("e@example.org", "MASJID_EDITOR"),
    ]:
        u = ok(
            admin.post(
                path + "/users", json=dict(email=email, password=password, role=role)
            )
        )
        staff = login(email)
        assert len(ok(staff.get("/api/masjids"))) == 1
        assert staff.get("/api/m/" + other + "/devices").status_code == 403
        assert (
            staff.put("/api/m/" + other + "?version=1", json=config).status_code == 403
        )
        assert staff.get("/api/platform").status_code == 403
        if role == "MASJID_EDITOR":
            assert staff.get(path + "/users").status_code == 403
            assert staff.post(path + "/prayers/generate", json={}).status_code == 403
            assert (
                staff.post(
                    path + "/content", data={"kind": "qr", "title": "X"}
                ).status_code
                == 403
            )
        link = ok(admin.post(path + "/users/" + u["id"] + "/reset"))["link"]
        reset = {"token": link.split("/")[-1], "password": password}
        ok(staff.post("/api/auth/reset", json=reset))
        assert staff.post("/api/auth/reset", json=reset).status_code == 400
        assert staff.get(path + "/devices").status_code == 401


def test_sessions(site):
    c, path = site
    stale = c.cookies.get("refresh")
    ok(c.post("/api/auth/refresh"))
    assert c.cookies.get("refresh") != stale
    assert (
        c.post(
            "/api/auth/refresh", headers={"Origin": "https://elsewhere.example"}
        ).status_code
        == 403
    )
    c.cookies.clear()
    c.cookies.set("refresh", stale, path="/api/auth")
    assert c.post("/api/auth/refresh").status_code == 401
    assert c.get(path + "/devices").status_code == 401
    c = login()
    ok(c.post("/api/auth/logout"))
    assert c.get(path + "/users").status_code == 401


def test_solar():
    c = Config(**config).data()
    assert list(calculate(date(2026, 12, 11), c).values())[:6] == [
        "05:19",
        "06:34",
        "12:20",
        "15:37",
        "18:04",
        "19:15",
    ]
    c["asrSchool"] = "HANAFI"
    assert calculate(date(2026, 12, 11), c)["asr"] == "16:27"
    c = Config(**config, iqamat=[dict(prayer="isha", fixed="00:05")]).data()
    day = date(2032, 2, 29)
    e = events(day, c, {**calculate(day, c), "isha": "23:55"})
    assert e[-1]["iqamat"] - e[-1]["azan"] == 600


def test_decade(site):
    c, p = site
    p += "/prayers"
    assert ok(c.post(p + "/generate", json={}))["count"] == 3653
    for year in (2027, 2028, 2032, 2036):
        doc = ok(c.get(p + "/year/" + str(year)))
        assert len(doc["prayer_timings"]) == (365 if year == 2027 else 366)
        assert not doc["metadata"][str(year) + "-01-01"]["approved"]
    period = dict(start="2028-02-29", end="2028-02-29")
    ok(c.post(p + "/edit", json={**period, "times": {"fajr": "05:01"}}))
    ok(c.post(p + "/approve", json=period))
    assert (
        ok(c.post(p + "/generate", json={"start": 2028, "end": 2028}))["count"] == 365
    )
    doc = ok(c.get(p + "/year/2028"))
    assert doc["prayer_timings"]["2028-02-29"]["fajr"] == "05:01"
    assert doc["metadata"]["2028-02-29"]["approved"]
    import json

    batch = ok(c.post(p + "/imports", files={"file": ("year.json", json.dumps(doc))}))
    url = p + "/imports/" + batch["id"]
    assert c.post(url, json={"replace": False}).status_code == 409
    ok(c.post(url, json={"replace": True}))
    assert c.post(url, json={"replace": True}).status_code == 409


def test_files(site):
    c, p = site
    p += "/prayers"
    data = "date,fajr,sunrise,dhuhr,asr,maghrib,isha\n"
    row = "2027-01-01,05:10,06:20,12:30,15:30,18:30,19:50\n"
    for s in [
        row + row,
        row + row.replace("01-01", "01-03"),
        row.replace("05:10", "77:01"),
    ]:
        assert (
            c.post(p + "/imports", files={"file": ("x.csv", data + s)}).status_code
            == 422
        )
    from openpyxl import load_workbook

    book = load_workbook(io.BytesIO(c.get(p + "/template").content))
    book.active.delete_rows(3, 364)
    for i, v in enumerate(row.strip().split(","), 1):
        book.active.cell(2, i, v)
    buf = io.BytesIO()
    book.save(buf)
    assert (
        ok(c.post(p + "/imports", files={"file": ("x.xlsx", buf.getvalue())}))["count"]
        == 1
    )


def pair(c, p):
    tv = client()
    code = ok(tv.post("/api/tv/pair"))["code"]
    body = dict(name="Lobby", code=code)
    device = ok(c.post(p + "/devices", json=body))["id"]
    assert c.post(p + "/devices", json=body).status_code == 409
    assert ok(tv.post("/api/tv/claim"))["paired"]
    assert tv.post("/api/tv/claim").status_code == 410
    return tv, device


def test_devices(site):
    c, p = site
    tv, d = pair(c, p)
    tv2, d2 = pair(c, p)
    with tv.websocket_connect(
        "/api/tv/events", headers={"Origin": "http://localhost:8080"}
    ) as ws:
        assert ws.receive_json()["event"] == "configuration.updated"
    buf = io.BytesIO()
    Image.new("RGB", (40, 40)).save(buf, "PNG")
    data = {"title": "Community", "kind": "poster"}
    assert (
        c.post(
            p + "/content", data=data, files={"file": ("test.jpg", b"<html>")}
        ).status_code
        == 422
    )
    key = ok(
        c.post(p + "/content", data=data, files={"file": ("test.jpg", buf.getvalue())})
    )["id"]
    r = {"mode": "now", "content_id": key, "targets": [d], "duration": 30}
    assert (
        c.post(
            p + "/schedules",
            json={**r, "mode": "interval", "interval": 10, "start": "2029-01-01T12:00"},
        ).status_code
        == 422
    )
    rule = ok(c.post(p + "/schedules", json=r))
    cmd = ok(tv.get("/api/tv/sync"))["commands"][0]
    assert cmd["id"] == ok(tv.get("/api/tv/sync"))["commands"][0]["id"]
    assert not ok(tv2.get("/api/tv/sync"))["commands"]
    assert tv.get("/api/tv/media/" + key).status_code == 200
    assert tv2.get("/api/tv/media/" + key).status_code == 403
    url = "/api/tv/commands/" + cmd["id"]
    assert tv.post(url, json=dict(status="completed")).status_code == 409
    assert tv2.post(url, json=dict(status="delivered")).status_code == 404
    for st in ["delivered", "executing", "completed", "completed"]:
        ok(tv.post(url, json=dict(status=st)))
    assert not ok(tv.get("/api/tv/sync"))["commands"]
    assert ok(c.get(p + "/schedules"))[0]["count"] == 1
    ok(c.delete(p + "/schedules/" + rule["id"]))
    ok(c.delete(p + "/content/" + key))
    ok(c.delete(p + "/devices/" + d))
    assert tv.get("/api/tv/sync").status_code == 401


def test_repeat():
    m = Masjid(config=Config(**config).data())
    start = datetime(2027, 1, 1, 2, 30, tzinfo=UTC)
    rule = Rule(
        content_id="00000000-0000-0000-0000-000000000000",
        mode="interval",
        start=start,
        interval=600,
        window_start="08:00",
        window_end="09:00",
    )
    times = list(
        occurrences(
            None, m, Schedule(rule=rule.data()), start, start + timedelta(hours=23)
        )
    )
    assert len(times) == 6 and times[1] - times[0] == timedelta(minutes=10)


def test_limits_and_csrf(site):
    c, path = site
    assert (
        TestClient(app)
        .post("/api/auth/login", json=dict(email=owner, password=password))
        .status_code
        == 403
    )
    for _ in range(12):
        ok(c.post("/api/tv/pair"))
    assert c.post("/api/tv/pair").status_code == 429
    assert c.put(path + "?version=12345", json=config).status_code == 409


def test_redis_wakeup_and_screenshot(site, monkeypatch):
    from fakeredis import FakeServer, FakeRedis, FakeAsyncRedis
    from app import devices, security
    from app.config import settings

    server = FakeServer()
    monkeypatch.setattr(security, "cache", FakeRedis(server=server))
    monkeypatch.setattr(settings, "redis_url", "redis://localhost")
    monkeypatch.setattr(
        devices.Redis, "from_url", lambda *a, **kw: FakeAsyncRedis(server=server)
    )
    c, path = site
    tv, d = pair(c, path)
    url = path + "/devices/" + d
    with tv.websocket_connect(
        "/api/tv/events", headers={"Origin": "http://localhost:8080"}
    ) as ws:
        before = ws.receive_json()
        ok(
            c.post(
                url + "/commands",
                json={"action": "configure", "options": {"theme": "slate"}},
            )
        )
        assert ws.receive_json()["version"] > before["version"]
    assert c.post(url + "/commands", json={"action": "screenshot"}).status_code == 409
    at = datetime.now(UTC).isoformat()
    ok(
        tv.post(
            "/api/tv/heartbeat",
            json=dict(
                state="NORMAL",
                version=1,
                timestamp=at,
                orientation="portrait",
                synced=at,
                app="test",
                theme="navy",
                screenshot=True,
            ),
        )
    )
    cmd = ok(c.post(url + "/commands", json={"action": "screenshot"}))
    endpoint = "/api/tv/commands/" + cmd["id"]
    for state in ["delivered", "executing"]:
        ok(tv.post(endpoint, json={"status": state}))
    assert tv.post(endpoint, json={"status": "completed"}).status_code == 409
    buf = io.BytesIO()
    Image.new("RGB", (120, 100)).save(buf, "JPEG")
    ok(
        tv.post(
            endpoint + "/screenshot", files={"file": ("capture.jpg", buf.getvalue())}
        )
    )
    ok(tv.post(endpoint, json={"status": "completed"}))
    assert c.get(url + "/screenshot").headers["content-type"] == "image/jpeg"
    ok(c.put(url + "/active", json={"active": False}))
    assert tv.get("/api/tv/sync").status_code == 403
    ok(c.put(url + "/active", json={"active": True}))
    assert ok(tv.get("/api/tv/sync"))["config"]["theme"] == "slate"


def test_scheduling_isolation(site):
    c, p = site
    other = "/api/m/" + ok(c.post("/api/masjids", json=config))["id"]
    tv, d = pair(c, p)
    _, foreign = pair(c, other)
    item = ok(
        c.post(p + "/content", data={"kind": "announcement", "title": "Local only"})
    )
    key = item["id"]
    assert (
        c.put(other + "/content/" + key, json={"title": "Not allowed"}).status_code
        == 404
    )
    assert (
        c.post(
            other + "/devices/" + d + "/commands", json={"action": "refresh"}
        ).status_code
        == 404
    )
    rule = {
        "mode": "once",
        "content_id": key,
        "start": (datetime.now(UTC) + timedelta(seconds=18)).isoformat(),
    }
    assert (
        c.post(p + "/schedules", json={**rule, "targets": [foreign]}).status_code == 422
    )
    key = ok(c.post(p + "/schedules", json=rule))["id"]
    command = ok(tv.get("/api/tv/sync"))["commands"][0]
    ok(c.put(p + "/schedules/" + key, json={"active": False}))
    assert not ok(tv.get("/api/tv/sync"))["commands"]
    ok(c.put(p + "/schedules/" + key, json={"active": True}))
    assert ok(tv.get("/api/tv/sync"))["commands"][0]["id"] == command["id"]
    ok(c.delete(p + "/schedules/" + key))
    assert ok(c.get(p + "/commands"))[0]["status"] == "expired"
    assert (
        tv.post(
            "/api/tv/commands/" + command["id"], json={"status": "delivered"}
        ).status_code
        == 409
    )
    ok(
        c.post(
            p + "/schedules",
            json={
                **rule,
                "mode": "weekly",
                "weekdays": [4],
                "start": "2099-01-01T10:30",
            },
        )
    )
    calendar = ok(c.get(p + "/schedules?month=2099-01"))[0]["calendar"]
    assert 4 <= len(calendar) <= 5 and all(
        date.fromisoformat(d).weekday() == 4 for d in calendar
    )


def test_zone_and_prayer_relative(site):
    from app.prayer import published

    c, p = site
    with Session() as db:
        m = db.get(Masjid, p.split("/")[-1])
        start = datetime(2027, 1, 1, tzinfo=UTC)
        end = start + timedelta(hours=23)
        friday = published(db, m, start.date(), start.date())["2027-01-01"]["events"]
        jumuah = next(e for e in friday if e["key"] == "jumuah")
        for anchor in ("azan", "iqamat", "salah_end"):
            rule = Rule(
                mode="prayer",
                prayer="jumuah",
                start=start,
                anchor=anchor,
                offset=-10,
                content_id=m.id,
            )
            slots = list(occurrences(db, m, Schedule(rule=rule.data()), start, end))
            assert len(slots) == 1 and slots[0].timestamp() == jumuah[anchor] - 600
        m.config = Config(**config, timezone="America/New_York").data()
        start = datetime(2027, 3, 13, 17, tzinfo=UTC)
        daily = Rule(mode="daily", content_id=m.id, start=start)
        slots = list(
            occurrences(
                db, m, Schedule(rule=daily.data()), start, start + timedelta(hours=47)
            )
        )
        assert slots[1] - slots[0] == timedelta(hours=23)
