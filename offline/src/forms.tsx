import { useState, useEffect, ReactNode } from 'react';
import {
  Data,
  keys,
  prayers,
  themes,
  request,
  native,
  defaults,
  parse,
} from './data';
export type Save = (
  action: string,
  body: Data,
  file?: File,
  progress?: (n: number) => void,
) => Promise<boolean>;
export type Props = { data: Data; save: Save; go: (s: string) => void };
export function field(c: Data, set: (c: Data) => void) {
  return (
    name: string,
    label: string,
    type: string | string[] = 'text',
    extra: Data = {},
  ) => {
    const props = {
      name,
      value: c[name] ?? '',
      onChange: (e: any) =>
        set({
          ...c,
          [name]:
            type === 'number'
              ? e.target.value === ''
                ? null
                : Number(e.target.value)
              : e.target.value,
        }),
      ...extra,
    };
    return (
      <label key={name}>
        {type === 'check' ? (
          <>
            <input
              type="checkbox"
              checked={!!c[name]}
              onChange={(e) => set({ ...c, [name]: e.target.checked })}
            />
            {label}
          </>
        ) : (
          <>
            {label}
            {Array.isArray(type) ? (
              <select {...props}>
                {type.map((t) => (
                  <option value={t} key={t}>
                    {t.replaceAll('_', ' ')}
                  </option>
                ))}
              </select>
            ) : type === 'area' ? (
              <textarea {...props} dir="auto" />
            ) : (
              <input {...props} type={type} />
            )}
          </>
        )}
      </label>
    );
  };
}
function Rules({ c, update }: { c: Data; update: (c: Data) => void }) {
  const blank = {
    kind: 'default',
    prayer: 'fajr',
    minutes: 25,
    weekday: 4,
    month: 1,
  };
  const [r, set] = useState<Data>(blank),
    f = field(r, set);
  const rows: Data[] = c.iqamat;
  const [index, select] = useState(-1);
  return (
    <div className="stack">
      <p className="tip">
        Use a fixed clock time or minutes after Azan. Friday uses jumuah.
        Temporary rules take precedence over dates, Ramadan, seasons, months,
        weekdays and defaults. Later rules win ties.
      </p>
      {rows.map((x, i) => (
        <div className="between strip" key={i}>
          <div>
            <b>
              {x.prayer} · {x.fixed || '+' + x.minutes + ' min'}
            </b>
            <small>
              {x.kind}{' '}
              {x.kind === 'month'
                ? x.month
                : x.kind === 'weekday'
                  ? ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][x.weekday]
                  : x.start}{' '}
              {x.end}
            </small>
          </div>
          <div className="row">
            <button
              type="button"
              onClick={() => {
                set(x);
                select(i);
              }}
            >
              Edit
            </button>
            <button
              type="button"
              onClick={() => {
                update({ ...c, iqamat: rows.filter((_, n) => n !== i) });
                select(-1);
                set(blank);
              }}
            >
              Remove
            </button>
          </div>
        </div>
      ))}
      <div className="gridform">
        {f('prayer', 'Prayer', prayers)}
        {f('kind', 'Rule', [
          'default',
          'weekday',
          'month',
          'season',
          'ramadan',
          'date',
          'temporary',
        ])}
        {r.kind === 'weekday' &&
          f('weekday', 'Weekday · Monday 0, Sunday 6', 'number', {
            min: 0,
            max: 6,
          })}
        {r.kind === 'month' &&
          f('month', 'Month · January 1', 'number', { min: 1, max: 12 })}
        {['season', 'ramadan', 'date', 'temporary'].includes(r.kind) && (
          <>
            {f('start', 'From', 'date')}
            {r.kind !== 'date' && f('end', 'Through', 'date')}
          </>
        )}
        {f('minutes', 'Minutes after Azan', 'number', {
          min: 0,
          max: 240,
          disabled: !!r.fixed,
        })}
        {f('fixed', 'Or fixed Iqamat', 'time')}
      </div>
      <button
        type="button"
        onClick={() => {
          const entry = {
            ...r,
            minutes: r.fixed ? null : r.minutes,
            fixed: r.fixed || null,
            end: r.kind === 'date' ? r.start : r.end,
          };
          update({
            ...c,
            iqamat:
              index < 0
                ? [...rows, entry]
                : rows.map((x, i) => (i === index ? entry : x)),
          });
          select(-1);
          set(blank);
        }}
      >
        {index === -1 ? 'Add rule to list' : 'Update rule in list'}
      </button>
    </div>
  );
}
function Dhikr({ c, update }: { c: Data; update: (c: Data) => void }) {
  const rows: Data[] = c.dhikrList;
  const change = (dhikrList: Data[]) => update({ ...c, dhikrList });
  return (
    <div className="stack">
      {rows.map((item, i) => {
        const f = field(item, (row) =>
          change(rows.map((x, j) => (i === j ? row : x))),
        );
        return (
          <div className="stack strip" key={i}>
            {f('text', 'Dhikr or Dua', 'area', {
              maxLength: 2000,
              required: true,
            })}
            <div className="gridform">
              {f('prayer', 'After', ['all', ...prayers])}
              {f('seconds', 'Seconds', 'number', { min: 1, max: 1800 })}
            </div>
            <div className="row">
              {f('enabled', 'Enabled', 'check')}
              <button
                type="button"
                disabled={!i}
                onClick={() => {
                  const a = rows.slice();
                  a.splice(i, 1);
                  a.splice(i - 1, 0, item);
                  change(a);
                }}
              >
                Move up
              </button>
              <button
                type="button"
                onClick={() => change(rows.filter((_, j) => i !== j))}
              >
                Remove
              </button>
            </div>
          </div>
        );
      })}
      <button
        type="button"
        onClick={() =>
          change([
            ...rows,
            { prayer: 'all', text: '', seconds: 45, enabled: true },
          ])
        }
      >
        Add Dhikr or Dua
      </button>
    </div>
  );
}

