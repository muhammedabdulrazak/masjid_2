import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  Check,
  Download,
  Plus,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  Field,
  Weekdays,
  fields,
  useApp,
  useData,
  useInfo,
  request,
  download,
  prayers,
  keys,
  themes,
  stamp,
  type Data,
} from './api';

export function Settings({
  create = false,
  part = 'settings',
}: {
  create?: boolean;
  part?: string;
}) {
  const { site, p, act, choose } = useApp(),
    nav = useNavigate();
  const [step, setStep] = useState(0);
  const [initial] = useState(() =>
    create
      ? {
          config: {
            country: 'India',
            state: 'Kerala',
            timezone: 'Asia/Kolkata',
            method: 'KERALA_MWL',
            latitude: 11.0315,
            longitude: 75.951,
            jumuahTime: '12:45',
          } as Data,
          version: 0,
        }
      : site,
  );
  const c = initial.config;
  const [version, setVersion] = useState(initial.version);
  const logos =
    useData(!create && part === 'settings' ? p + '/content' : '').data?.filter(
      (i) => i.kind === 'logo',
    ) || [];
  const [theme, setTheme] = useState(c.theme);
  const [tickers, setTickers] = useState<{ text: string; enabled: boolean }[]>(
    () =>
      Array.isArray(c.tickers) && c.tickers.length
        ? (c.tickers as { text: string; enabled: boolean }[])
        : c.tickerText
          ? [{ text: c.tickerText as string, enabled: true }]
          : [],
  );
  const setTicker = (i: number, patch: Partial<{ text: string; enabled: boolean }>) =>
    setTickers((list) => list.map((t, j) => (j === i ? { ...t, ...patch } : t)));
  function field(name: string, label: string, type = 'text', props: Data = {}) {
    return (
      <Field
        key={name}
        name={name}
        label={label}
        type={type}
        value={c[name]}
        {...props}
      />
    );
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    const f = fields(e);
    if (create && step < 2) {
      setStep(step + 1);
      return;
    }
    const obj: Data = { ...c, ...f };
    if (part === 'settings') {
      for (const k of [
        'fajrAngle',
        'ishaAngle',
        'ishaMinutes',
        'latitude',
        'longitude',
        'hijriOffset',
      ])
        obj[k] = f[k] ? Number(f[k]) : null;
      obj.logo = f.logo || null;
      obj.adjustments = Object.fromEntries(
        keys.map((k) => [k, Number(f['adj_' + k]) || 0]),
      );
      keys.forEach((k) => delete obj['adj_' + k]);
    }
    if (part === 'themes') {
      obj.theme = theme;
      for (const k of ['beep', 'weatherEnabled', 'scheduled']) obj[k] = !!f[k];
      obj.beepSeconds = Math.min(30, Math.max(1, Number(f.beepSeconds) || 5));
      obj.tickers = tickers
        .map((t) => ({ text: (t.text || '').trim(), enabled: !!t.enabled }))
        .filter((t) => t.text);
    }
    const result = await act(
      () =>
        request(
          create ? '/masjids' : p + '?version=' + version,
          create ? 'POST' : 'PUT',
          obj,
        ),
      create ? 'Registered. Add an administrator.' : 'Settings saved',
    );
    if (result && create) {
      choose(result.id);
      nav('/users');
    } else if (result) setVersion(version + 1);
  }
  function panel(i: number) {
    return create && step !== i;
  }
  return (
    <>
      {create && (
        <div className="steps">
          {['Identity', 'Location', 'Prayer rules'].map((x, i) => (
            <span key={x} className={step === i ? 'on' : ''}>
              {i + 1} {x}
            </span>
          ))}
        </div>
      )}
      <form className="stack" onSubmit={submit}>
        {part === 'settings' && (
          <>
            <section hidden={panel(0)}>
              <h2>Masjid identity</h2>
              <div className="gridform">
                {field('name', 'Masjid name', 'text', { required: !panel(0) })}
                {field('english', 'English name')}
                {field('arabic', 'Arabic name')}
                {field('malayalam', 'Malayalam name')}
                {field('contact', 'Administrator contact')}
                {field('language', 'Display language', 'text', {
                  options: ['alternate', 'ar-en', 'ml'],
                })}
                {!create && (
                  <Field name="logo" label="Logo">
                    <select
                      key={logos.length}
                      name="logo"
                      defaultValue={c.logo || ''}
                    >
                      <option value="">No logo</option>
                      {logos.map((i) => (
                        <option key={i.id} value={i.id}>
                          {i.title}
                        </option>
                      ))}
                    </select>
                  </Field>
                )}
              </div>
              {!create && (
                <small>Upload logo files in Posters. Masjid ID {site.id}</small>
              )}
            </section>
            <section hidden={panel(1)}>
              <h2>Location</h2>
              <div className="gridform">
                {field('address', 'Address')}
                {field('country', 'Country')}
                {field('state', 'State')}
                {field('district', 'District')}
                {field('city', 'City or locality', 'text', {
                  required: !panel(1),
                })}
                {field('timezone', 'IANA timezone', 'text', {
                  required: !panel(1),
                })}
                {field('latitude', 'Latitude', 'number', {
                  step: 'any',
                  min: -90,
                  max: 90,
                  required: !panel(1),
                })}
                {field('longitude', 'Longitude', 'number', {
                  step: 'any',
                  min: -180,
                  max: 180,
                  required: !panel(1),
                })}
              </div>
              <p>
                Check the coordinates and timezone before generating timings.
              </p>
            </section>
            <section hidden={panel(2)}>
              <h2>Calculation rules</h2>
              <div className="gridform">
                {field('method', 'Calculation method', 'text', {
                  options: [
                    'KERALA_MWL',
                    'KERALA_STD',
                    'UMM_AL_QURA',
                    'KARACHI',
                    'ISNA',
                  ],
                })}
                {field('asrSchool', 'Asr method', 'text', {
                  options: ['SHAFII', 'HANAFI'],
                })}
                {field('jumuahTime', 'Jumu’ah Azan', 'time', {
                  required: !panel(2),
                })}
                {field('highLatitude', 'High-latitude adjustment', 'text', {
                  options: ['angle', 'middle', 'seventh'],
                })}
                {field('fajrAngle', 'Fajr angle (°)', 'number', {
                  step: 0.1,
                  min: 0.1,
                  max: 30,
                })}
                {field('ishaAngle', 'Isha angle (°)', 'number', {
                  step: 0.1,
                  min: 0.1,
                  max: 30,
                })}
                {field(
                  'ishaMinutes',
                  'Or Isha minutes after sunset',
                  'number',
                  { min: 1, max: 240 },
                )}
                {field('hijriOffset', 'Hijri offset (days)', 'number', {
                  min: -2,
                  max: 2,
                  value: c.hijriOffset ?? 0,
                })}
              </div>
              <h3>Minute adjustments</h3>
              <div className="minigrid">
                {keys.map((k) => (
                  <Field
                    key={k}
                    name={'adj_' + k}
                    type="number"
                    label={k}
                    value={c.adjustments?.[k] ?? 0}
                    min={-120}
                    max={120}
                  />
                ))}
              </div>
            </section>
          </>
        )}
        {part === 'themes' && (
          <>
            <section>
              <h2>Display theme</h2>
              <div className="themes">
                {themes.map((t, i) => (
                  <button
                    key={t}
                    type="button"
                    className={theme === t ? 'chosen' : ''}
                    style={{
                      background:
                        i < 2
                          ? ['#0a192f', '#334155'][i]
                          : 'linear-gradient(#0003,#0007),url(/tv/assets/theme-' +
                            t +
                            '-bg.jpg) center/cover',
                    }}
                    onClick={() => setTheme(t)}
                  >
                    {t}
                    {theme === t && <Check />}
                  </button>
                ))}
              </div>
            </section>
            <section>
              <h2>Display behaviour</h2>
              <div className="gridform">
                {field('orientation', 'Orientation', 'text', {
                  options: ['portrait', 'landscape'],
                })}
                {field('volume', 'Audio volume (%)', 'number', {
                  min: 0,
                  max: 100,
                })}
                {field('adhanAlertSeconds', 'Azan alert (seconds)', 'number', {
                  min: 10,
                  max: 300,
                })}
                <Field
                  name="beepSeconds"
                  label="Beep duration to cue imam (seconds)"
                  type="number"
                  min={1}
                  max={30}
                  value={c.beepSeconds ?? 5}
                />
                {field('screensaverMinutes', 'Salah mode (minutes)', 'number', {
                  min: 1,
                  max: 90,
                })}
                {[
                  ['beep', 'Beep at azan time (cue imam)'],
                  ['weatherEnabled', 'Live weather'],
                  ['scheduled', 'Scheduled displays'],
                ].map(([key, label]) => (
                  <label key={key}>
                    <input name={key} type="checkbox" defaultChecked={c[key]} />
                    {label}
                  </label>
                ))}
              </div>
              <div className="stack tickers">
                <label>Scrolling footer messages</label>
                <p className="hint">
                  Save several notices and tick which ones to show. Every
                  enabled message scrolls together along the TV footer; untick
                  one to hide it without deleting it.
                </p>
                {tickers.length === 0 && (
                  <p className="hint">No saved messages yet.</p>
                )}
                {tickers.map((t, i) => (
                  <div key={i} className="ticker-row">
                    <label className="toggle">
                      <input
                        type="checkbox"
                        checked={t.enabled}
                        onChange={(e) => setTicker(i, { enabled: e.target.checked })}
                      />
                      {t.enabled ? 'Showing' : 'Hidden'}
                    </label>
                    <textarea
                      rows={2}
                      maxLength={2000}
                      value={t.text}
                      placeholder="e.g. Please keep phones silent inside the Masjid"
                      onChange={(e) => setTicker(i, { text: e.target.value })}
                    />
                    <button
                      type="button"
                      className="danger"
                      onClick={() =>
                        setTickers((list) => list.filter((_, j) => j !== i))
                      }
                    >
                      <Trash2 />
                      Remove
                    </button>
                  </div>
                ))}
                <div>
                  <button
                    type="button"
                    onClick={() =>
                      setTickers((list) => [...list, { text: '', enabled: true }])
                    }
                  >
                    <Plus />
                    Add message
                  </button>
                </div>
              </div>
            </section>
          </>
        )}
        {part === 'dhikr' && (
          <section>
            <h2>After Salah</h2>
            {field('dhikr', 'Dhikr or Dua text', 'textarea')}
            {field('dhikrSeconds', 'Duration (seconds)', 'number', {
              min: 0,
              max: 1800,
            })}
            {field('ayahText', 'Ayah banner above prayer times')}
            <p>Clear the text to disable that display.</p>
          </section>
        )}
        <div className="row">
          {create && step > 0 && (
            <button type="button" onClick={() => setStep(step - 1)}>
              Back
            </button>
          )}
          <button className="primary">
            {create
              ? step < 2
                ? 'Continue'
                : 'Register Masjid'
              : 'Save changes'}
            <ArrowRight />
          </button>
        </div>
      </form>
    </>
  );
}

