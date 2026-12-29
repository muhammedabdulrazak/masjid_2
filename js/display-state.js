(function (global) {
  'use strict';
  function phaseAt(t, snapshot) {
    const c = snapshot.config;
    const phases = [];
    for (const e of Object.values(snapshot.days).flatMap((day) => day.events)) {
      const key = { prayerKey: e.key, eventTime: e.azan };
      const end = Math.min(e.azan + c.adhanAlertSeconds, e.iqamat);
      if (t >= e.azan && t < end)
        return { ...key, state: 'ADHAN', progress: (end - t) / (end - e.azan) };
      if (t >= end && t < e.iqamat)
        return { ...key, state: 'IQAMAH', remainingMs: (e.iqamat - t) * 1000 };
      if (t >= e.iqamat && t < e.iqamat + 20)
        return {
          ...key,
          state: 'SAF',
          remainingSec: Math.ceil(e.iqamat + 20 - t),
        };
      if (t >= e.iqamat + 20 && t < e.salah_end)
        phases.unshift({
          ...key,
          state: 'SCREENSAVER',
          progress: (e.salah_end - t) / (60 * c.screensaverMinutes),
        });
      let start = e.salah_end;
      for (const row of c.dhikrList || []) {
        if (!row.enabled || (row.prayer !== 'all' && row.prayer !== e.key))
          continue;
        if (t >= start && t < start + row.seconds)
          phases.push({ ...key, state: 'DHIKR', text: row.text });
        start += row.seconds;
      }
      if (c.dhikr && t >= e.salah_end && t < e.salah_end + c.dhikrSeconds)
        phases.push({ ...key, state: 'DHIKR' });
    }
    return phases[0] || { state: 'NORMAL' };
  }
  function select(phase, eligible) {
    if (phase.state !== 'NORMAL') return null;
    const score = (job) =>
      job.payload.priority +
      (job.content.kind === 'announcement' && job.payload.priority > 10
        ? 400
        : 0) +
      (job.payload.immediate ? 100 : 0) +
      (job.payload.preferPoster && job.content.kind === 'poster' ? 101 : 0);
    return (
      eligible.sort(
        (a, b) =>
          score(b) - score(a) || a.due - b.due || a.id.localeCompare(b.id),
      )[0] || null
    );
  }
  global.DisplayState = { phaseAt, select };
})(globalThis);
