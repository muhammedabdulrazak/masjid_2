import Papa from 'papaparse';
export type Data = Record<string, any>;
export const native = (window as any).tvRequest;
export const themes = [
  'navy',
  'emerald',
  'slate',
  'crimson',
  'heritage',
  'mihrab',
];
export const prayers = ['fajr', 'dhuhr', 'asr', 'maghrib', 'isha', 'jumuah'];
export const keys = [
  'fajr',
  'sunrise',
  'ishraq',
  'dhuhr',
  'asr',
  'maghrib',
  'isha',
  'jumuah',
];
export const defaults: Data = {
  name: '',
  city: '',
  country: 'India',
  timezone: 'Asia/Kolkata',
  method: 'KERALA_MWL',
  asrSchool: 'SHAFII',
  highLatitude: 'angle',
  jumuahTime: '12:45',
  adjustments: {},
  iqamat: [],
  dhikrList: [],
  language: 'alternate',
  theme: 'navy',
  orientation: 'landscape',
  volume: 65,
  beep: true,
  iqBeep: true,
  beepSeconds: 1,
  hijriOffset: 0,
  adhanAlertSeconds: 90,
  screensaverMinutes: 12,
  scheduled: true,
  preferPoster: true,
  timeout: 10,
  limitMB: 256,
  quality: 85,
  fontScale: 100,
  textColor: '#ffffff',
  tickerText: '',
  tickers: [],
};
const encode = (str: string) =>
  btoa(
    Array.from(new TextEncoder().encode(str), (n) =>
      String.fromCharCode(n),
    ).join(''),
  );
export const image = (id: string) => '/api/image/' + id;
let csrf = sessionStorage.getItem('csrf') || '';
let interaction = false;
for (const event of ['pointerdown', 'keydown', 'touchstart', 'scroll'])
  window.addEventListener(
    event,
    () => {
      interaction = true;
    },
    { passive: true },
  );
export function signed() {
  return Boolean(native || csrf);
}
export async function request(
  action: string,
  body: Data = {},
  file?: File,
  progress?: (n: number) => void,
): Promise<Data> {
  if (native) {
    if (file && action === 'upload') {
      const result = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(',')[1]);
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
      body = { ...body, file: result };
    }
    return native(action, body);
  }
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open('POST', '/api/' + action);
    x.setRequestHeader('X-Masjid', '1');
    if (interaction) {
      x.setRequestHeader('X-Activity', '1');
      interaction = false;
    }
    if (csrf) x.setRequestHeader('X-CSRF', csrf);
    if (action === 'upload')
      x.setRequestHeader('X-Item', encode(JSON.stringify(body)));
    if (action === 'restore') x.setRequestHeader('X-Admin-Pin', body.pin);
    if (!file) x.setRequestHeader('Content-Type', 'application/json');
    x.upload.onprogress = (e) => {
      if (e.lengthComputable)
        progress?.(Math.round((e.loaded / e.total) * 100));
    };
    x.onerror = () =>
      reject(Error('TV disconnected. Check Wi-Fi and reopen the TV address.'));
    x.onload = () => {
      if (x.status === 401) {
        sessionStorage.clear();
        location.reload();
        return;
      }
      try {
        const result = JSON.parse(x.responseText);
        if (result.error || x.status !== 200)
          throw Error(result.error || 'Try again');
        if (result.csrf) {
          csrf = result.csrf;
          sessionStorage.setItem('csrf', csrf);
        }
        resolve(result);
      } catch (e) {
        reject(e);
      }
    };
    x.send(file || JSON.stringify(body));
  });
}
export async function parse(file: File, year: number, timezone: string) {
  if (file.size > 5000000) throw Error('Select a timetable under 5 MB');
  if (/\.json$/i.test(file.name)) {
    const text = await file.text();
    const doc = JSON.parse(text);
    const rows = doc.prayer_timings;
    if (
      doc.schema_version !== 1 ||
      doc.year !== year ||
      doc.timezone !== timezone ||
      !rows
    )
      throw Error('Check JSON format, year and timezone');
    const dates = text.match(/"\d{4}-\d{2}-\d{2}"\s*:/g)?.length;
    if (
      dates !==
      Object.keys(rows).length + Object.keys(doc.metadata || {}).length
    )
      throw Error('Check duplicate dates');
    return Object.entries(rows).map(([date, times]) => ({ date, times }));
  }
  let matrix: any[][];
  if (/\.xlsx$/i.test(file.name)) {
    const excel = await import('read-excel-file');
    matrix = await excel.default(file);
  } else {
    const csv = Papa.parse<string[]>(await file.text(), {
      skipEmptyLines: true,
    });
    if (csv.errors.length) throw Error(csv.errors[0].message);
    matrix = csv.data;
  }
  const header =
    matrix.shift()?.map((x) => String(x).trim().toLowerCase()) || [];
  if (
    header[0] !== 'date' ||
    new Set(header).size !== header.length ||
    header.slice(1).some((k) => !keys.includes(k))
  )
    throw Error('Check file headers');
  return matrix.map((r) => {
    if (r.length !== header.length) throw Error('Check column count');
    const date =
      r[0] instanceof Date ? r[0].toISOString().slice(0, 10) : String(r[0]);
    const times = Object.fromEntries(
      header.slice(1).map((k, i) => {
        const val = r[i + 1];
        const t =
          val instanceof Date
            ? val.toISOString().slice(11, 16)
            : typeof val === 'number' && val >= 0 && val < 1
              ? new Date(Math.round(val * 1440) * 60000)
                  .toISOString()
                  .slice(11, 16)
              : String(val);
        return [k, t];
      }),
    );
    return { date, times };
  });
}
