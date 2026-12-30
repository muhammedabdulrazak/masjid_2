from datetime import date, datetime
from typing import Annotated, Literal
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import (
    BaseModel,
    ConfigDict,
    EmailStr,
    Field,
    StringConstraints,
    field_validator,
    model_validator,
)

ID = Annotated[
    str,
    StringConstraints(
        pattern=r"^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$"
    ),
]
Clock = Annotated[str, StringConstraints(pattern=r"^([01]\d|2[0-3]):[0-5]\d$")]
Name = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=140)
]
Brief = Annotated[str, StringConstraints(max_length=300)]
Password = Annotated[str, StringConstraints(min_length=12, max_length=256)]
Prayer = Literal["fajr", "dhuhr", "asr", "maghrib", "isha", "jumuah"]
TimeKey = Literal[
    "fajr", "sunrise", "dhuhr", "asr", "maghrib", "isha", "jumuah", "ishraq"
]
Day = Annotated[int, Field(ge=0, le=6)]
Theme = Literal["navy", "slate", "emerald", "crimson", "heritage", "mihrab"]
Orientation = Literal["portrait", "landscape"]
Adjust = Annotated[int, Field(ge=-120, le=120)]


class Body(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    def data(self):
        return self.model_dump(mode="json")


class Email(Body):
    email: EmailStr


class Credentials(Email):
    password: Annotated[str, StringConstraints(min_length=1, max_length=256)]


class NewUser(Email):
    password: Password
    role: Literal["MASJID_ADMIN", "MASJID_EDITOR"]


class Change(Body):
    current: Brief
    password: Password


class SetPassword(Body):
    password: Password | None = None


class Reset(Body):
    token: Name
    password: Password


class Active(Body):
    active: bool


class PlatformSettings(Body):
    name: Name
    pairing_enabled: bool


class Iqamat(Body):
    prayer: Prayer
    kind: Literal["default", "weekday", "season", "ramadan", "date", "temporary"] = (
        "default"
    )
    weekdays: list[Day] = []
    start: date | None = None
    end: date | None = None
    fixed: Clock | None = None
    minutes: int | None = Field(None, ge=0, le=240)

    @model_validator(mode="after")
    def check(self):
        if (self.fixed is None) == (self.minutes is None):
            raise ValueError("Set either a fixed time or minutes")
        if self.kind == "weekday" and not self.weekdays:
            raise ValueError("Select weekdays")
        if self.kind in ["season", "ramadan", "date", "temporary"] and (
            not self.start or not self.end
        ):
            raise ValueError("Select start and end dates")
        if (
            self.start
            and self.end
            and (
                self.start > self.end or self.kind == "date" and self.start != self.end
            )
        ):
            raise ValueError("Invalid rule dates")
        return self


class Ticker(Body):
    text: Annotated[str, StringConstraints(strip_whitespace=True, max_length=2000)]
    enabled: bool = True


class Config(Body):
    name: Name
    arabic: Brief = ""
    english: Brief = ""
    malayalam: Brief = ""
    address: Brief = ""
    country: Brief = "India"
    state: Brief = "Kerala"
    district: Brief = ""
    city: Name
    contact: Brief = ""
    logo: ID | None = None
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)
    timezone: Name = "Asia/Kolkata"
    method: Literal["KERALA_MWL", "KERALA_STD", "ISNA", "KARACHI", "UMM_AL_QURA"] = (
        "KERALA_MWL"
    )
    asrSchool: Literal["SHAFII", "HANAFI"] = "SHAFII"
    fajrAngle: float | None = Field(None, gt=0, le=30)
    ishaAngle: float | None = Field(None, gt=0, le=30)
    ishaMinutes: int | None = Field(None, ge=1, le=240)
    highLatitude: Literal["middle", "seventh", "angle"] = "angle"
    adjustments: dict[TimeKey, Adjust] = {}
    jumuahTime: Clock = "12:45"
    iqamat: list[Iqamat] = Field([], max_length=300)
    language: Literal["alternate", "ar-en", "ml"] = "alternate"
    theme: Theme = "navy"
    orientation: Orientation = "portrait"
    hijriOffset: int = Field(0, ge=-2, le=2)
    screensaverMinutes: int = Field(12, ge=1, le=90)
    adhanAlertSeconds: int = Field(90, ge=10, le=300)
    dhikr: Annotated[str, StringConstraints(max_length=2000)] = ""
    dhikrSeconds: int = Field(120, ge=0, le=1800)
    tickerText: Annotated[str, StringConstraints(max_length=2000)] = ""
    tickers: list[Ticker] = Field([], max_length=50)
    ayahText: Brief = ""
    weatherEnabled: bool = True
    beep: bool = True
    beepSeconds: int = Field(5, ge=1, le=30)
    volume: int = Field(70, ge=0, le=100)
    scheduled: bool = True

    @field_validator("timezone")
    @classmethod
    def zone(cls, v):
        try:
            ZoneInfo(v)
        except (ZoneInfoNotFoundError, ValueError):
            raise ValueError("Unknown IANA timezone")
        return v

    @model_validator(mode="after")
    def angles(self):
        if self.ishaMinutes and self.ishaAngle:
            raise ValueError("Choose Isha angle or interval")
        return self