function Tickers({ c, update }: { c: Data; update: (c: Data) => void }) {
  const rows: Data[] = c.tickers || [];
  const change = (tickers: Data[]) => update({ ...c, tickers });
  return (
    <div className="stack">
      <label>Scrolling footer messages</label>
      {rows.map((item, i) => {
        const f = field(item, (row) =>
          change(rows.map((x, j) => (i === j ? row : x))),
        );
        return (
          <div className="stack strip" key={i}>
            {f('text', 'Message', 'area', { maxLength: 2000, required: true })}
            <div className="row">
              {f('enabled', 'Showing', 'check')}
              <button
                type="button"
                onClick={() => change(rows.filter((_, j) => i !== j))}
              >
                Remove
              </button>
            </div>
          </div>
        );
      })}
      <button
        type="button"
        onClick={() => change([...rows, { text: '', enabled: true }])}
      >
        Add message
      </button>
    </div>
  );
}

export function Settings({ data, save, go }: Props) {
  const setup = !data.config;
  const [c, set] = useState<Data>(data.config || defaults);
  const [step, next] = useState(0),
    [pin, code] = useState(''),
    [file, logo] = useState<File>(),
    [error, fail] = useState('');
  const f = field(c, set);
  const labels = [
    'Masjid & location',
    'Calculation & adjustments',
    'Iqamat & Friday',
    'Display & sound',
    'Dhikr & Dua',
    'Administrator',
  ];
  const sections: ReactNode[] = [
    <>
      <div className="gridform">
        {f('name', 'Masjid name', 'text', { required: true, maxLength: 140 })}
        {f('city', 'Locality', 'text', { required: true })}
        {f('country', 'Country')}
        {f('state', 'State')}
        {f('district', 'District')}
        {f('timezone', 'IANA timezone', 'text', { required: true })}
        {f('latitude', 'Latitude', 'number', {
          min: -90,
          max: 90,
          step: 'any',
          required: true,
        })}
        {f('longitude', 'Longitude', 'number', {
          min: -180,
          max: 180,
          step: 'any',
          required: true,
        })}
        {f('language', 'Language', ['alternate', 'ar-en', 'ml'])}
        {f('hijriOffset', 'Hijri date correction', 'number', {
          min: -2,
          max: 2,
        })}
        {setup && (
          <label>
            Optional logo
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={(e) => logo(e.target.files?.[0])}
            />
          </label>
        )}
      </div>
      <p className="tip">
        Enter coordinates manually. Use your phone’s compass or saved map
        location. HTTPS may be required for browser location.
      </p>
      <button
        type="button"
        onClick={() =>
          navigator.geolocation
            ? navigator.geolocation.getCurrentPosition(
                (p) =>
                  set({
                    ...c,
                    latitude: p.coords.latitude,
                    longitude: p.coords.longitude,
                  }),
                () => fail('Location unavailable. Enter coordinates manually.'),
              )
            : fail('Enter coordinates manually.')
        }
      >
        Use device location if available
      </button>
    </>,
    <>
      <div className="gridform">
        {f('method', 'Convention', [
          'KERALA_MWL',
          'KERALA_STD',
          'KARACHI',
          'ISNA',
          'UMM_AL_QURA',
        ])}
        {f('asrSchool', 'Asr school', ['SHAFII', 'HANAFI'])}
        {f('highLatitude', 'Twilight rule', ['angle', 'middle', 'seventh'])}
        {f('fajrAngle', 'Fajr angle (optional)', 'number', { step: 'any' })}
        {f('ishaAngle', 'Isha angle (optional)', 'number', { step: 'any' })}
        {f('ishaMinutes', 'Or Isha interval in minutes', 'number', {
          min: 1,
          max: 240,
        })}
      </div>
      <h3>Minute adjustments</h3>
      <div className="minigrid">
        {keys.map((k) =>
          field(c.adjustments, (x) => set({ ...c, adjustments: x }))(
            k,
            k,
            'number',
            { min: -120, max: 120, placeholder: '0' },
          ),
        )}
      </div>
    </>,
    <>
      {f('jumuahTime', 'Friday Azan', 'time', { required: true })}
      <Rules c={c} update={set} />
    </>,
    <>
      <div className="gridform">
        {f('orientation', 'Layout', ['landscape', 'portrait'])}
        {f('theme', 'Theme', themes)}
        {f('textColor', 'Primary text colour', 'color')}
        {f('fontScale', 'Prayer time size %', 'number', { min: 75, max: 125 })}
        {f('adhanAlertSeconds', 'Azan display seconds', 'number', {
          min: 5,
          max: 300,
        })}
        {f('screensaverMinutes', 'Salah minutes', 'number', { min: 1, max: 90 })}
        {f('beep', 'Azan beep', 'check')}
        {f('iqBeep', 'Iqamat beep', 'check')}
        {f('beepSeconds', 'Beep to cue imam (sec)', 'number', { min: 1, max: 30 })}
        {f('volume', 'Volume %', 'number', { min: 0, max: 100 })}
        {f('scheduled', 'Run schedules', 'check')}
        {f('preferPoster', 'Prefer posters over QR', 'check')}
        {f('ayahText', 'Ayah banner', 'area')}
      </div>
      <Tickers c={c} update={set} />
    </>,
    <Dhikr c={c} update={set} />,
    <>
      <div className="gridform">
        {f('timeout', 'Admin idle timeout · minutes', 'number', {
          min: 2,
          max: 60,
        })}
        {f('limitMB', 'Storage limit · MiB', 'number', { min: 16, max: 512 })}
        {f('quality', 'JPEG quality %', 'number', { min: 50, max: 100 })}
        {setup && !data.pinSet && (
          <label>
            New administrator PIN
            <input
              type="password"
              autoComplete="new-password"
              inputMode="numeric"
              pattern="[0-9]{6,16}"
              required
              placeholder="6–16 digits"
              value={pin}
              onChange={(e) => code(e.target.value)}
            />
          </label>
        )}
      </div>
      <p className="tip">
        Keep the PIN private. The TV will generate yearly drafts locally. Review
        the results with your Masjid before approval.
      </p>
    </>,
  ];
  return (
    <form
      className="stack"
      onSubmit={async (e) => {
        e.preventDefault();
        if (setup && step < 5) {
          next(step + 1);
          window.scrollTo(0, 0);
          return;
        }
        const confirmZone = !setup && data.config.timezone !== c.timezone;
        if (
          confirmZone &&
          !confirm(
            'Keep existing approved clock times in the new timezone? Review all years and schedules.',
          )
        )
          return;
        if (
          await save(setup ? 'setup' : 'config', {
            config: c,
            pin,
            confirmZone,
          })
        ) {
          if (file)
            await save(
              'upload',
              { item: { title: 'Masjid logo', kind: 'logo', enabled: true } },
              file,
            );
          if (setup) go('Prayer times');
        }
      }}
    >
      {setup && (
        <div className="hero">
          <span className="steps">Standalone setup · {step + 1} / 6</span>
          <h1>{labels[step]}</h1>
        </div>
      )}
      {sections.map((part, i) =>
        !setup || step === i ? (
          <section className="stack" key={i}>
            {!setup && <h2>{labels[i]}</h2>}
            {part}
          </section>
        ) : null,
      )}
      {error && <p className="notice">{error}</p>}
      {!setup && (
        <p className="notice">
          Changing calculation settings keeps existing approved times. Generate
          and review new drafts under Prayer times.
        </p>
      )}
      <div className="row">
        {setup && (
          <button
            type="button"
            onClick={() => (step ? next(step - 1) : go('Welcome'))}
          >
            Back
          </button>
        )}
        <button className="primary">
          {setup
            ? step === 5
              ? 'Generate prayer times'
              : 'Continue'
            : 'Save all settings'}
        </button>
      </div>
    </form>
  );
}

