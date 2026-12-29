"""Exercise two separate browser sessions against scripts/dev.py --browser-test."""

import secrets
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from playwright.sync_api import sync_playwright
from sqlalchemy import select

from app.database import Session
from app.models import User, Command, Masjid, PrayerDay
from app.security import hasher

BASE = "http://127.0.0.1:8080"
EMAIL = "browser@example.org"


def main():
    password = secrets.token_urlsafe(24)
    with Session.begin() as db:
        if db.scalar(select(User.id)) or db.scalar(select(Masjid.id)):
            raise RuntimeError("The browser check needs an empty scratch database")
        db.add(User(email=EMAIL, role="SUPER_ADMIN", password=hasher.hash(password)))
    errors = []
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome")
        page = browser.new_page(viewport={"width": 1366, "height": 860})
        tv = browser.new_page(viewport={"width": 900, "height": 1600})
        for tab in (page, tv):
            tab.on("pageerror", lambda e: errors.append(str(e)))
            tab.route("https://**", lambda route: route.abort())
            tab.set_default_timeout(20000)

        def button(name):
            page.get_by_role("button", name=name, exact=True).last.click()

        def goto(key):
            page.goto(BASE + "/admin/#/" + key)
            page.wait_for_timeout(400)

        page.goto(BASE + "/admin/")
        page.fill("[name=email]", EMAIL)
        page.fill("[name=password]", password)
        button("Sign in")
        page.wait_for_selector("h2:has-text('Masjids')")
        goto("register")
        page.fill("[name=name]", "Test Masjid")
        button("Continue")
        page.fill("[name=city]", "Valiyora")
        button("Continue")
        button("Register Masjid")
        page.wait_for_selector('h2:has-text("Add a team member")')
        # Keep the playback check independent of the time at which CI runs it.
        with Session.begin() as db:
            m = db.scalar(select(Masjid))
            day = datetime.now(ZoneInfo(m.config["timezone"]))
            for delta in (-1, 0, 1):
                clock = (day + timedelta(hours=6)).strftime("%H:%M")
                times = {
                    k: clock
                    for k in (
                        "fajr",
                        "dhuhr",
                        "asr",
                        "maghrib",
                        "isha",
                        "jumuah",
                        "ishraq",
                        "sunrise",
                    )
                }
                db.add(
                    PrayerDay(
                        tenant=m.id,
                        day=day.date() + timedelta(days=delta),
                        approved={"source": "manual", "times": times},
                    )
                )
        goto("home")
        page.wait_for_selector(".hero")
        page.set_viewport_size({"width": 390, "height": 844})
        goto("devices")
        tv.goto(BASE + "/tv/?online")
        tv.wait_for_function('document.querySelector(".pair-code")?.innerText.length>4')
        page.fill("[name=code]", tv.locator(".pair-code").inner_text().replace(" ", ""))
        page.fill("[name=name]", "Main hall")
        button("Pair TV")
        tv.wait_for_selector("#access-gate.hidden", state="attached")
        goto("announcement")
        page.fill("[name=title]", "Community event")
        page.fill("textarea", "Join us in the main hall.")
        button("Add to library")
        button("Display now")
        page.fill("[name=duration]", "10")
        button("Send to TV")
        tv.wait_for_selector("#managed-content:not(.hidden)")
        goto("preview")
        page.frame_locator("iframe").get_by_text(
            "Community event", exact=True
        ).wait_for()
        tv.reload()
        tv.wait_for_selector("#managed-content:not(.hidden)")
        tv.wait_for_selector("#managed-content.hidden", state="attached")
        tv.wait_for_timeout(700)
        with Session() as db:
            commands = db.scalars(select(Command)).all()
            assert len(commands) == 1 and commands[0].status == "completed"
        for key in [
            "prayers",
            "calendar",
            "iqamat",
            "settings",
            "poster",
            "themes",
            "users",
            "platform",
            "activity",
        ]:
            goto(key)
            assert page.evaluate("document.documentElement.scrollWidth<=innerWidth"), (
                key
            )
        assert not errors, errors
        browser.close()
        print("Browser pairing, mobile preview, playback and restart checks passed.")


if __name__ == "__main__":
    main()