class Generate(Body):
    start: int = Field(2027, ge=1900, le=2199)
    end: int = Field(2036, ge=1900, le=2199)
    replace: bool = False


class Period(Body):
    start: date
    end: date

    @model_validator(mode="after")
    def dates(self):
        if not 0 <= (self.end - self.start).days <= 7400:
            raise ValueError("Invalid range")
        return self


class Edit(Period):
    times: dict[TimeKey, Clock] = {}
    adjustments: dict[TimeKey, Adjust] = {}


class Confirm(Body):
    replace: bool


class ContentInfo(Body):
    title: Name
    description: Annotated[str, StringConstraints(max_length=3000)] = ""
    fit: Literal["contain", "cover", "stretch", "center"] = "contain"
    enabled: bool = True


class Options(Body):
    orientation: Orientation | None = None
    theme: Theme | None = None
    beep: bool | None = None
    volume: int | None = Field(None, ge=0, le=100)
    scheduled: bool | None = None


class DeviceInfo(Body):
    name: Name
    location: Brief = ""
    options: Options = Options()


class PairRequest(DeviceInfo):
    code: Annotated[str, StringConstraints(pattern=r"^\d{8}$")]


class Control(Body):
    action: Literal[
        "stop", "dashboard", "refresh", "configure", "sync", "status", "screenshot"
    ]
    options: Options = Options()


class Report(Body):
    state: Literal[
        "NORMAL",
        "ADHAN",
        "IQAMAH",
        "SAF",
        "SCREENSAVER",
        "DHIKR",
        "POSTER",
        "ANNOUNCEMENT",
        "QR",
    ]
    content_id: ID | None = None
    slide: ID | None = None
    version: int
    timestamp: datetime
    orientation: Orientation
    synced: datetime
    app: Name
    screenshot: bool = False
    language: Brief = ""
    theme: Theme


class Ack(Body):
    status: Literal["delivered", "executing", "completed", "failed"]
    error: Brief = ""


class Rule(Body):
    content_id: ID
    mode: Literal["now", "once", "interval", "daily", "weekly", "prayer"]
    start: datetime | None = None
    end: datetime | None = None
    duration: int = Field(30, ge=3, le=86400)
    interval: int | None = Field(None, ge=3, le=31536000)
    weekdays: list[Day] = []
    window_start: Clock | None = None
    window_end: Clock | None = None
    prayer: Prayer = "fajr"
    anchor: Literal["azan", "iqamat", "salah_end"] = "azan"
    offset: int = Field(0, ge=-720, le=720)
    priority: int = Field(5, ge=0, le=100)
    targets: list[ID] = Field([], max_length=1000)
    enabled: bool = True
    missed: Literal["skip", "catch_up"] = "skip"
    expiry: Literal["finish", "stop"] = "finish"
    interruption: Literal["resume", "skip", "reschedule"] = "resume"
    purge: bool = False  # delete the poster once this one-time display is done

    @model_validator(mode="after")
    def check(self):
        if self.purge and self.mode not in ("now", "once"):
            raise ValueError(
                "Delete-after-showing applies only to a one-time display"
            )
        if self.mode != "now" and not self.start:
            raise ValueError("Start required")
        if any(dt and not 1900 <= dt.year <= 2199 for dt in (self.start, self.end)):
            raise ValueError("Choose a year between 1900 and 2199")
        if self.mode in ("now", "once") and (self.weekdays or self.window_start):
            raise ValueError("Select a repeating schedule for weekday or time windows")
        if self.mode != "interval" and self.interval is not None:
            raise ValueError("Set interval only for an interval schedule")
        if self.mode == "interval" and (
            not self.interval or self.interval < self.duration
        ):
            raise ValueError("Interval must be at least duration")
        if self.mode == "weekly" and not self.weekdays:
            raise ValueError("Select weekdays")
        if (
            bool(self.window_start) != bool(self.window_end)
            or self.window_start
            and self.window_start >= self.window_end
        ):
            raise ValueError("Select an increasing time window")
        return self