export function Staff() {
  const { p, act, owner } = useApp(),
    rows = useData(p + '/users').data || [];
  const [link, setLink] = useState('');
  return (
    <>
      <section>
        <h2>Add {owner ? 'a team member' : 'an editor'}</h2>
        <form
          className="gridform"
          onSubmit={async (e) => {
            const form = e.currentTarget,
              f = fields(e);
            if (
              await act(
                () => request(p + '/users', 'POST', f),
                'Account created',
              )
            )
              form.reset();
          }}
        >
          <Field label="Email" name="email" type="email" required />
          <Field
            name="role"
            label="Role"
            options={
              owner ? ['MASJID_ADMIN', 'MASJID_EDITOR'] : ['MASJID_EDITOR']
            }
          />
          <Field
            label="Initial password (12+ characters)"
            name="password"
            type="password"
            autoComplete="new-password"
            minLength={12}
            required
          />
          <button className="primary">
            <Plus />
            Create account
          </button>
        </form>
      </section>
      {link && (
        <section>
          <h2>One-time recovery link</h2>
          <p>Share privately with the account owner within 20 minutes.</p>
          <input value={link} readOnly onFocus={(e) => e.target.select()} />
          <button onClick={() => setLink('')}>Hide link</button>
        </section>
      )}
      <section>
        <h2>Authorized staff</h2>
        {rows.map((u) => (
          <div className="between line" key={u.id}>
            <div>
              <b>{u.email}</b>
              <small>
                {u.role} · {u.active ? 'Active' : 'Inactive'}
              </small>
            </div>
            {(owner || u.role === 'MASJID_EDITOR') && (
              <div className="row">
                <button
                  disabled={!u.active}
                  onClick={async () => {
                    if (
                      confirm(
                        'Revoke existing sessions and issue a recovery link?',
                      )
                    ) {
                      const r = await act(
                        () => request(p + '/users/' + u.id + '/reset', 'POST'),
                        'Recovery link created',
                      );
                      setLink(r?.link || '');
                    }
                  }}
                >
                  Reset access
                </button>
                <button
                  onClick={() =>
                    act(() =>
                      request(p + '/users/' + u.id, 'PUT', {
                        active: !u.active,
                      }),
                    )
                  }
                >
                  {u.active ? 'Deactivate' : 'Activate'}
                </button>
              </div>
            )}
          </div>
        ))}
      </section>
    </>
  );
}

