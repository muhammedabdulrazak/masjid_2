"""Regenerate the portable v1 request contracts from the server's validators."""

import json
from pathlib import Path
from .schemas import Report, Rule, Config
from .timetables import Timetable


def main():
    root = Path(__file__).resolve().parents[2] / "shared" / "schemas"
    root.mkdir(parents=True, exist_ok=True)
    for name, model in [
        ("timetable", Timetable),
        ("device-report", Report),
        ("schedule", Rule),
        ("masjid", Config),
    ]:
        doc = {
            "$schema": "https://json-schema.org/draft/2020-12/schema",
            **model.model_json_schema(),
        }
        if model is Timetable:
            doc["properties"]["schema_version"]["const"] = 1
            doc["properties"]["prayer_timings"]["propertyNames"] = {"format": "date"}
            doc["properties"]["prayer_timings"]["minProperties"] = 1
            times = doc["properties"]["prayer_timings"]["additionalProperties"]
            times["required"] = ["fajr", "sunrise", "dhuhr", "asr", "maghrib", "isha"]
        (root / (name + "-v1.json")).write_text(
            json.dumps(doc, indent=2) + "\n", encoding="utf8"
        )


if __name__ == "__main__":
    main()
