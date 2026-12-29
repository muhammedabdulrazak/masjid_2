"""Server port of js/prayer-engine.js. Absolute display events are Unix seconds."""

from datetime import UTC, datetime, time, timedelta
from math import acos, asin, atan, atan2, cos, degrees, floor, radians, sin, tan
from zoneinfo import ZoneInfo

from sqlalchemy import select

from .models import PrayerDay, now

METHODS = {
    "KERALA_STD": (18, 18, 2),
    "KERALA_MWL": (18, 17, 0),
    "UMM_AL_QURA": (18.5, None, 0),
    "KARACHI": (18, 18, 0),
    "ISNA": (15, 15, 0),
}
KEYS = ["fajr", "sunrise", "dhuhr", "asr", "maghrib", "isha"]
DEFAULTS = {"fajr": 25, "dhuhr": 15, "asr": 15, "maghrib": 7, "isha": 15, "jumuah": 15}
PRIORITY = ["default", "weekday", "season", "ramadan", "date", "temporary"]
DAY = timedelta(days=1)


def dates(start, end):
    for i in range((end - start).days + 1):
        yield start + DAY * i


def shift(clock, minutes):
    h, m = map(int, clock.split(":"))
    total = (60 * h + m + minutes) % 1440
    return f"{total // 60:02}:{total % 60:02}"


def calculate(day, c):
    lat = radians(c["latitude"])
    lon = c["longitude"]
    zone = ZoneInfo(c["timezone"])
    jd = day.toordinal() + 1721424.5 - lon / 360
    f, i, extra = METHODS[c["method"]]
    f = c["fajrAngle"] or f
    i = c["ishaAngle"] or i
    interval = c["ishaMinutes"] or (90 if i is None else None)

    def position(h):
        d = jd + h / 24 - 2451545
        g = radians((357.529 + 0.98560028 * d) % 360)
        q = (280.459 + 0.98564736 * d) % 360
        l = radians(q + 1.915 * sin(g) + 0.020 * sin(2 * g))
        e = radians(23.439 - 0.00000036 * d)
        ra = degrees(atan2(cos(e) * sin(l), cos(l))) % 360
        return asin(sin(e) * sin(l)), (12 - (q - ra) / 15) % 24

    def angle(h, a, latitude):
        decl, noon = position(h)
        ratio = (-sin(radians(a)) - sin(decl) * sin(latitude)) / (
            cos(decl) * cos(latitude)
        )
        if abs(ratio) > 1:
            return None
        return noon + (-1 if h < 12 else 1) * degrees(acos(ratio)) / 15

    sunrise = angle(6, 0.833, lat)
    sunset = angle(18, 0.833, lat)
    if sunrise is None or sunset is None:
        lat = radians(48.5 if lat >= 0 else -48.5)
        sunrise, sunset = angle(6, 0.833, lat), angle(18, 0.833, lat)
    night = 24 - sunset + sunrise

    def portion(a):
        return (
            night
            * {"middle": 0.5, "seventh": 1 / 7, "angle": a / 60}[c["highLatitude"]]
        )

    dawn = angle(5, f, lat)
    fajr = max(dawn if dawn is not None else -24, sunrise - portion(f))
    if interval:
        isha = sunset + interval / 60
    else:
        dusk = angle(19.5, i, lat)
        isha = min(dusk if dusk is not None else 48, sunset + portion(i))
    decl, _ = position(15)
    shadow = (2 if c["asrSchool"] == "HANAFI" else 1) + tan(abs(lat - decl))
    asr = angle(15, -degrees(atan(1 / shadow)), lat) or (position(12)[1] + sunset) / 2
    values = [fajr, sunrise, position(12)[1] + 1 / 60, asr, sunset + extra / 60, isha]

    def clock(hour):
        dt = datetime.combine(day, time(), UTC) + timedelta(
            minutes=floor((hour - lon / 15) * 60 + 0.5)
        )
        return dt.astimezone(zone).strftime("%H:%M")

    times = {k: clock(v) for k, v in zip(KEYS, values)}
    times["jumuah"] = c["jumuahTime"]
    for k, v in c["adjustments"].items():
        if k in times:
            times[k] = shift(times[k], v)
    times["ishraq"] = shift(times["sunrise"], 15 + c["adjustments"].get("ishraq", 0))
    return times


def entry(m, times, source):
    return dict(
        times=times,
        source=source,
        manual=source == "manual",
        generated_at=now().isoformat(),
        version=m.version,
        settings={
            k: m.config[k]
            for k in (
                "latitude",
                "longitude",
                "timezone",
                "method",
                "asrSchool",
                "fajrAngle",
                "ishaAngle",
                "ishaMinutes",
                "highLatitude",
                "adjustments",
            )
        },
    )


def local(day, clock, zone):
    return datetime.combine(day, time.fromisoformat(clock), zone)


def iqamat(day, key, azan, c):
    selected = None
    rank = -1
    for rule in c["iqamat"]:
        if (
            rule["prayer"] != key
            or rule["weekdays"]
            and day.weekday() not in rule["weekdays"]
        ):
            continue
        if (
            rule["start"]
            and day.isoformat() < rule["start"]
            or rule["end"]
            and day.isoformat() > rule["end"]
        ):
            continue
        score = PRIORITY.index(rule["kind"])
        if score >= rank:
            selected, rank = rule, score
    if selected and selected["fixed"]:
        fixed = local(azan.date(), selected["fixed"], azan.tzinfo)
        if fixed < azan:
            fixed += DAY
        # Reject a fixed time that would turn a small clock change into an all-day countdown.
        if 0 <= fixed.timestamp() - azan.timestamp() <= 6 * 3600:
            return int(fixed.timestamp())
    minutes = (
        selected["minutes"]
        if selected and selected["minutes"] is not None
        else DEFAULTS[key]
    )
    return int(azan.timestamp()) + 60 * minutes


def events(day, c, times):
    zone = ZoneInfo(c["timezone"])
    result = []
    for k in DEFAULTS:
        if (k == "jumuah" and day.weekday() != 4) or (
            k == "dhuhr" and day.weekday() == 4
        ):
            continue
        azan = local(day, times[k], zone)
        if k == "isha" and azan < local(day, times["maghrib"], zone):
            azan += DAY
        if k == "fajr" and azan > local(day, times["sunrise"], zone):
            azan -= DAY
        iq = iqamat(day, k, azan, c)
        result.append(
            dict(
                key=k,
                azan=int(azan.timestamp()),
                iqamat=iq,
                salah_end=iq + 20 + 60 * c["screensaverMinutes"],
                iq_clock=datetime.fromtimestamp(iq, zone).strftime("%H:%M"),
            )
        )
    return sorted(result, key=lambda x: x["azan"])


def published(db, m, start, end):
    records = dict(
        db.execute(
            select(PrayerDay.day, PrayerDay.approved).where(
                PrayerDay.tenant == m.id, PrayerDay.day.between(start, end)
            )
        ).all()
    )
    days = {}
    for day in dates(start, end):
        row = records.get(day)
        times = row["times"] if row else calculate(day, m.config)
        days[day.isoformat()] = {
            "times": times,
            "events": events(day, m.config, times),
            "source": row["source"] if row else "automatic",
        }
    return days