export function Timetable({ data, save }: Props) {
  const [years, setYears] = useState(
    [
      ...new Set([...Object.keys(data.approved), ...Object.keys(data.draft)]),
    ].sort(),
  );
  const [year, choose] = useState(Number(years[0])),
    [month, select] = useState(1),
    [published, toggle] = useState(false);
  const [doc, show] = useState<Data>(),
    [range, edit] = useState<Data>({ key: 'fajr', offset: 0 }),
    [err, fail] = useState('');
  const [batch, preview] = useState<Data>(),
    [gen, set] = useState<Data>({ start: 2027, end: 2036 });
  const f = field(range, edit);
  useEffect(() => {
    setYears(
      [
        ...new Set([...Object.keys(data.approved), ...Object.keys(data.draft)]),
      ].sort(),
    );
    request('year', {
      year,
      published: published && !!data.approved[year],
    }).then(show, (e) => fail(e.message));
  }, [year, published, data.version]);
  useEffect(() => {
    const pre = year + '-' + String(month || 1).padStart(2, '0') + '-';
    edit({
      ...range,
      start: pre + '01',
      end: month ? pre + new Date(year, month, 0).getDate() : year + '-12-31',
    });
    preview(undefined);
  }, [year, month]);
  return (
    <>
      <section className="stack">
        <h2>Review timetable</h2>
        <p>
          {Object.keys(data.draft).length} draft years ·{' '}
          {Object.keys(data.approved).length} approved
        </p>
        <div className="row">
          <label>
            Year
            <select value={year} onChange={(e) => choose(+e.target.value)}>
              {years.map((y) => (
                <option key={y}>{y}</option>
              ))}
            </select>
          </label>
          <label>
            Period
            <select value={month} onChange={(e) => select(+e.target.value)}>
              {Array.from({ length: 13 }, (_, i) => (
                <option key={i} value={i}>
                  {i || 'Full year'}
                </option>
              ))}
            </select>
          </label>
          <label>
            <input
              type="checkbox"
              checked={published}
              onChange={(e) => toggle(e.target.checked)}
            />
            Published
          </label>
        </div>
        {doc && (
          <>
            <b>
              {doc.source} · {doc.approved ? 'Approved' : 'Draft'} ·{' '}
              {doc.timezone}
            </b>
            <div className="scroll">
              <table>
                <thead>
                  <tr>
                    <th>Date</th>
                    {keys.map((k) => (
                      <th key={k}>{k}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {Object.entries(doc.prayer_timings as Record<string, Data>)
                    .sort()
                    .filter(([d]) => !month || +d.slice(5, 7) === month)
                    .map(([d, t]) => (
                      <tr key={d}>
                        <td>
                          <button
                            onClick={() => edit({ ...range, start: d, end: d })}
                          >
                            {d}
                          </button>
                        </td>
                        {keys.map((k) => (
                          <td key={k}>{t[k]}</td>
                        ))}
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
            <div className="actions">
              {!native && (
                <button
                  onClick={() => {
                    const a = document.createElement('a');
                    a.href = URL.createObjectURL(
                      new Blob([JSON.stringify(doc)], {
                        type: 'application/json',
                      }),
                    );
                    a.download = 'prayers-' + year + '.json';
                    a.click();
                    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
                  }}
                >
                  Export JSON
                </button>
              )}
              {data.draft[year] && (
                <button
                  onClick={() =>
                    confirm('Publish this draft year?') &&
                    save('approve', { year })
                  }
                >
                  Approve {year}
                </button>
              )}
              {Object.keys(data.draft).length > 0 && (
                <button
                  className="primary"
                  onClick={() =>
                    confirm('Publish ALL pending years after local review?') &&
                    save('approve', { all: true })
                  }
                >
                  Approve all drafts
                </button>
              )}
              {data.previous[year] && (
                <button
                  onClick={() =>
                    confirm('Restore previous published year?') &&
                    save('rollback', { year })
                  }
                >
                  Restore previous approval
                </button>
              )}
            </div>
          </>
        )}
      </section>
      <section className="stack">
        <h2>Adjust a day or date range</h2>
        <div className="gridform">
          {f('start', 'From', 'date')}
          {f('end', 'Through', 'date')}
          {f('key', 'Prayer', keys)}
          {f('fixed', 'Fixed time', 'time')}
          {f('offset', 'Or minute change', 'number')}
        </div>
        <button
          onClick={() =>
            save('adjust', { year, ...range }).then(() => toggle(false))
          }
        >
          Update draft
        </button>
      </section>
      <section className="stack">
        <h2>Generate years</h2>
        <div className="gridform">
          {field(gen, set)('start', 'First year', 'number')}
          {field(gen, set)('end', 'Last year', 'number')}
        </div>
        <button
          onClick={() =>
            confirm(
              'Replace drafts in this range? Approved records are kept.',
            ) && save('generate', gen)
          }
        >
          Generate drafts
        </button>
      </section>
      <section className="stack">
        <h2>Official timetable · {year}</h2>
        <p>
          Upload a full year of local times in {data.config.timezone}. Use date,
          fajr, sunrise, dhuhr, asr, maghrib, isha columns. Optional ishraq and
          jumuah.
        </p>
        <input
          type="file"
          accept=".xlsx,.csv,.json"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            preview(undefined);
            fail('');
            if (!file) return;
            try {
              const rows = await parse(file, year, data.config.timezone);
              const b = {
                rows,
                year,
                timezone: data.config.timezone,
                version: data.version,
              };
              await request('import', { ...b, preview: true });
              preview(b);
            } catch (e: any) {
              fail(e.message);
            }
          }}
        />
        {err && <p className="notice">{err}</p>}
        {batch && (
          <>
            <p>{batch.rows.length} validated days</p>
            <div className="scroll">
              {batch.rows.map((r: Data) => (
                <p key={r.date}>
                  {r.date} · {Object.values(r.times).join(' ')}
                </p>
              ))}
            </div>
            <button
              onClick={() =>
                confirm('Replace this draft?') &&
                save('import', batch).then((ok) => ok && preview(undefined))
              }
            >
              Confirm import
            </button>
          </>
        )}
      </section>
    </>
  );
}
