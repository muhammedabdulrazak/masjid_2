/* Managed display and same-origin preview. Local mode leaves the original controller in charge. */
(function (global) {
  'use strict';
  const params = new URLSearchParams(location.search);
  const preview = params.has('preview') && parent !== global;
  const native = !preview && global.tvRequest;
  if (!preview && !params.has('online')) return;
  const $ = (id) => document.getElementById(id);
  const seconds = () => Date.now() / 1000 + offset;
  let snapshot,
    offset = 0,
    wall,
    apply,
    synced,
    socket,
    busy = false,
    retry = false,
    blocked = false;
  let commands = [],
    active = null,
    report = {},
    lastPaint = '',
    lastReport = '',
    lastSave = 0;
  const jobs = new Map(),
    images = new Map();
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  async function api(path, body) {
    if (native) {
      if (path.startsWith('media/')) {
        const res = await fetch('/api/image/' + path.slice(6));
        if (!res.ok) throw Error('Image unavailable');
        return res.blob();
      }
      return native(path, body || {});
    }
    const form = body instanceof FormData;
    const res = await fetch('/api/tv/' + path, {
      method: body ? 'POST' : 'GET',
      cache: 'no-store',
      signal: AbortSignal.timeout(12000),
      headers: {
        'X-Masjid': '1',
        ...(!form && body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: form ? body : JSON.stringify(body),
    });
    if (!res.ok)
      throw Object.assign(new Error('TV request failed'), {
        status: res.status,
      });
    return path.startsWith('media/') ? res.blob() : res.json();
  }

  function gate(title, detail = '', code = '') {
    const el = $('access-gate');
    el.classList.remove('hidden');
    const box = document.createElement('div');
    box.className = 'access-card';
    for (const text of [title, detail, code]) {
      const line = document.createElement('div');
      line.textContent = text;
      line.className =
        text === code
          ? 'pair-code'
          : text === title
            ? 'access-title'
            : 'access-subtitle';
      box.append(line);
    }
    el.replaceChildren(box);
  }

  async function pair() {
    const { code, seconds } = await api('pair', {});
    gate(
      'Connect this TV',
      'In Smart Masjid, open TV devices and enter this code within five minutes.',
      code.slice(0, 4) + ' ' + code.slice(4),
    );
    const until = Date.now() + seconds * 1000;
    while (Date.now() < until) {
      await wait(3000);
      if ((await api('claim', {})).paired) break;
    }
  }

  function connect() {
    if (socket && socket.readyState < 2) return;
    socket = new WebSocket(
      (location.protocol === 'https:' ? 'wss://' : 'ws://') +
        location.host +
        '/api/tv/events',
    );
    socket.onmessage = (e) => {
      const event = JSON.parse(e.data);
      if (
        event.event === 'configuration.updated' &&
        event.version !== snapshot?.version
      )
        sync();
    };
    socket.onclose = () => setTimeout(sync, 2000 + Math.random() * 3000);
  }

  function clock() {
    const parts = Object.fromEntries(
      wall
        .formatToParts(new Date(seconds() * 1000))
        .map((x) => [x.type, x.value]),
    );
    return new Date(
      +parts.year,
      parts.month - 1,
      +parts.day,
      +parts.hour,
      +parts.minute,
      +parts.second,
    );
  }
  const dateKey = (d) =>
    [
      d.getFullYear(),
      String(d.getMonth() + 1).padStart(2, '0'),
      String(d.getDate()).padStart(2, '0'),
    ].join('-');
  function daily(d) {
    const row = snapshot.days[dateKey(d)];
    if (!row) return null;
    const at = (value) => new Date(dateKey(d) + 'T' + value);
    const prayers = {};
    for (const e of row.events) {
      const key = e.key === 'jumuah' ? 'dhuhr' : e.key;
      prayers[key] = {
        adhan: at(row.times[e.key]),
        iqamah: at(e.iq_clock),
        labels: global.PrayerEngine.PRAYER_LABELS[e.key],
      };
    }
    return {
      prayers,
      date: d,
      sunrise: at(row.times.sunrise),
      ishraq: at(row.times.ishraq),
      jumuah: at(row.times.jumuah),
      sunset: at(row.times.maghrib),
    };
  }
  function language() {
    return snapshot.config.language === 'alternate'
      ? Math.floor(seconds() / 5) % 2
        ? 'ml'
        : 'ar-en'
      : snapshot.config.language;
  }
  function configure(data) {
    snapshot = data;
    synced = new Date().toISOString();
    wall = new Intl.DateTimeFormat('en-GB', {
      timeZone: data.config.timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
    const c = data.config;
    const wide = innerWidth > innerHeight;
    const rotation = preview
      ? '0'
      : wide === (c.orientation === 'landscape')
        ? '0'
        : params.get('rotate') === '270'
          ? '270'
          : '90';
    apply({
      ...c,
      masjidName:
        (c.language === 'ml' ? c.malayalam : c.english || c.arabic) || c.name,
      masjidId: data.masjid_id,
      cityLabel: c.city,
      locationBadge: preview
        ? 'PREVIEW'
        : data.conflict
          ? 'VERSION CONFLICT'
          : data.offline
            ? 'CACHED'
            : c.localMode
              ? 'LOCAL'
              : 'LIVE',
      showAyahBanner: !!c.ayahText,
      screenRotation: rotation,
    });
    const stage = $('kiosk-stage');
    if (c.textColor) stage.style.setProperty('--text-primary', c.textColor);
    if (c.fontScale) stage.style.setProperty('--local-font', c.fontScale / 100);
    if (c.localMode) $('weather-widget').style.display = 'none';
    if (c.localMode || native) {
      const bg = c.background && images.get(c.background);
      $('dashboard-root').style.backgroundImage = bg ? 'url(' + bg + ')' : '';
      $('dashboard-root').style.backgroundSize = 'cover';
    }
  }

  function heartbeat() {
    if (!report.state || preview || blocked) return Promise.resolve();
    return api('heartbeat', { ...report, timestamp: new Date().toISOString() });
  }
  const ack = (c, status, error = '') =>
    api('commands/' + c.id, { status, error }).then(() => {
      c.status = status;
    });
  const storeKey = (c) => 'occurrence:' + c.id;
  function persist(c) {
    localStorage.setItem(
      storeKey(c),
      JSON.stringify({
        elapsed: c.elapsed,
        done: c.done,
        error: c.error,
        expires: c.expires,
      }),
    );
  }
  function finish(c, error = '') {
    if (c.done) return;
    c.done = true;
    c.error = error;
    persist(c);
    ack(c, error ? 'failed' : 'completed', error).catch(() => {});
    if (active === c) active = null;
  }
  function run(c, fn) {
    if (jobs.has(c.id)) return;
    jobs.set(
      c.id,
      fn()
        .catch(() => {})
        .finally(() => jobs.delete(c.id)),
    );
  }
  async function execute(c) {
    if (c.status === 'delivered') await ack(c, 'executing');
    if (c.done) return ack(c, c.error ? 'failed' : 'completed', c.error);
    try {
      if (c.action === 'screenshot' && native) {
        await native('cloud.capture', { id: c.id });
      } else if (c.action === 'screenshot') {
        if (!global.kioskCapture) throw new Error('Screenshot unavailable');
        const form = new FormData();
        form.append(
          'file',
          new Blob([await global.kioskCapture.capture()], {
            type: 'image/jpeg',
          }),
          'display.jpg',
        );
        await api('commands/' + c.id + '/screenshot', form);
      }
      if (['stop', 'dashboard'].includes(c.action)) {
        for (const job of commands) {
          if (
            job.action === 'display' &&
            job.due <= seconds() &&
            (c.action === 'dashboard' || job.content.kind === 'announcement')
          )
            finish(job, 'Stopped by administrator');
        }
      }
      if (c.action === 'display') return;
      await heartbeat();
      finish(c);
    } catch (err) {
      finish(c, err.message.slice(0, 200));
    }
  }
  async function loadImage(key, blob) {
    if (!key || images.has(key)) return;
    const img = new Image();
    img.src = URL.createObjectURL(blob || (await api('media/' + key)));
    try {
      await img.decode();
      images.set(key, img.src);
    } catch (err) {
      URL.revokeObjectURL(img.src);
      throw err;
    }
  }
  function logo(id) {
    let el = $('managed-logo');
    if (!id || !images.has(id)) {
      el?.remove();
      return;
    }
    if (!el) {
      el = document.createElement('img');
      el.id = 'managed-logo';
      el.alt = '';
      document.querySelector('.identity-left').prepend(el);
    }
    el.src = images.get(id);
  }
  function clearImages(keys) {
    for (const [key, url] of images) {
      if (!keys.includes(key)) {
        URL.revokeObjectURL(url);
        images.delete(key);
      }
    }
  }

  async function sync() {
    if (busy) {
      retry = true;
      return;
    }
    busy = true;
    try {
      const data = await api('sync');
      if (data.setup || data.invalidClock || data.waiting) {
        blocked = true;
        global.AudioStorage.stopAudio();
        gate(
          data.invalidClock
            ? 'Check Android date and time'
            : data.setup
              ? 'Complete setup'
              : 'Waiting for cloud data',
          'Press OK or Menu for TV settings.',
        );
        return;
      }
      blocked = false;
      offset = data.server - Date.now() / 1000;
      if (!native) connect();
      const old = new Map(commands.map((c) => [c.id, c]));
      commands = data.commands.map((raw) => {
        const prior = old.get(raw.id);
        if (prior) return Object.assign(prior, raw);
        const saved = JSON.parse(localStorage.getItem(storeKey(raw)) || '{}');
        return { ...raw, elapsed: 0, ...saved };
      });
      clearImages([
        data.config.logo,
        data.config.background,
        ...commands.map((c) => c.content?.id),
      ]);
      if (data.config.background)
        await loadImage(data.config.background).catch(() => {});
      configure(data);
      logo(data.config.logo);
      if (data.config.logo)
        loadImage(data.config.logo)
          .then(() => logo(data.config.logo))
          .catch(() => {});
      await Promise.all(
        commands.map(async (c) => {
          if (jobs.has(c.id)) return;
          if (c.status === 'pending') await ack(c, 'delivered');
          if (c.done || c.action !== 'display') {
            run(c, () => execute(c));
            return;
          }
          if (c.content.kind !== 'announcement') {
            try {
              await loadImage(c.content.id);
            } catch {
              finish(c, 'Unable to load image');
              return;
            }
          }
          c.ready = true;
        }),
      );
      await heartbeat();
    } catch (err) {
      if (native && !snapshot)
        gate('Display unavailable', err.message + ' · Press OK for settings');
      else if (err.status === 401 || err.status === 403) {
        blocked = true;
        global.AudioStorage.stopAudio();
        if (snapshot) {
          location.reload();
          return;
        }
        if (err.status === 403)
          gate('TV disabled', 'Contact your Masjid administrator.');
        else
          try {
            await pair();
            retry = true;
          } catch {
            setTimeout(sync, 5000);
          }
      } else if (!snapshot)
        gate('Connecting…', 'Waiting for the Masjid server');
      else $('location-status-badge').textContent = 'OFFLINE';
    } finally {
      busy = false;
      if (retry) {
        retry = false;
        setTimeout(sync, 100);
      }
    }
  }

  function updateCountdown(t) {
    const next = Object.values(snapshot.days)
      .flatMap((day) => day.events)
      .find((e) => e.azan > t);
    let el = $('managed-next');
    if (!el) {
      el = document.createElement('span');
      el.id = 'managed-next';
      document.querySelector('.identity-left').append(el);
    }
    const remaining = next
      ? new Date(Math.ceil(next.azan - t) * 1000).toISOString().slice(11, 19)
      : '';
    const value = next ? next.key.toUpperCase() + ' ' + remaining : '';
    if (el.textContent !== value) el.textContent = value;
  }

  function paint(item, text) {
    const key = JSON.stringify([item, text, images.get(item?.id)]);
    if (lastPaint === key) return;
    lastPaint = key;
    const overlay = $('managed-content');
    overlay.replaceChildren();
    overlay.classList.toggle('hidden', !item && !text);
    if (item && item.kind !== 'announcement') {
      const img = document.createElement('img');
      img.src = images.get(item.id);
      img.alt = item.title;
      img.style.objectFit =
        { stretch: 'fill', center: 'none' }[item.fit] || item.fit;
      overlay.append(img);
    } else if (text || item) {
      const title = document.createElement('h2');
      title.textContent = item?.title || 'Dhikr & Dua';
      const p = document.createElement('p');
      p.textContent = text || item.description;
      overlay.append(title, p);
      if (item?.language) p.lang = item.language;
      p.dir = 'auto';
      let size = Number(item?.size || 5);
      p.style.fontSize = size + 'cqh';
      while (overlay.scrollHeight > overlay.clientHeight && size > 1) {
        size -= 0.25;
        p.style.fontSize = size + 'cqh';
      }
    }
  }

  let previous = 0;
  function evaluate(lang) {
    if (blocked) return { state: 'NORMAL' };
    const t = seconds(),
      phase = global.DisplayState.phaseAt(t, snapshot),
      c = snapshot.config;
    updateCountdown(t);
    let item = null;
    if (preview) {
      if (
        phase.state === 'NORMAL' &&
        snapshot.content &&
        (snapshot.content.kind === 'announcement' ||
          images.has(snapshot.content.id))
      )
        item = snapshot.content;
    } else {
      if (active) {
        active.elapsed += Math.min(1, Math.max(0, t - previous));
        if (active.elapsed >= active.payload.duration) finish(active);
        else if (t - lastSave > 1) {
          persist(active);
          lastSave = t;
        }
      }
      previous = t;
      const eligible = commands.filter(
        (job) =>
          job.action === 'display' &&
          !job.done &&
          job.ready &&
          job.due <= t &&
          job.expires > t,
      );
      const next = global.DisplayState.select(phase, eligible);
      if (active && active !== next) {
        if (active.payload.interruption === 'skip')
          finish(active, 'Interrupted');
        else {
          if (active.payload.interruption === 'reschedule') active.elapsed = 0;
          persist(active);
        }
        active = null;
      }
      if (next) {
        if (next.status === 'delivered') run(next, () => execute(next));
        if (next.status === 'executing') {
          active = next;
          item = next.content;
        }
      } else if (phase.state !== 'NORMAL') {
        for (const job of eligible)
          if (job.payload.interruption === 'skip')
            finish(job, 'Prayer priority');
      }
    }
    paint(item, phase.state === 'DHIKR' ? phase.text || c.dhikr : null);
    report = {
      state: item ? item.kind.toUpperCase() : phase.state,
      content_id: item?.id || null,
      slide: active?.id || null,
      version: snapshot.version,
      orientation: c.orientation,
      synced,
      app: native ? 'Android TV 1.0.0' : '3.0.0',
      theme: c.theme,
      language: lang,
      screenshot: !!global.kioskCapture || !!(native && !c.localMode),
    };
    const signature = report.state + report.slide + report.version;
    if (signature !== lastReport) {
      lastReport = signature;
      heartbeat().catch(() => {});
    }
    return phase;
  }

  function start(onData) {
    apply = onData;
    gate(preview ? 'Loading preview…' : 'Connecting…');
    if (preview) {
      global.addEventListener('message', async (event) => {
        if (
          event.origin !== location.origin ||
          event.source !== parent ||
          event.data?.type !== 'preview'
        )
          return;
        const { data, media, brand, background } = event.data;
        offset = data.server - Date.now() / 1000;
        clearImages([
          data.content?.id,
          data.config.logo,
          data.config.background,
        ]);
        if (background) await loadImage(data.config.background, background);
        if (media) await loadImage(data.content.id, media);
        if (brand) await loadImage(data.config.logo, brand);
        logo(data.config.logo);
        configure(data);
      });
      parent.postMessage({ type: 'ready' }, location.origin);
    } else {
      for (const key of Object.keys(localStorage)) {
        if (
          key.startsWith('occurrence:') &&
          JSON.parse(localStorage.getItem(key)).expires < seconds()
        )
          localStorage.removeItem(key);
      }
      sync();
      if (native) {
        let timer;
        const periodic = async () => {
          clearTimeout(timer);
          await sync();
          clearTimeout(timer);
          // Poll quickly while a poster/QR is actually on screen so a deleted
          // or finished item clears within seconds; fall back to a slow idle
          // poll otherwise to spare the serverless backend.
          const displaying = commands.some(
            (c) => c.action === 'display' && !c.done,
          );
          timer = setTimeout(
            periodic,
            snapshot?.scheduling ? 2000 : displaying ? 6000 : 30000,
          );
        };
        global.refreshMasjid = periodic;
        timer = setTimeout(periodic, 2000);
      } else setInterval(sync, 10000);
      global.addEventListener('online', sync);
    }
  }
  global.MasjidProvider = { start, preview, clock, daily, language, evaluate };
})(window);
