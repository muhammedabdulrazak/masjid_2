const assert = require('node:assert/strict');
require('../js/display-state.js');
const { phaseAt, select } = globalThis.DisplayState;
const snapshot = {
  config: {
    adhanAlertSeconds: 90,
    screensaverMinutes: 12,
    dhikrSeconds: 60,
    dhikr: 'Remember',
  },
  days: {
    today: {
      events: [{ key: 'jumuah', azan: 100, iqamat: 300, salah_end: 1040 }],
    },
  },
};
const high = {
  id: 'alert',
  content: { kind: 'announcement' },
  payload: { priority: 20 },
};
const ordinary = {
  id: 'photo',
  content: { kind: 'poster' },
  payload: { priority: 90, immediate: true },
};
for (const [t, state] of [
  [99, 'NORMAL'],
  [100, 'ADHAN'],
  [190, 'IQAMAH'],
  [300, 'SAF'],
  [320, 'SCREENSAVER'],
  [1040, 'DHIKR'],
  [1100, 'NORMAL'],
]) {
  const phase = phaseAt(t, snapshot);
  assert.equal(phase.state, state);
  assert.equal(
    select(phase, [ordinary, high]),
    state === 'NORMAL' ? high : null,
  );
}
assert.equal(phaseAt(299, snapshot).remainingMs, 1000);
console.log('Prayer priority, countdown and content transitions passed');
