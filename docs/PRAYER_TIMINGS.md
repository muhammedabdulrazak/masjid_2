# Local prayer calendar

The Android engine in `Solar.kt` uses the project's solar equations, date-specific time zone offsets, location, custom Fajr and Isha angles or a fixed Isha interval, Asr school, adjustments and twilight rule. Built-in methods are KERALA_STD, KERALA_MWL, KARACHI, UMM_AL_QURA and ISNA. Twilight options include angle, middle and seventh of night. High-latitude estimates and local religious practice require particular care. A Hijri display offset does not change Azan or Iqamat.

**Get local approval.** Agreement with the existing Python calculations verifies software consistency. It cannot establish the correct timetable for any particular Masjid. Check seasonal boundaries, Friday, Ramadan and leap day with the local authority.

1. Set coordinates as decimal degrees and an IANA time zone, such as `Asia/Kolkata`. Use manual entry if browser location is unavailable. The TV uses its system clock. Automatic Android network time is optional.
2. Setup creates complete draft years for the current year through current year + 9, plus 2027–2036 for the initial period. A 2026 setup therefore has 11 years. The 2027–2036 range has 3,653 dates. Startup and daily checks add missing future years. Existing approvals stay intact.
3. In **Prayer times** choose the year and month to review all daily rows. Adjust a single date by using the same start and end. Select a month or season by range. Split a range at a year boundary. Use a fixed value or minute change. Generating a range again replaces drafts. Review changes before approval. After changing location, method, offsets, Friday Azan or zone explicitly regenerate affected years.
4. Import a full year in CSV, XLSX or version-1 JSON. Start with a yearly JSON export from the phone, or use a sheet with these headers. Use ISO dates and 24-hour local clock times. Include every date exactly once. For a spreadsheet the selected year and configured time zone apply.

```csv
date,fajr,sunrise,dhuhr,asr,maghrib,isha,ishraq,jumuah
```

Ishraq and Jumuah columns are optional. Missing values in absent columns use sunrise + 15 minutes and configured Friday Azan. JSON uses `schema_version`, `year`, `timezone` and `prayer_timings` keyed by date. Validation covers calendar coverage, leap days, sequence and formatting. Use trusted small spreadsheets. The phone parses imported files before submitting rows.

5. Approve a year or all reviewed drafts. Approvals store metadata, a generation timestamp and provenance. The previous approved version is retained for rollback. A draft alone never replaces a published year. Once setup is complete, dates without a published year use automatic calculation. Check the source in the administration dashboard.
6. Set Iqamat independently. Add a minutes-after-Azan or fixed-time rule per prayer. The precedence from highest to lowest is temporary, exact date, Ramadan, season, month, weekday, default. Ramadan and seasons use administrator-selected civil date ranges. Later overlapping rules of equal rank win. Exact duplicates are rejected. Friday uses Jumuah in place of Dhuhr. A fixed time earlier than Azan is considered next day and rejected when more than six hours away. Changes are checked against published dates.

The local year schema and cloud import endpoints serve different workflows. Review and approve any manual transfer on its destination. See also [cloud timing rules](TIMINGS.md).
