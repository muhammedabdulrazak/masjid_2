(() => {
  if (!window.MasjidDevice) return;
  let n = 0;
  const pending = new Map();
  window.masjidReply = (id, json) => {
    const p = pending.get(id);
    if (!p) return;
    clearTimeout(p.timer);
    pending.delete(id);
    const data = JSON.parse(json);
    if (data.error) p.reject(Error(data.error));
    else p.resolve(data.value);
  };
  window.tvRequest = (method, body = {}) =>
    new Promise((resolve, reject) => {
      const id = ++n;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(Error('TV did not respond. Check data and retry.'));
      }, 90000);
      pending.set(id, { resolve, reject, timer });
      window.MasjidDevice.invoke(id, method, JSON.stringify(body));
    });
  let alarm;
  window.localAlert = (kind, event, c) => {
    if (!(kind === 'azan' ? c.beep : c.iqBeep) || !c.volume) return;
    const key = 'alert:' + c.masjidId + ':' + kind + ':' + event.prayerKey;
    if (+localStorage.getItem(key) >= event.eventTime) return;
    localStorage.setItem(key, String(event.eventTime));
    alarm?.pause();
    const snd = (alarm = new Audio('/tv/alert.wav'));
    snd.volume = c.volume / 100;
    snd.loop = true;
    snd.play().catch(() => {});
    setTimeout(() => snd.pause(), (c.beepSeconds || 1) * 1000);
  };
})();
