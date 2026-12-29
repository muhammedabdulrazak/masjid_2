# Manage the TV from a phone

1. Use a trusted, password-protected personal hotspot. Mobile data can be off when the phone supports it. Join the TV to that network in Android settings. A small private router with no internet can also connect the TV and phone.
2. Open Smart Masjid. On the welcome page select **Connect phone**. For a configured display press OK → **Local administration**, enter the administrator PIN and choose **Continue**. Keep this information private.
3. Scan the TV QR or type the entire displayed `http://` address, including `:8080`, in the phone browser. The IP address can change. The QR contains the address. Enter the eight-digit, single-use code within five minutes and the PIN if already configured. First setup uses the code and creates the PIN in the wizard. Choose **Keep running** on the TV to clear the QR.
4. Confirm the heading **Local administration**. Compare phone time with the displayed TV time. All changes are saved on the TV. Use **Stop local administration** before turning the hotspot off. Each new session requires TV access.

**Private network only.** Local HTTP traffic, including the PIN and backup, is unencrypted. Keep other clients off the hotspot. Never forward this port. If the phone cannot reach its own hotspot clients, use a second phone connected to that hotspot or a private router. See [security](SECURITY.md).

## Everyday changes

- **Dashboard** shows the TV time, today's Azan and Iqamat, next prayer, current display report and storage use. **Preview** recreates the screen using the latest display state. The phone can also request a single image of the app display. This does not stream video.
- **Settings** → Iqamat. Add a rule to the list, then select **Save all settings**. For an existing default use Edit to avoid duplicates. Check the result on the TV. Adjust themes, logo, rotation, ticker, Dhikr and sound in the same area.
- **Prayer times** handles drafts, imports, corrections, approvals and yearly export. [Timing guidance](PRAYER_TIMINGS.md).
- **Library** → choose poster and enter a title. Pick a JPG, PNG or WebP from the gallery. Check the preview and choose **Add to library**. Wait until it appears. The TV saves its own copy. The same section supports QR images, logos, backgrounds and text announcements. An announcement can carry a language, text and size.
- Choose **Display / schedule** on the item. Use **now** with a duration in seconds, or **hold** until stopped. **Return to prayer dashboard** ends active presentations. A future occurrence can still run. For one-off material, temporary removal applies when no other rule needs the item.
- For a single future display choose **once** and a future start. For 30 seconds every ten minutes choose **interval**, duration 30, interval 600 and set the start and optional end. **daily**, **weekly** and **prayer** support calendar and prayer-relative use. Enter time in the Masjid's configured zone. Overnight windows can be split into two rules.
- **Schedules** allows edits, pause/resume and removal. It includes the recent playback history. Prayer phases take priority. Use a higher priority for important content. Interruption options resume the remainder, skip the occurrence or restart from the beginning (reschedule). Missed events default to skip. Catch-up uses only the most recent eligible occurrence within one day.
- **Backup** handles ZIP transfer, change of PIN, address information and cleanup. Keep one trusted copy away from the TV.

If a connection drops while saving, reopen the displayed address and verify the last change before retrying. Use the TV menu to stop and restart administration if the code expires. In cloud mode use the [cloud site](CLOUD_INTEGRATION.md).