export function Logins() {
  const { act } = useApp();
  const groups = (useData('/platform/logins', 15000).data || []) as Data[];
  const [shown, setShown] = useState<Record<string, string>>({});
  const hide = (id: string) =>
    setShown((s) => {
      const n = { ...s };
      delete n[id];
      return n;
    });
  async function setPassword(mid: string, uid: string, password?: string) {
    const r = await act(
      () =>
        request(
          '/m/' + mid + '/users/' + uid + '/password',
          'POST',
          password ? { password } : {},
        ),
      'Password set',
    );
    if (r?.password) setShown((s) => ({ ...s, [uid]: r.password }));
  }
  return (
    <>
      <section>
        <h2>All masjid logins</h2>
        <p className="hint">
          Every masjid and its usernames. Existing passwords cannot be shown —
          they are stored one-way hashed, so there is no readable value to
          display. Use <b>Set</b> (type one) or <b>Generate</b> to assign a new
          password; it is revealed once here so you can copy and share it with
          that masjid.
        </p>
      </section>
      {!groups.length && <p className="hint">No masjids yet.</p>}
      {groups.map((g) => (
        <section key={g.id}>
          <h2>
            {g.name || 'Untitled masjid'}
            {g.active ? '' : ' · inactive'}
          </h2>
          {!g.users.length && <p className="hint">No user accounts.</p>}
          {g.users.map((u: Data) => (
            <div className="login-row" key={u.id}>
              <div className="grow">
                <b>{u.email}</b>
                <small>
                  {u.role} · {u.active ? 'Active' : 'Inactive'}
                </small>
              </div>
              <form
                className="row"
                onSubmit={(e) => {
                  e.preventDefault();
                  const input = (e.currentTarget.elements.namedItem(
                    'pw',
                  ) as HTMLInputElement) || { value: '' };
                  setPassword(g.id, u.id, input.value || undefined);
                }}
              >
                <input
                  name="pw"
                  type="text"
                  placeholder="New password (12+)"
                  minLength={12}
                  autoComplete="off"
                />
                <button className="primary">Set</button>
                <button type="button" onClick={() => setPassword(g.id, u.id)}>
                  Generate
                </button>
              </form>
              {shown[u.id] && (
                <div className="password-reveal">
                  <span>New password for {u.email}:</span>
                  <code>{shown[u.id]}</code>
                  <button
                    type="button"
                    onClick={() => navigator.clipboard?.writeText(shown[u.id])}
                  >
                    Copy
                  </button>
                  <button type="button" onClick={() => hide(u.id)}>
                    Hide
                  </button>
                </div>
              )}
            </div>
          ))}
        </section>
      ))}
    </>
  );
}

