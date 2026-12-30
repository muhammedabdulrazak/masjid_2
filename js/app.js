/**
 * Masjid Prayer Time Dashboard — Main Controller & State Machine
 */
(function (global) {
  'use strict';

  const STORAGE_KEY = 'masjid_kiosk_config_v1';
  const UNLOCK_STORAGE_KEY = 'masjid_kiosk_unlocked_v1';
  const ACCESS_PIN_HASH = 'e3cc1d8a';

  const DEFAULT_CONFIG = {
    masjidName: 'MASJID AHLUL ISLAM',
    masjidId: 'MAI-VLY-01',
    cityLabel: 'VALIYORA, KERALA',
    locationBadge: 'LIVE',
    autoLocation: true,
    latitude: 11.0315,
    longitude: 75.9510,
    timezone: 'auto',
    hijriOffset: 0,
    weatherEnabled: true,
    method: 'KERALA_MWL',
    asrSchool: 'SHAFII',
    iqamahOffsets: {
      fajr: 25,
      dhuhr: 15,
      asr: 15,
      maghrib: 7,
      isha: 15
    },
    adhanAdjustments: {
      fajr: 0,
      dhuhr: 0,
      asr: 0,
      maghrib: 0,
      isha: 0
    },
    adhanOverrides: {
      fajr: '',
      dhuhr: '',
      asr: '',
      maghrib: '',
      isha: ''
    },
    iqamahOverrides: {
      fajr: '',
      dhuhr: '',
      asr: '',
      maghrib: '',
      isha: ''
    },
    manualEnabled: {
      fajr: false,
      dhuhr: false,
      asr: false,
      maghrib: false,
      isha: false
    },
    jumuahTime: '12:45',
    adhanAlertSeconds: 90,
    beepSeconds: 5,
    screensaverMinutes: 12,
    screenRotation: '90',
    theme: 'navy',
    showAyahBanner: false,
    ayahText: '﴿ وَمَن يَتَوَكَّلْ عَلَى اللَّهِ فَهُوَ حَسْبُهُ ﴾',
    tickerText: 'ദയവായി പള്ളിക്കകത്ത് മൊബൈൽ ഫോൺ സൈലന്റ് ആക്കുക  •  Please keep mobile phones silent inside the Masjid  •  الرجاء إغلاق أو صمت الجوال داخل المسجد  •  Keep the Masjid clean and align your Saf before Iqamah.',
    tickers: []
  };

  let config = loadConfig();
  let dailyTimes = null;
  let lastDateKey = '';
  let langMode = 'ar-en'; // 'ar-en' | 'ml'
  let activeState = 'NORMAL';
  let lastAudioPrayerKey = '';
  let weatherState = { temperature: 28, condition: 'Clear', offline: false };
  let weatherTimer = null;

  // Demo simulation state: null when running live clock
  let demoOverride = null;
  let demoFriday = false;

  // Screensaver physics state
  let ssPos = { x: 40, y: 120, vx: 0.7, vy: 0.55, rafId: null, running: false };

  // Cursor auto-hide timer
  let cursorTimer = null;
  let dashboardStarted = false;

  const $ = (id) => document.getElementById(id);
  const provider = global.MasjidProvider;
  const clock = () => provider ? provider.clock() : new Date();

  function hashAccessPin(pin) {
    const input = `masjid-kiosk::${String(pin || '').trim()}`;
    let h = 0x811c9dc5;
    for (let i = 0; i < input.length; i++) {
      h ^= input.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0).toString(16).padStart(8, '0');
  }

  function isAccessUnlocked() {
    try {
      return localStorage.getItem(UNLOCK_STORAGE_KEY) === '1';
    } catch (e) {
      return false;
    }
  }

  function isGateOpen() {
    const gate = $('access-gate');
    return Boolean(gate && !gate.classList.contains('hidden'));
  }

  function unlockDashboard() {
    try {
      localStorage.setItem(UNLOCK_STORAGE_KEY, '1');
    } catch (e) {}
    const gate = $('access-gate');
    const pinInput = $('access-pin-input');
    const errEl = $('access-error');
    if (pinInput) pinInput.value = '';
    if (errEl) errEl.textContent = '';
    if (gate) gate.classList.add('hidden');
    startDashboardRuntime();
  }

  function lockDashboard() {
    try {
      localStorage.removeItem(UNLOCK_STORAGE_KEY);
    } catch (e) {}
    global.AudioStorage.stopAudio();
    toggleSettings(false);
    document.body.classList.remove('cursor-hidden');
    const gate = $('access-gate');
    const pinInput = $('access-pin-input');
    const errEl = $('access-error');
    if (pinInput) pinInput.value = '';
    if (errEl) errEl.textContent = '';
    if (gate) gate.classList.remove('hidden');
    if (pinInput) setTimeout(() => pinInput.focus(), 50);
  }

  function loadConfig() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
      if (!saved) return structuredClone(DEFAULT_CONFIG);
      const merged = {
        ...structuredClone(DEFAULT_CONFIG),
        ...saved,
        iqamahOffsets: { ...DEFAULT_CONFIG.iqamahOffsets, ...(saved.iqamahOffsets || {}) },
        adhanAdjustments: { ...DEFAULT_CONFIG.adhanAdjustments, ...(saved.adhanAdjustments || {}) },
        adhanOverrides: { ...DEFAULT_CONFIG.adhanOverrides, ...(saved.adhanOverrides || {}) },
        iqamahOverrides: { ...DEFAULT_CONFIG.iqamahOverrides, ...(saved.iqamahOverrides || {}) },
        manualEnabled: { ...DEFAULT_CONFIG.manualEnabled, ...(saved.manualEnabled || {}) }
      };
      // Migrate legacy saved overrides without explicit manualEnabled flags
      if (!saved.manualEnabled) {
        for (const k of global.PrayerEngine.PRAYER_KEYS) {
          if (merged.adhanOverrides[k] || merged.iqamahOverrides[k]) {
            merged.manualEnabled[k] = true;
          }
        }
      }
      return merged;
    } catch (e) {
      return structuredClone(DEFAULT_CONFIG);
    }
  }

  function saveConfig() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
    } catch (e) {}
  }

  function renderLocationTimesPreview() {
    if (provider) return;
    const box = $('location-times-preview');
    if (!box || !dailyTimes) return;
    const fmt = global.PrayerEngine.formatTime12h;
    const parts = global.PrayerEngine.PRAYER_KEYS.map((k) => {
      const p = dailyTimes.prayers[k];
      const tag = (p.isManualAdhan || p.isManualIqamah) ? '*' : '';
      return `<strong>${p.labels.en}${tag}:</strong> ${fmt(p.adhan).hhmm} / ${fmt(p.iqamah).hhmm}`;
    });
    box.innerHTML = `<div style="color:#7DD3FC;font-weight:700;margin-bottom:2px;"></div><div>${parts.join(' &nbsp;•&nbsp; ')}</div>`;
    box.firstElementChild.textContent = `Calculated Adhan / Iqamah for ${(config.cityLabel || '').toUpperCase()} (${config.timezone})`;
  }

  function recalculatePrayerTimes(now) {
    const d = now || new Date();
    lastDateKey = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
    dailyTimes = provider?.daily(d) || global.PrayerEngine.calculateDailyTimes(d, config);
    renderPrayerTable();
    applyBilingualLabels(d);
    renderDates(d);
    renderFooterTimes();
    renderLocationTimesPreview();
  }

  function renderHeaderIdentity() {
    $('masjid-name-display').textContent = (config.masjidName || 'MASJID AHLUL ISLAM').toUpperCase();
    $('location-city-display').textContent = (config.cityLabel || 'VALIYORA, KERALA').toUpperCase();
    $('location-status-badge').textContent = config.locationBadge || 'LIVE';
    const badgeEl = $('masjid-id-badge');
    if (badgeEl) badgeEl.textContent = `ID: ${config.masjidId || 'MAI-VLY-01'}`;
  }

  function renderTicker() {
    const list = Array.isArray(config.tickers)
      ? config.tickers.filter((t) => t && t.enabled && t.text && t.text.trim())
      : [];
    const text = list.length
      ? list.map((t) => t.text.trim()).join('   \u2726   ')
      : config.tickerText?.trim() || DEFAULT_CONFIG.tickerText;
    $('ticker-text-1').textContent = text;
    $('ticker-text-2').textContent = text;
  }

  function isFridayActive() {
    return demoFriday || Boolean(dailyTimes && dailyTimes.date && dailyTimes.date.getDay() === 5);
  }

  function renderPrayerTable() {
    if (!dailyTimes) return;
    const isFriday = isFridayActive();
    for (const key of global.PrayerEngine.PRAYER_KEYS) {
      const p = dailyTimes.prayers[key];
      const adhanEl = document.querySelector(`[data-adhan="${key}"]`);
      const iqamahEl = document.querySelector(`[data-iqamah="${key}"]`);
      if (key === 'dhuhr' && isFriday && !provider) {
        if (adhanEl) adhanEl.textContent = global.PrayerEngine.formatTime12h(dailyTimes.jumuah).full;
        if (iqamahEl) iqamahEl.textContent = '--:--';
      } else {
        if (adhanEl) adhanEl.textContent = global.PrayerEngine.formatTime12h(p.adhan).full;
        if (iqamahEl) iqamahEl.textContent = global.PrayerEngine.formatTime12h(p.iqamah).full;
      }
    }
  }

  function renderFooterTimes() {
    if (!dailyTimes) return;
    $('time-sunrise').textContent = global.PrayerEngine.formatTime12h(dailyTimes.sunrise).full;
    $('time-ishraq').textContent = global.PrayerEngine.formatTime12h(dailyTimes.ishraq).full;
    $('time-jumuah').textContent = global.PrayerEngine.formatTime12h(dailyTimes.jumuah).full;
  }

  function renderDates(now) {
    const weekday = global.PrayerEngine.getWeekdayLabels(now);
    const hijri = global.PrayerEngine.getHijriDate(now, config.hijriOffset);
    const greg = global.PrayerEngine.getGregorianDate(now);

    $('date-weekday-text').textContent = langMode === 'ml' ? weekday.ml : weekday.en;
    $('date-weekday-text').classList.toggle('lang-ml', langMode === 'ml');
    $('date-hijri-text').textContent = hijri.en.toUpperCase();
    $('date-gregorian-text').textContent = greg;
  }

  function applyBilingualLabels(now) {
    const isMl = langMode === 'ml';
    const labels = global.PrayerEngine.PRAYER_LABELS;
    const weekday = global.PrayerEngine.getWeekdayLabels(now || new Date());

    $('date-weekday-text').textContent = isMl ? weekday.ml : weekday.en;
    $('date-weekday-text').classList.toggle('lang-ml', isMl);

    $('col-prayer-label').textContent = isMl ? 'നമസ്കാരം' : 'الصلاة / PRAYER';
    $('col-adhan-label').textContent = isMl ? 'ബാങ്ക്' : 'الأذان / ADHAN';
    $('col-iqamah-label').textContent = isMl ? 'ഇഖാമത്ത്' : 'الإقامة / IQAMAH';

    $('col-prayer-label').classList.toggle('lang-ml', isMl);
    $('col-adhan-label').classList.toggle('lang-ml', isMl);
    $('col-iqamah-label').classList.toggle('lang-ml', isMl);

    const isFriday = isFridayActive() || (now ? now.getDay() === 5 : false);
    for (const key of global.PrayerEngine.PRAYER_KEYS) {
      const labelKey = (key === 'dhuhr' && isFriday) ? 'jumuah' : key;
      const nameEl = document.querySelector(`[data-prayer-name="${key}"]`);
      const subEl = document.querySelector(`[data-prayer-sub="${key}"]`);
      if (nameEl) {
        nameEl.textContent = isMl ? labels[labelKey].ml : labels[labelKey].ar;
        nameEl.classList.toggle('lang-ml', isMl);
        nameEl.classList.toggle('lang-ar', !isMl);
      }
      if (subEl) {
        subEl.textContent = labels[labelKey].en;
      }
    }

    $('label-sunrise').textContent = isMl ? labels.sunrise.ml : `${labels.sunrise.ar} • ${labels.sunrise.en}`;
    $('label-ishraq').textContent = isMl ? labels.ishraq.ml : `${labels.ishraq.ar} • ${labels.ishraq.en}`;
    $('label-jumuah').textContent = isMl ? labels.jumuah.ml : `${labels.jumuah.ar} • ${labels.jumuah.en}`;

    $('label-sunrise').classList.toggle('lang-ml', isMl);
    $('label-ishraq').classList.toggle('lang-ml', isMl);
    $('label-jumuah').classList.toggle('lang-ml', isMl);
  }

  function startBilingualAlternator() {
    applyBilingualLabels(clock());
    setInterval(() => {
      if (provider && config.language !== 'alternate') return;
      const root = $('dashboard-root');
      root.classList.add('bilingual-fading');
      setTimeout(() => {
        langMode = provider ? provider.language() : (langMode === 'ar-en' ? 'ml' : 'ar-en');
        applyBilingualLabels(clock());
        root.classList.remove('bilingual-fading');
      }, 360);
    }, 5000);
  }

  function updateWeatherUI(now) {
    const tempEl = $('weather-temp');
    const condEl = $('weather-cond');
    const iconWrap = $('weather-sky-icon');

    if (!config.weatherEnabled) {
      tempEl.textContent = '--°C';
      condEl.textContent = 'Sync Off';
    } else {
      tempEl.textContent = weatherState.temperature != null ? `${weatherState.temperature}°C` : '--°C';
      condEl.textContent = weatherState.offline ? `${weatherState.condition} (Cached)` : weatherState.condition;
    }

    // Automatic sky transition: Crescent moon + stars before Sunrise (or after Maghrib/Sunset), Sun + clouds after Sunrise
    let isDaytime = true;
    if (dailyTimes) {
      const t = now.getTime();
      isDaytime = t >= dailyTimes.sunrise.getTime() && t < dailyTimes.sunset.getTime();
    } else {
      const h = now.getHours();
      isDaytime = h >= 6 && h < 18;
    }

    iconWrap.classList.toggle('is-day', isDaytime);
    iconWrap.classList.toggle('is-night', !isDaytime);
  }

  async function syncWeather() {
    if (!config.weatherEnabled) {
      updateWeatherUI(new Date());
      return;
    }
    weatherState = await global.LocationWeather.fetchWeather(config.latitude, config.longitude);
    updateWeatherUI(new Date());
  }

  function scheduleWeatherSync() {
    if (weatherTimer) clearInterval(weatherTimer);
    syncWeather();
    weatherTimer = setInterval(syncWeather, 15 * 60 * 1000);
  }

  function updatePinMapLink() {
    const link = $('pin-map-link');
    if (!link) return;
    const lat = Number(config.latitude || 11.0315).toFixed(6);
    const lon = Number(config.longitude || 75.9510).toFixed(6);
    link.href = `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=17/${lat}/${lon}`;
    link.textContent = `View Pin on Map (${lat}, ${lon}) ↗`;
  }

  async function runAutoLocation(preferGps = true, userTriggered = false) {
    const feedback = $('geo-feedback');
    if (userTriggered && feedback) feedback.textContent = 'Detecting pinpoint location via GPS / IP...';

    const loc = await global.LocationWeather.detectLocation(preferGps);
    if (loc) {
      config.latitude = loc.latitude;
      config.longitude = loc.longitude;
      config.cityLabel = loc.cityLabel;
      config.locationBadge = loc.badge;
      if (loc.timezone) config.timezone = loc.timezone;
      saveConfig();
      renderHeaderIdentity();
      recalculatePrayerTimes(new Date());
      syncWeather();
      syncFormFromConfig();
      if (feedback) {
        const acc = loc.accuracy ? ` (±${loc.accuracy}m)` : '';
        feedback.textContent = `Updated via ${loc.badge}${acc}: ${loc.cityLabel} (${loc.latitude}, ${loc.longitude})`;
      }
    } else if (userTriggered && feedback) {
      feedback.textContent = 'Unable to detect live GPS/IP (offline or permission denied). Using saved coordinates.';
    }
  }

  /**
   * Determine upcoming prayer key in NORMAL state for #FFD700 highlighting.
   */
  function updateUpcomingHighlight(nowMs) {
    if (!dailyTimes) return;
    const isFriday = isFridayActive();
    const adhanMs = Math.max(10, Number(config.adhanAlertSeconds || 90)) * 1000;
    let nextKey = null;
    for (const key of global.PrayerEngine.PRAYER_KEYS) {
      const p = dailyTimes.prayers[key];
      const endMs = (key === 'dhuhr' && isFriday && !provider)
        ? dailyTimes.jumuah.getTime() + adhanMs
        : p.iqamah.getTime();
      if (nowMs < endMs) {
        nextKey = key;
        break;
      }
    }
    if (!nextKey) nextKey = 'fajr'; // After Isha, Fajr of next day is upcoming

    document.querySelectorAll('.prayer-row').forEach((row) => {
      row.classList.toggle('is-upcoming', row.dataset.prayer === nextKey);
    });
  }

  /**
   * Determine automated prayer state machine phase from live clock or active demo simulation.
   */
  function evaluateStateMachine(now) {
    const nowMs = now.getTime();
    const adhanMs = Math.max(10, Number(config.adhanAlertSeconds || 90)) * 1000;
    const safMs = 20 * 1000;
    const ssMs = Math.max(1, Number(config.screensaverMinutes || 12)) * 60 * 1000;

    if (demoOverride) {
      const elapsed = nowMs - demoOverride.startedAt;
      const key = demoOverride.prayerKey;

      if (demoOverride.mode === 'ADHAN') {
        const dur = adhanMs;
        if (elapsed >= dur) {
          demoOverride = null;
        } else {
          return { state: 'ADHAN', prayerKey: key, progress: 1 - elapsed / dur };
        }
      } else if (demoOverride.mode === 'IQAMAH_MINS') {
        const total = 27 * 60 * 1000;
        const rem = Math.max(1000, total - elapsed);
        return { state: 'IQAMAH', prayerKey: key, remainingMs: rem };
      } else if (demoOverride.mode === 'IQAMAH_SECS') {
        const total = 60 * 1000;
        const rem = total - elapsed;
        if (rem <= 0) {
          demoOverride = { mode: 'SAF', prayerKey: key, startedAt: nowMs };
        } else {
          return { state: 'IQAMAH', prayerKey: key, remainingMs: rem };
        }
      } else if (demoOverride.mode === 'SAF') {
        if (elapsed >= safMs) {
          demoOverride = { mode: 'SCREENSAVER', prayerKey: key, startedAt: nowMs };
        } else {
          return { state: 'SAF', prayerKey: key, remainingSec: Math.ceil((safMs - elapsed) / 1000) };
        }
      } else if (demoOverride.mode === 'SCREENSAVER') {
        if (elapsed >= ssMs) {
          demoOverride = null;
        } else {
          return { state: 'SCREENSAVER', prayerKey: key, progress: 1 - elapsed / ssMs };
        }
      }
    }

    if (!dailyTimes) return { state: 'NORMAL' };

    const isFriday = isFridayActive();
    for (const key of global.PrayerEngine.PRAYER_KEYS) {
      if (key === 'dhuhr' && isFriday) {
        const adhanStart = dailyTimes.jumuah.getTime();
        const adhanEnd = adhanStart + adhanMs;
        if (nowMs >= adhanStart && nowMs < adhanEnd) {
          return {
            state: 'ADHAN',
            prayerKey: 'jumuah',
            progress: 1 - (nowMs - adhanStart) / adhanMs
          };
        }
        continue;
      }

      const p = dailyTimes.prayers[key];
      const adhanStart = p.adhan.getTime();
      const iqamahStart = p.iqamah.getTime();
      const adhanEnd = Math.min(adhanStart + adhanMs, iqamahStart);
      const safEnd = iqamahStart + safMs;
      const ssEnd = safEnd + ssMs;

      if (nowMs >= adhanStart && nowMs < adhanEnd) {
        return {
          state: 'ADHAN',
          prayerKey: key,
          progress: 1 - (nowMs - adhanStart) / (adhanEnd - adhanStart)
        };
      }
      if (nowMs >= adhanEnd && nowMs < iqamahStart) {
        return {
          state: 'IQAMAH',
          prayerKey: key,
          remainingMs: iqamahStart - nowMs
        };
      }
      if (nowMs >= iqamahStart && nowMs < safEnd) {
        return {
          state: 'SAF',
          prayerKey: key,
          remainingSec: Math.ceil((safEnd - nowMs) / 1000)
        };
      }
      if (nowMs >= safEnd && nowMs < ssEnd) {
        return {
          state: 'SCREENSAVER',
          prayerKey: key,
          progress: 1 - (nowMs - safEnd) / ssMs
        };
      }
    }

    return { state: 'NORMAL' };
  }

  function renderState(evalRes) {
    const labels = global.PrayerEngine.PRAYER_LABELS;
    const prevState = activeState;
    activeState = evalRes.state;
    $('dashboard-root').classList.toggle('has-iqamah-countdown', evalRes.state === 'IQAMAH');

    const overlayAdhan = $('overlay-adhan');
    const overlaySaf = $('overlay-saf');
    const overlaySs = $('overlay-screensaver');
    const diamondWrap = $('iqamah-countdown-badge');

    // Toggle Demo pill
    $('demo-mode-pill').classList.toggle('hidden', !demoOverride && !demoFriday);

    if (evalRes.state === 'ADHAN') {
      const lbl = labels[evalRes.prayerKey];
      $('adhan-ar-text').textContent = `وقت أذان صلاة ${lbl.ar}`;
      $('adhan-ml-text').textContent = `${lbl.ml} ബാങ്കിന്റെ സമയം`;
      $('adhan-sub-text').textContent = `${lbl.en} ADHAN`;
      $('adhan-progress-fill').style.height = `${Math.max(0, Math.min(100, evalRes.progress * 100))}%`;

      overlayAdhan.classList.remove('hidden');
      overlaySaf.classList.add('hidden');
      overlaySs.classList.add('hidden');
      diamondWrap.classList.add('hidden');
      stopScreensaverBounce();

      const triggerToken = `${evalRes.prayerKey}-${demoOverride ? 'demo' : lastDateKey}`;
      if (prevState !== 'ADHAN' || lastAudioPrayerKey !== triggerToken) {
        lastAudioPrayerKey = triggerToken;
        if (global.tvRequest && !provider.preview) global.localAlert('azan',evalRes,config);
        else if (!provider || (config.beep && !provider.preview)) global.AudioStorage.playAzanCue(config.volume, config.beepSeconds);
      }
      return;
    }

    if (prevState === 'ADHAN') {
      global.AudioStorage.stopAudio();
    }

    if (evalRes.state === 'IQAMAH') {
      const lbl = labels[evalRes.prayerKey];
      const totalSecs = Math.max(1, Math.ceil(evalRes.remainingMs / 1000));
      const isFinalMinute = totalSecs <= 60;

      $('iqamah-badge-prayer').textContent = lbl.en;
      if (isFinalMinute) {
        $('iqamah-badge-value').textContent = String(totalSecs);
        $('iqamah-badge-unit').textContent = totalSecs === 1 ? 'SEC' : 'SECS';
      } else {
        const mins = Math.ceil(totalSecs / 60);
        $('iqamah-badge-value').textContent = String(mins);
        $('iqamah-badge-unit').textContent = mins === 1 ? 'MIN' : 'MINS';
      }

      diamondWrap.classList.toggle('is-final-minute', isFinalMinute);
      diamondWrap.classList.remove('hidden');
      overlayAdhan.classList.add('hidden');
      overlaySaf.classList.add('hidden');
      overlaySs.classList.add('hidden');
      stopScreensaverBounce();
      return;
    }

    if (evalRes.state === 'SAF') {
      if (global.tvRequest && !provider.preview && prevState !== 'SAF') global.localAlert('iqamat',evalRes,config);
      const lbl = labels[evalRes.prayerKey];
      $('saf-header-text').textContent = `${lbl.ml} നമസ്കാരം | صلاة ${lbl.ar}`;
      $('saf-countdown-pill').textContent = `${evalRes.remainingSec}s`;

      overlaySaf.classList.remove('hidden');
      overlayAdhan.classList.add('hidden');
      overlaySs.classList.add('hidden');
      diamondWrap.classList.add('hidden');
      stopScreensaverBounce();
      return;
    }

    if (evalRes.state === 'SCREENSAVER') {
      const lbl = labels[evalRes.prayerKey];
      $('screensaver-title').textContent = `${lbl.ml} നമസ്കാരം | صلاة ${lbl.ar}`;
      $('screensaver-progress-fill').style.width = `${Math.max(0, Math.min(100, evalRes.progress * 100))}%`;

      overlaySs.classList.remove('hidden');
      overlayAdhan.classList.add('hidden');
      overlaySaf.classList.add('hidden');
      diamondWrap.classList.add('hidden');
      startScreensaverBounce();
      return;
    }

    // NORMAL
    overlayAdhan.classList.add('hidden');
    overlaySaf.classList.add('hidden');
    overlaySs.classList.add('hidden');
    diamondWrap.classList.add('hidden');
    stopScreensaverBounce();
  }

  function startScreensaverBounce() {
    if (ssPos.running) return;
    ssPos.running = true;
    const step = () => {
      if (!ssPos.running) return;
      const container = $('overlay-screensaver');
      const floater = $('screensaver-floater');
      const maxX = Math.max(20, container.clientWidth - floater.offsetWidth - 10);
      const maxY = Math.max(20, container.clientHeight - floater.offsetHeight - 20);

      ssPos.x += ssPos.vx;
      ssPos.y += ssPos.vy;

      if (ssPos.x <= 10) { ssPos.x = 10; ssPos.vx = Math.abs(ssPos.vx); }
      if (ssPos.x >= maxX) { ssPos.x = maxX; ssPos.vx = -Math.abs(ssPos.vx); }
      if (ssPos.y <= 10) { ssPos.y = 10; ssPos.vy = Math.abs(ssPos.vy); }
      if (ssPos.y >= maxY) { ssPos.y = maxY; ssPos.vy = -Math.abs(ssPos.vy); }

      floater.style.transform = `translate3d(${ssPos.x.toFixed(1)}px, ${ssPos.y.toFixed(1)}px, 0)`;
      ssPos.rafId = requestAnimationFrame(step);
    };
    ssPos.rafId = requestAnimationFrame(step);
  }

  function stopScreensaverBounce() {
    ssPos.running = false;
    if (ssPos.rafId) {
      cancelAnimationFrame(ssPos.rafId);
      ssPos.rafId = null;
    }
  }

  function tickClock() {
    const now = clock();
    const dateKey = `${now.getFullYear()}-${now.getMonth()}-${now.getDate()}`;
    if (dateKey !== lastDateKey) {
      recalculatePrayerTimes(now);
    }

    const formatted = global.PrayerEngine.formatTime12h(now);
    $('clock-hm').textContent = formatted.hhmm;
    $('clock-ss').textContent = String(now.getSeconds()).padStart(2, '0');
    $('clock-ampm').textContent = formatted.ampm;

    updateUpcomingHighlight(now.getTime());
    updateWeatherUI(now);

    const evalRes = provider?.evaluate(langMode) || evaluateStateMachine(now);
    renderState(evalRes);
  }

  // =========================================================
  // ADMIN SETTINGS DRAWER & DEMO TESTER
  // =========================================================
  function enableManualForPrayer(key, enabled) {
    config.manualEnabled[key] = Boolean(enabled);
    if (enabled && dailyTimes && dailyTimes.prayers[key]) {
      const p = dailyTimes.prayers[key];
      config.adhanOverrides[key] = global.PrayerEngine.formatTime24h(p.autoAdhan);
      config.iqamahOverrides[key] = global.PrayerEngine.formatTime24h(p.autoIqamah);
    }
  }

  function syncManualAllCheckbox() {
    const allChk = $('cfg-manual-all');
    if (allChk) {
      allChk.checked = global.PrayerEngine.PRAYER_KEYS.every((k) => Boolean(config.manualEnabled[k]));
    }
  }

  function buildOverrideRows() {
    const container = $('override-rows-container');
    container.innerHTML = '';
    for (const key of global.PrayerEngine.PRAYER_KEYS) {
      const lbl = global.PrayerEngine.PRAYER_LABELS[key];
      const isManual = Boolean(config.manualEnabled[key]);
      const p = dailyTimes && dailyTimes.prayers[key];
      const adhanVal = isManual
        ? (config.adhanOverrides[key] || (p ? global.PrayerEngine.formatTime24h(p.autoAdhan) : ''))
        : (p ? global.PrayerEngine.formatTime24h(p.autoAdhan) : '');
      const iqamahVal = isManual
        ? (config.iqamahOverrides[key] || (p ? global.PrayerEngine.formatTime24h(p.autoIqamah) : ''))
        : (p ? global.PrayerEngine.formatTime24h(p.autoIqamah) : '');
      const iqamahOffsetDisplay = isManual && p
        ? Math.round((p.iqamah.getTime() - p.adhan.getTime()) / 60000)
        : (config.iqamahOffsets[key] ?? 15);

      const row = document.createElement('div');
      row.className = 'override-row';
      row.innerHTML = `
        <span>${lbl.en}</span>
        <label class="switch" title="Toggle manual Adhan &amp; Iqamah for ${lbl.en}">
          <input type="checkbox" data-manual-toggle="${key}" ${isManual ? 'checked' : ''} />
          <span class="slider"></span>
        </label>
        <input type="number" min="0" max="120" data-offset-key="${key}" value="${iqamahOffsetDisplay}" title="Iqamah duration after Adhan (mins)" />
        <input type="time" data-adhan-ovr="${key}" value="${adhanVal}" ${isManual ? '' : 'disabled'} />
        <input type="time" data-iqamah-ovr="${key}" value="${iqamahVal}" ${isManual ? '' : 'disabled'} />
      `;
      container.appendChild(row);
    }

    syncManualAllCheckbox();

    container.querySelectorAll('input').forEach((inp) => {
      inp.addEventListener('change', () => {
        if (inp.dataset.manualToggle) {
          enableManualForPrayer(inp.dataset.manualToggle, inp.checked);
          saveConfig();
          recalculatePrayerTimes(new Date());
          buildOverrideRows();
          return;
        }
        if (inp.dataset.offsetKey) {
          const key = inp.dataset.offsetKey;
          const mins = Math.max(0, Math.min(120, Number(inp.value) || 0));
          if (config.manualEnabled[key] && dailyTimes && dailyTimes.prayers[key]) {
            const p = dailyTimes.prayers[key];
            const newIqamah = new Date(p.adhan.getTime() + mins * 60000);
            config.iqamahOverrides[key] = global.PrayerEngine.formatTime24h(newIqamah);
          } else {
            config.iqamahOffsets[key] = mins;
          }
        } else if (inp.dataset.adhanOvr) {
          const key = inp.dataset.adhanOvr;
          const oldP = dailyTimes && dailyTimes.prayers[key];
          const durMs = oldP ? (oldP.iqamah.getTime() - oldP.adhan.getTime()) : ((config.iqamahOffsets[key] ?? 15) * 60000);
          config.adhanOverrides[key] = inp.value;
          const m = (inp.value || '').match(/^(\d{1,2}):(\d{2})$/);
          if (m && oldP) {
            const d = oldP.adhan;
            const newAdhan = new Date(d.getFullYear(), d.getMonth(), d.getDate(), parseInt(m[1], 10), parseInt(m[2], 10), 0, 0);
            const newIqamah = new Date(newAdhan.getTime() + durMs);
            config.iqamahOverrides[key] = global.PrayerEngine.formatTime24h(newIqamah);
          }
        } else if (inp.dataset.iqamahOvr) {
          const key = inp.dataset.iqamahOvr;
          config.iqamahOverrides[key] = inp.value;
        }
        saveConfig();
        recalculatePrayerTimes(new Date());
        buildOverrideRows();
      });
    });
  }

  function populatePresets() {
    const select = $('cfg-city-preset');
    global.LocationWeather.CITY_PRESETS.forEach((city) => {
      const opt = document.createElement('option');
      opt.value = city.id;
      opt.textContent = city.name;
      select.appendChild(opt);
    });
  }

  function applyRotation() {
    const stage = $('kiosk-stage');
    if (!stage) return;
    const rot = String(config.screenRotation || '90');
    stage.classList.remove('rotate-0', 'rotate-90', 'rotate-180', 'rotate-270');
    stage.classList.add(`rotate-${['0', '90', '180', '270'].includes(rot) ? rot : '90'}`);
  }

  function cycleRotation() {
    const order = ['90', '270', '0', '180'];
    const cur = String(config.screenRotation || '90');
    const next = order[(order.indexOf(cur) + 1) % order.length];
    config.screenRotation = next;
    saveConfig();
    applyRotation();
    const sel = $('cfg-screen-rotation');
    if (sel) sel.value = next;
  }

  const THEMES = ['navy', 'slate', 'crimson', 'emerald', 'heritage', 'mihrab'];

  function applyTheme() {
    const themeId = THEMES.includes(config.theme) ? config.theme : 'navy';
    const stage = $('kiosk-stage');
    if (stage) {
      if (themeId === 'navy') {
        stage.removeAttribute('data-theme');
      } else {
        stage.setAttribute('data-theme', themeId);
      }
    }
    document.querySelectorAll('.theme-card-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.themeId === themeId);
    });
  }

  function cycleTheme() {
    const cur = THEMES.includes(config.theme) ? config.theme : 'navy';
    const next = THEMES[(THEMES.indexOf(cur) + 1) % THEMES.length];
    config.theme = next;
    saveConfig();
    applyTheme();
  }

  function renderAyahBanner() {
    const banner = $('ayah-banner');
    if (!banner) return;
    banner.textContent = config.ayahText || DEFAULT_CONFIG.ayahText;
    banner.classList.toggle('hidden', !config.showAyahBanner);
  }

  function syncFormFromConfig() {
    $('cfg-screen-rotation').value = String(config.screenRotation || '90');
    $('cfg-show-ayah').checked = Boolean(config.showAyahBanner);
    $('cfg-ayah-text').value = config.ayahText || DEFAULT_CONFIG.ayahText;
    const friToggle = $('demo-friday-toggle');
    if (friToggle) friToggle.checked = demoFriday;
    applyTheme();
    $('cfg-masjid-name').value = config.masjidName;
    $('cfg-masjid-id').value = config.masjidId;
    $('cfg-city-label').value = config.cityLabel;
    $('cfg-latitude').value = config.latitude;
    $('cfg-longitude').value = config.longitude;
    updatePinMapLink();
    $('cfg-timezone').value = config.timezone;
    $('cfg-hijri-offset').value = String(config.hijriOffset);
    $('cfg-weather-enabled').checked = Boolean(config.weatherEnabled);
    $('cfg-method').value = config.method;
    $('cfg-asr-school').value = config.asrSchool;
    $('cfg-jumuah-time').value = config.jumuahTime;
    $('cfg-adhan-duration').value = config.adhanAlertSeconds;
    $('cfg-screensaver-mins').value = config.screensaverMinutes;
    $('cfg-beep-seconds').value = config.beepSeconds ?? 5;
    $('cfg-ticker-text').value = config.tickerText;
    buildOverrideRows();
  }

  async function refreshAudioStatusLabel() {
    const rec = await global.AudioStorage.getCustomAudio();
    $('audio-status-label').textContent = rec
      ? `Custom Audio Loaded: ${rec.name} (${Math.round(rec.size / 1024)} KB)`
      : 'Using: Beep cue for the imam';
  }

  function populateKioskSnippets() {
    const pkgSnippet = `{
  "name": "masjid-prayer-kiosk",
  "version": "2.4.0",
  "description": "9:16 Portrait Digital Masjid Prayer Time Dashboard Kiosk",
  "main": "electron/main.js",
  "scripts": {
    "start": "electron ."
  },
  "devDependencies": {
    "electron": "^32.0.0"
  }
}`;

    const mainSnippet = `const { app, BrowserWindow, powerSaveBlocker } = require('electron');
const path = require('path');

let mainWindow = null;
let blockerId = null;

function createKioskWindow() {
  mainWindow = new BrowserWindow({
    fullscreen: true,
    kiosk: true,
    frame: false,
    alwaysOnTop: true,
    autoHideMenuBar: true,
    backgroundColor: '#050D1A',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  mainWindow.setAlwaysOnTop(true, 'screen-saver');
  mainWindow.loadFile(path.join(__dirname, '..', 'index.html'));

  // Hide cursor on dashboard when idle
  mainWindow.webContents.on('did-finish-load', () => {
    mainWindow.webContents.insertCSS('body { cursor: none; }');
  });

  mainWindow.on('closed', () => { mainWindow = null; });
}

app.whenReady().then(() => {
  // Prevent Windows display sleep / screensaver
  blockerId = powerSaveBlocker.start('prevent-display-sleep');

  // Auto-launch on Windows login (packaged builds)
  if (process.platform === 'win32' && app.isPackaged) {
    app.setLoginItemSettings({ openAtLogin: true });
  }

  createKioskWindow();
});

app.on('will-quit', () => {
  if (blockerId !== null && powerSaveBlocker.isStarted(blockerId)) {
    powerSaveBlocker.stop(blockerId);
  }
});`;

    $('kiosk-code-pkg').textContent = pkgSnippet;
    $('kiosk-code-main').textContent = mainSnippet;
  }

  function toggleSettings(forceOpen) {
    const drawer = $('settings-drawer');
    const shouldOpen = typeof forceOpen === 'boolean' ? forceOpen : drawer.classList.contains('hidden');
    drawer.classList.toggle('hidden', !shouldOpen);
    if (shouldOpen) {
      document.body.classList.remove('cursor-hidden');
      syncFormFromConfig();
      refreshAudioStatusLabel();
    }
  }

  function triggerDemo(mode) {
    const prayerKey = $('demo-prayer-select').value || 'fajr';
    if (mode === 'NORMAL') {
      demoOverride = null;
      demoFriday = false;
      const friToggle = $('demo-friday-toggle');
      if (friToggle) friToggle.checked = false;
      renderPrayerTable();
      applyBilingualLabels(new Date());
      global.AudioStorage.stopAudio();
      $('demo-active-status').textContent = 'Current Mode: LIVE SYSTEM CLOCK';
    } else {
      demoOverride = { mode, prayerKey, startedAt: Date.now() };
      $('demo-active-status').textContent = `Active Demo Simulation: ${mode} (${prayerKey.toUpperCase()})`;
    }
    tickClock();
  }

  function bindEvents() {
    $('masjid-trigger-btn').addEventListener('click', () => toggleSettings(true));
    $('close-settings-btn').addEventListener('click', () => toggleSettings(false));
    $('btn-save-close').addEventListener('click', () => toggleSettings(false));
    $('demo-mode-pill').addEventListener('click', () => triggerDemo('NORMAL'));

    // One-Time Activation Lock Gate
    const gateForm = $('access-gate-form');
    const pinInput = $('access-pin-input');
    const accessErr = $('access-error');
    const accessCard = gateForm;
    if (gateForm && pinInput) {
      $('access-keypad')?.querySelectorAll('.key-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          const k = btn.dataset.key;
          if (accessErr) accessErr.textContent = '';
          if (k === 'clear') {
            pinInput.value = '';
          } else if (k === 'back') {
            pinInput.value = pinInput.value.slice(0, -1);
          } else if (k && pinInput.value.length < 16) {
            pinInput.value += k;
          }
          pinInput.focus();
        });
      });

      pinInput.addEventListener('input', () => {
        if (accessErr) accessErr.textContent = '';
      });

      gateForm.addEventListener('submit', (e) => {
        e.preventDefault();
        if (hashAccessPin(pinInput.value) === ACCESS_PIN_HASH) {
          unlockDashboard();
          return;
        }
        if (accessErr) accessErr.textContent = 'Incorrect password. Please try again.';
        pinInput.value = '';
        if (accessCard) {
          accessCard.classList.remove('shake');
          void accessCard.offsetWidth;
          accessCard.classList.add('shake');
        }
        pinInput.focus();
      });
    }
    $('access-rotate-btn')?.addEventListener('click', () => cycleRotation());

    // Keyboard shortcuts: 'S' toggles settings, 'Escape' closes
    document.addEventListener('keydown', (e) => {
      const tag = (e.target && e.target.tagName) || '';
      const inInput = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
      if (isGateOpen()) {
        if (!inInput && (e.key === 'r' || e.key === 'R')) {
          e.preventDefault();
          cycleRotation();
        }
        return;
      }
      if (e.key === 'Escape') {
        toggleSettings(false);
        return;
      }
      if (!inInput && (e.key === 's' || e.key === 'S')) {
        e.preventDefault();
        toggleSettings();
        return;
      }
      if (!inInput && (e.key === 'r' || e.key === 'R')) {
        e.preventDefault();
        cycleRotation();
        return;
      }
      if (!inInput && (e.key === 't' || e.key === 'T')) {
        e.preventDefault();
        cycleTheme();
      }
    });

    // Theme Picker Cards & Ayah Banner
    document.querySelectorAll('.theme-card-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        config.theme = btn.dataset.themeId || 'navy';
        saveConfig();
        applyTheme();
      });
    });

    $('cfg-show-ayah').addEventListener('change', (e) => {
      config.showAyahBanner = e.target.checked;
      saveConfig();
      renderAyahBanner();
    });

    $('cfg-ayah-text').addEventListener('input', (e) => {
      config.ayahText = e.target.value;
      saveConfig();
      renderAyahBanner();
    });

    $('cfg-screen-rotation').addEventListener('change', (e) => {
      config.screenRotation = e.target.value;
      saveConfig();
      applyRotation();
    });

    // Tabs
    document.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
        document.querySelectorAll('.tab-pane').forEach(p => p.classList.remove('active'));
        btn.classList.add('active');
        $(btn.dataset.tab).classList.add('active');
      });
    });

    // Live Form Inputs
    $('cfg-masjid-name').addEventListener('input', (e) => {
      config.masjidName = e.target.value;
      saveConfig();
      renderHeaderIdentity();
    });
    $('cfg-masjid-id').addEventListener('input', (e) => {
      config.masjidId = e.target.value;
      saveConfig();
      renderHeaderIdentity();
    });
    $('cfg-city-label').addEventListener('input', (e) => {
      config.cityLabel = e.target.value;
      config.autoLocation = false;
      config.locationBadge = 'LIVE';
      saveConfig();
      renderHeaderIdentity();
    });

    $('cfg-city-preset').addEventListener('change', (e) => {
      const preset = global.LocationWeather.CITY_PRESETS.find(c => c.id === e.target.value);
      if (!preset) return;
      config.latitude = preset.latitude;
      config.longitude = preset.longitude;
      config.cityLabel = preset.name.toUpperCase();
      config.timezone = preset.timezone;
      config.method = preset.method;
      config.autoLocation = false;
      config.locationBadge = 'LIVE';
      saveConfig();
      recalculatePrayerTimes(new Date());
      syncFormFromConfig();
      renderHeaderIdentity();
      syncWeather();
    });

    const onCoordChange = async () => {
      config.latitude = parseFloat($('cfg-latitude').value) || 11.0315;
      config.longitude = parseFloat($('cfg-longitude').value) || 75.9510;
      const presetEl = $('cfg-city-preset');
      if (presetEl) presetEl.value = '';
      config.autoLocation = false;
      config.locationBadge = 'LIVE';
      updatePinMapLink();
      saveConfig();
      recalculatePrayerTimes(new Date());
      syncWeather();
      const [rev, tz] = await Promise.all([
        global.LocationWeather.reverseGeocode(config.latitude, config.longitude),
        global.LocationWeather.resolveTimezone(config.latitude, config.longitude)
      ]);
      if (rev) {
        config.cityLabel = rev;
        $('cfg-city-label').value = rev;
      }
      if (tz) {
        config.timezone = tz;
        $('cfg-timezone').value = tz;
      } else {
        config.timezone = $('cfg-timezone').value.trim() || 'auto';
      }
      saveConfig();
      renderHeaderIdentity();
      recalculatePrayerTimes(new Date());
      buildOverrideRows();
    };
    $('cfg-latitude').addEventListener('change', onCoordChange);
    $('cfg-longitude').addEventListener('change', onCoordChange);
    $('cfg-timezone').addEventListener('change', () => {
      config.timezone = $('cfg-timezone').value.trim() || 'auto';
      saveConfig();
      recalculatePrayerTimes(new Date());
      buildOverrideRows();
    });

    const runPlaceSearch = async () => {
      const input = $('cfg-place-search');
      const list = $('place-search-results');
      const feedback = $('geo-feedback');
      const q = (input.value || '').trim();
      if (!q) return;
      list.classList.remove('hidden');
      list.innerHTML = '<div class="help-text">Searching pinpoint locations...</div>';
      const results = await global.LocationWeather.searchPlace(q);
      list.innerHTML = '';
      if (!results.length) {
        list.innerHTML = '<div class="help-text">No matching locations found. Try another town or Masjid name.</div>';
        return;
      }
      results.forEach((item) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'search-result-btn';
        btn.innerHTML = '<span class="search-result-title"></span><span class="search-result-coords"></span>';
        btn.firstElementChild.textContent = item.displayName;
        btn.lastElementChild.textContent = `${item.cityLabel} • ${item.latitude}, ${item.longitude}`;
        btn.addEventListener('click', async () => {
          config.latitude = item.latitude;
          config.longitude = item.longitude;
          config.cityLabel = item.cityLabel;
          config.autoLocation = false;
          config.locationBadge = 'LIVE';
          const presetEl = $('cfg-city-preset');
          if (presetEl) presetEl.value = '';
          list.classList.add('hidden');
          if (feedback) feedback.textContent = `Pinpoint set: ${item.cityLabel} (${item.latitude}, ${item.longitude})`;
          const tz = await global.LocationWeather.resolveTimezone(item.latitude, item.longitude);
          if (tz) config.timezone = tz;
          saveConfig();
          recalculatePrayerTimes(new Date());
          syncFormFromConfig();
          renderHeaderIdentity();
          syncWeather();
        });
        list.appendChild(btn);
      });
    };
    $('btn-place-search').addEventListener('click', runPlaceSearch);
    $('cfg-place-search').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        runPlaceSearch();
      }
    });

    $('btn-goto-prayer-times').addEventListener('click', () => {
      document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
      document.querySelectorAll('.tab-pane').forEach(p => p.classList.remove('active'));
      document.querySelector('.tab-btn[data-tab="tab-prayers"]').classList.add('active');
      $('tab-prayers').classList.add('active');
    });

    $('btn-detect-gps').addEventListener('click', () => {
      const presetEl = $('cfg-city-preset');
      if (presetEl) presetEl.value = '';
      config.autoLocation = true;
      runAutoLocation(true, true);
    });
    $('btn-detect-ip').addEventListener('click', () => {
      const presetEl = $('cfg-city-preset');
      if (presetEl) presetEl.value = '';
      config.autoLocation = true;
      runAutoLocation(false, true);
    });

    $('cfg-hijri-offset').addEventListener('change', (e) => {
      config.hijriOffset = Number(e.target.value) || 0;
      saveConfig();
      renderDates(new Date());
    });

    $('cfg-weather-enabled').addEventListener('change', (e) => {
      config.weatherEnabled = e.target.checked;
      saveConfig();
      scheduleWeatherSync();
    });
    $('btn-refresh-weather').addEventListener('click', syncWeather);

    $('cfg-method').addEventListener('change', (e) => {
      config.method = e.target.value;
      saveConfig();
      recalculatePrayerTimes(new Date());
      buildOverrideRows();
    });
    $('cfg-asr-school').addEventListener('change', (e) => {
      config.asrSchool = e.target.value;
      saveConfig();
      recalculatePrayerTimes(new Date());
      buildOverrideRows();
    });
    $('cfg-manual-all').addEventListener('change', (e) => {
      const enabled = Boolean(e.target.checked);
      for (const key of global.PrayerEngine.PRAYER_KEYS) {
        enableManualForPrayer(key, enabled);
      }
      saveConfig();
      recalculatePrayerTimes(new Date());
      buildOverrideRows();
    });
    $('cfg-jumuah-time').addEventListener('change', (e) => {
      config.jumuahTime = e.target.value || '12:45';
      saveConfig();
      recalculatePrayerTimes(new Date());
    });
    $('cfg-adhan-duration').addEventListener('change', (e) => {
      config.adhanAlertSeconds = Math.max(10, Math.min(300, Number(e.target.value) || 90));
      saveConfig();
    });
    $('cfg-screensaver-mins').addEventListener('change', (e) => {
      config.screensaverMinutes = Math.max(1, Math.min(20, Number(e.target.value) || 12));
      saveConfig();
    });
    $('cfg-beep-seconds').addEventListener('change', (e) => {
      config.beepSeconds = Math.max(1, Math.min(30, Number(e.target.value) || 5));
      saveConfig();
    });
    $('cfg-ticker-text').addEventListener('input', (e) => {
      config.tickerText = e.target.value;
      saveConfig();
      renderTicker();
    });

    // Audio upload & test
    $('cfg-audio-upload').addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      await global.AudioStorage.saveCustomAudio(file);
      await refreshAudioStatusLabel();
    });
    $('btn-test-audio').addEventListener('click', () => global.AudioStorage.playAzanCue(config.volume || 100, config.beepSeconds));
    $('btn-stop-audio').addEventListener('click', () => global.AudioStorage.stopAudio());
    $('btn-clear-audio').addEventListener('click', async () => {
      global.AudioStorage.stopAudio();
      await global.AudioStorage.clearCustomAudio();
      await refreshAudioStatusLabel();
    });

    // Demo Tester Buttons
    $('demo-friday-toggle').addEventListener('change', (e) => {
      demoFriday = Boolean(e.target.checked);
      renderPrayerTable();
      applyBilingualLabels(new Date());
      $('demo-active-status').textContent = demoFriday
        ? 'Active Demo Simulation: FRIDAY (JUMU\'AH MODE)'
        : 'Current Mode: LIVE SYSTEM CLOCK';
      tickClock();
    });
    $('demo-btn-normal').addEventListener('click', () => triggerDemo('NORMAL'));
    $('demo-btn-adhan').addEventListener('click', () => { triggerDemo('ADHAN'); toggleSettings(false); });
    $('demo-btn-iqamah-mins').addEventListener('click', () => { triggerDemo('IQAMAH_MINS'); toggleSettings(false); });
    $('demo-btn-iqamah-secs').addEventListener('click', () => { triggerDemo('IQAMAH_SECS'); toggleSettings(false); });
    $('demo-btn-saf').addEventListener('click', () => { triggerDemo('SAF'); toggleSettings(false); });
    $('demo-btn-screensaver').addEventListener('click', () => { triggerDemo('SCREENSAVER'); toggleSettings(false); });

    // Copy Kiosk Code Buttons
    document.querySelectorAll('.copy-code-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const pre = $(btn.dataset.copyTarget);
        if (!pre) return;
        try {
          await navigator.clipboard.writeText(pre.textContent);
          const orig = btn.textContent;
          btn.textContent = 'Copied!';
          setTimeout(() => { btn.textContent = orig; }, 1500);
        } catch (err) {}
      });
    });

    // Reset Defaults
    $('btn-reset-defaults').addEventListener('click', async () => {
      config = structuredClone(DEFAULT_CONFIG);
      saveConfig();
      await global.AudioStorage.clearCustomAudio();
      applyRotation();
      applyTheme();
      renderAyahBanner();
      syncFormFromConfig();
      renderHeaderIdentity();
      renderTicker();
      recalculatePrayerTimes(new Date());
      scheduleWeatherSync();
      await refreshAudioStatusLabel();
    });

    $('btn-lock-kiosk')?.addEventListener('click', () => lockDashboard());

    // Cursor auto-hide when settings drawer and access gate are closed
    const resetCursor = () => {
      document.body.classList.remove('cursor-hidden');
      if (cursorTimer) clearTimeout(cursorTimer);
      cursorTimer = setTimeout(() => {
        if ($('settings-drawer').classList.contains('hidden') && !isGateOpen()) {
          document.body.classList.add('cursor-hidden');
        }
      }, 6000);
    };
    document.addEventListener('mousemove', resetCursor);
    resetCursor();
  }

  function startDashboardRuntime() {
    if (dashboardStarted) return;
    dashboardStarted = true;
    renderAyahBanner();
    populatePresets();
    populateKioskSnippets();
    renderHeaderIdentity();
    renderTicker();
    recalculatePrayerTimes(clock());
    startBilingualAlternator();
    scheduleWeatherSync();

    if (config.autoLocation) {
      runAutoLocation(true, false);
    }

    tickClock();
    setInterval(tickClock, 250);
  }

  function init() {
    if (provider) {
      document.body.classList.add('managed');
      $('masjid-trigger-btn').disabled = true;
      provider.start((remote) => {
        const weatherChanged = config.latitude !== remote.latitude || config.longitude !== remote.longitude || config.weatherEnabled !== remote.weatherEnabled;
        config = { ...structuredClone(DEFAULT_CONFIG), ...remote, autoLocation: false };
        if (!config.beep) global.AudioStorage.stopAudio();
        langMode = provider.language();
        $('access-gate').classList.add('hidden');
        $('kiosk-stage').classList.toggle('wide', config.orientation === 'landscape');
        applyRotation();
        applyTheme();
        if (!dashboardStarted) startDashboardRuntime();
        else {
          renderAyahBanner();
          renderHeaderIdentity();
          renderTicker();
          recalculatePrayerTimes(clock());
          if (weatherChanged) scheduleWeatherSync();
          tickClock();
        }
      });
      return;
    }
    applyRotation();
    applyTheme();
    bindEvents();

    if (isAccessUnlocked()) {
      $('access-gate')?.classList.add('hidden');
      startDashboardRuntime();
    } else {
      $('access-gate')?.classList.remove('hidden');
      setTimeout(() => $('access-pin-input')?.focus(), 50);
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})(window);