export function Iqamat() {
  const { p, site, act } = useApp();
  const [kind, set] = useState('default'),
    [fixed, setFixed] = useState(false);
  const rules: Data[] = site.config.iqamat;
  function save(iqamat: Data[]) {
    act(() =>
      request(p + '?version=' + site.version, 'PUT', {
        ...site.config,
        iqamat,
      }),
    );
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    const days = new FormData(e.currentTarget).getAll('day').map(Number),
      f = fields(e);
    save([
      ...rules,
      {
        kind,
        prayer: f.prayer,
        minutes: fixed ? null : Number(f.minutes),
        fixed: f.fixed || null,
        weekdays: days,
        start: f.start || null,
        end: kind === 'date' ? f.start : f.end || null,
      },
    ]);
  }
  return (
    <>
      <section>
        <h2>Iqamat rules</h2>
        <p>
          Defaults after Azan are 25 minutes for Fajr, 7 for Maghrib and 15 for
          the other prayers. Temporary and date rules take priority over
          Ramadan, season and weekday rules. The last matching rule wins a tie.
        </p>
        {rules.map((r, i) => (
          <div className="line" key={i}>
            <div className="grow">
              <b>
                {r.prayer} · {r.fixed || '+' + r.minutes + ' min'}
              </b>
              <small>
                {r.kind} {r.start} {r.end && ' to ' + r.end}{' '}
                {r.weekdays
                  .map(
                    (n: number) =>
                      ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][n],
                  )
                  .join(', ')}
              </small>
            </div>
            <button
              aria-label="Remove rule"
              onClick={() => save(rules.filter((_, j) => i !== j))}
            >
              <Trash2 />
            </button>
          </div>
        ))}
      </section>
      <section>
        <h2>Add a rule</h2>
        <form className="stack" onSubmit={submit}>
          <div className="gridform">
            <Field name="prayer" label="Prayer" options={prayers} />
            <Field
              name="kind"
              label="Applies to"
              options={[
                'default',
                'weekday',
                'season',
                'ramadan',
                'date',
                'temporary',
              ]}
              onChange={(e: any) => set(e.target.value)}
            />
            <Field
              name="mode"
              label="Timing"
              options={['minutes after Azan', 'fixed']}
              onChange={(e: any) => setFixed(e.target.value === 'fixed')}
            />
            {fixed ? (
              <Field
                key="fixed"
                name="fixed"
                label="Fixed time"
                type="time"
                required
              />
            ) : (
              <Field
                key="minutes"
                name="minutes"
                type="number"
                label="Minutes"
                min={0}
                max={240}
                value={15}
                required
              />
            )}
            {!['default', 'weekday'].includes(kind) && (
              <>
                <Field name="start" label="From" type="date" required />
                {kind !== 'date' && (
                  <Field name="end" label="Through" type="date" required />
                )}
              </>
            )}
          </div>
          {kind !== 'default' && <Weekdays />}
          {fixed && (
            <p>
              Choose a time within six hours after Azan. Outside that range the
              normal offset applies.
            </p>
          )}
          <button className="primary">
            <Plus />
            Add rule
          </button>
        </form>
      </section>
    </>
  );
}
function Table({
  rows,
  meta,
  select,
}: {
  rows: Data;
  meta?: Data;
  select?: (d: string) => void;
}) {
  return (
    <div className="scroll">
      <table>
        <thead>
          <tr>
            <th>Date</th>
            {keys.map((k) => (
              <th key={k}>{k}</th>
            ))}
            {meta && <th>Review</th>}
          </tr>
        </thead>
        <tbody>
          {Object.entries(rows).map(([d, t]) => (
            <tr key={d}>
              <td>
                {select ? <button onClick={() => select(d)}>{d}</button> : d}
              </td>
              {keys.map((k) => (
                <td key={k}>{t[k]}</td>
              ))}
              {meta && (
                <td>
                  {meta[d].source} ·{' '}
                  {meta[d].approved
                    ? 'Approved'
                    : meta[d].source === 'automatic'
                      ? 'Fallback'
                      : 'Draft'}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
export function Timetable() {
  const { p, act, site } = useApp(),
    url = p + '/prayers';
  const [year, setYear] = useState(2027),
    [month, setMonth] = useState(1),
    [batch, setBatch] = useState<Data | null>(null),
    [live, setLive] = useState(false);
  const prefix = year + '-' + String(month).padStart(2, '0');
  const [start, from] = useState('2027-01-01'),
    [end, to] = useState('2027-01-31');
  const path = url + '/year/' + year + '?approved=' + live;
  const doc = useInfo(path).data,
    imports = useData(url + '/imports').data;
  const range = (y: number, m: number) => {
    setYear(y);
    setMonth(m);
    const a = y + '-' + String(m).padStart(2, '0');
    from(a + '-01');
    to(a + '-' + new Date(y, m, 0).getDate());
  };
  const edit = (e: FormEvent<HTMLFormElement>) => {
    const f = fields(e);
    act(
      () =>
        request(url + '/edit', 'POST', {
          start,
          end,
          ...(f.time
            ? { times: { [f.key]: f.time } }
            : { adjustments: { [f.key]: Number(f.minutes) } }),
        }),
      'Draft updated',
    ).then(() => setLive(false));
  };
  return (
    <>
      <section>
        <div className="between">
          <h2>Timetable review</h2>
          <button
            onClick={() =>
              act(
                () => download(path, 'prayers-' + year + '.json'),
                'Downloaded',
              )
            }
          >
            <Download />
            Yearly JSON
          </button>
        </div>
        <div className="row">
          <Field
            label="Year"
            name="year"
            options={Array.from({ length: 300 }, (_, i) => String(i + 1900))}
            value={year}
            onChange={(e: any) => range(+e.target.value, month)}
          />
          <label>
            Month
            <select
              value={month}
              onChange={(e) => range(year, +e.target.value)}
            >
              {Array.from({ length: 12 }, (_, i) => (
                <option key={i} value={i + 1}>
                  {new Date(2027, i, 1).toLocaleString('en', { month: 'long' })}
                </option>
              ))}
            </select>
          </label>
          <label>
            <input
              type="checkbox"
              checked={live}
              onChange={(e) => setLive(e.target.checked)}
            />{' '}
            Published only
          </label>
        </div>
        <p>
          Choose a date to edit it, or set a range below. Automatic fallback
          applies until you approve a draft.
        </p>
        {doc && (
          <Table
            rows={Object.fromEntries(
              Object.entries(doc.prayer_timings).filter(([d]) =>
                d.startsWith(prefix),
              ),
            )}
            meta={doc.metadata}
            select={(d) => {
              from(d);
              to(d);
              document
                .getElementById('edit')
                ?.scrollIntoView({ behavior: 'smooth' });
            }}
          />
        )}
      </section>
      <section id="edit">
        <h2>Edit or approve a range</h2>
        <div className="row">
          <label>
            From
            <input
              type="date"
              value={start}
              onChange={(e) => from(e.target.value)}
            />
          </label>
          <label>
            Through
            <input
              type="date"
              value={end}
              onChange={(e) => to(e.target.value)}
            />
          </label>
          <button onClick={() => range(year, month)}>Full month</button>
          <button
            className="primary"
            onClick={() => {
              if (
                confirm(
                  'Publish all drafts from ' +
                    start +
                    ' through ' +
                    end +
                    ' to TVs?',
                )
              )
                act(
                  () => request(url + '/approve', 'POST', { start, end }),
                  'Drafts published',
                );
            }}
          >
            <Check />
            Approve drafts
          </button>
        </div>
        <form onSubmit={edit} className="row">
          <Field name="key" label="Prayer" options={keys} />
          <Field name="time" label="Set time" type="time" />
          <Field
            name="minutes"
            type="number"
            min={-120}
            max={120}
            label="Or adjust minutes"
            value={0}
          />
          <button>Save draft</button>
        </form>
      </section>
      <section>
        <h2>Calculate timings</h2>
        <p>
          {site.config.method} · {site.config.timezone} ·{' '}
          {site.config.asrSchool}
        </p>
        <form
          className="row"
          onSubmit={(e) => {
            const f = fields(e);
            if (
              !f.replace ||
              confirm('Replace manual and imported entries with new drafts?')
            )
              act(
                () =>
                  request(url + '/generate', 'POST', {
                    start: +f.start,
                    end: +f.end,
                    replace: !!f.replace,
                  }),
                'Calculation finished. Review drafts above.',
              ).then((r) => {
                if (r) {
                  range(+f.start, 1);
                  setLive(false);
                }
              });
          }}
        >
          <Field
            name="start"
            label="First year"
            type="number"
            value={2027}
            required
          />
          <Field
            name="end"
            label="Last year"
            type="number"
            value={2036}
            required
          />
          <label>
            <input type="checkbox" name="replace" /> Replace overrides
          </label>
          <button>Generate drafts</button>
        </form>
      </section>
      <section>
        <div className="between">
          <h2>Import official times</h2>
          <button
            onClick={() =>
              act(
                () =>
                  download(url + '/template?year=' + year, 'timetable.xlsx'),
                'Downloaded',
              )
            }
          >
            <Download />
            Excel template
          </button>
        </div>
        <form
          className="row"
          onSubmit={async (e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            setBatch(
              await act(
                () => request(url + '/imports', 'POST', f),
                'File validated',
              ),
            );
          }}
        >
          <Field
            name="file"
            label="Excel, CSV or yearly JSON"
            type="file"
            accept=".xlsx,.csv,.json"
            required
            onChange={() => setBatch(null)}
          />
          <button>
            <Upload />
            Preview import
          </button>
        </form>
        {batch && (
          <>
            <h3>Review {batch.count} dates</h3>
            <Table rows={batch.rows} />
            <button
              className="primary"
              onClick={async () => {
                if (
                  confirm(
                    'Replace drafts for these dates? Published times stay unchanged until approval.',
                  ) &&
                  (await act(
                    () =>
                      request(url + '/imports/' + batch.id, 'POST', {
                        replace: true,
                      }),
                    'Imported as drafts',
                  ))
                )
                  setBatch(null);
              }}
            >
              Confirm import
            </button>
          </>
        )}
        <h3>Import history</h3>
        {imports?.map((r) => (
          <div key={r.id} className="line">
            {r.filename} · {r.count} dates · {r.status} · {stamp(r.created)}
          </div>
        ))}
      </section>
    </>
  );
}
