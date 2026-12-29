import React, { useState, useEffect, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { Data, request, native, signed } from './data';
import { Props, Save, Timetable, Settings } from './forms';
import { Preview, Media } from './media';
import '@fontsource-variable/manrope';
import '../../admin-web/src/styles.css';
import './styles.css';

function pinInput(name: string, label: string) {
  return (
    <label>
      {label}
      <input
        autoComplete="off"
        type="password"
        required
        name={name}
        inputMode="numeric"
        pattern="[0-9]{6,16}"
      />
    </label>
  );
}
const values = (form: HTMLFormElement) =>
  Object.fromEntries(new FormData(form));
function Cloud({ data, go }: Props) {
  const [code, set] = useState(''),
    [paired, ok] = useState(false),
    [error, fail] = useState('');
  useEffect(() => {
    if (!code || paired) return;
    let live = true;
    const timer = setInterval(
      () =>
        request('cloud.claim').then(
          (d) => {
            if (live && d.paired) ok(true);
          },
          (e) => {
            if (live) {
              fail(e.message);
              set('');
            }
          },
        ),
      3000,
    );
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [code, paired]);
  return (
    <section className="stack">
      <h2>Connect to cloud</h2>
      <p>
        Existing standalone schedules, media and timetables remain on this TV.
        While linked, the paired cloud Masjid controls the display. Use the
        cloud administration website to transfer approved yearly JSON or images
        manually. Nothing local is uploaded automatically.
      </p>
      {error && <p className="notice">{error}</p>}
      {!code ? (
        <form
          className="stack"
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              set((await request('cloud.begin', values(e.currentTarget))).code);
              fail('');
            } catch (e: any) {
              fail(e.message);
            }
          }}
        >
          <label>
            HTTPS server origin
            <input
              required
              name="origin"
              type="url"
              placeholder="https://yourdomain.org"
            />
          </label>
          {pinInput(
            'pin',
            data.pinSet ? 'Administrator PIN' : 'New local administrator PIN',
          )}
          <button className="primary">Request cloud pairing</button>
        </form>
      ) : paired ? (
        <button
          className="primary"
          onClick={() =>
            confirm(
              'Use cloud data and allow the paired administrators to request screenshots of this prayer display? Your standalone data stays separate.',
            ) &&
            request('cloud.confirm', { confirm: true }).catch((e) =>
              fail(e.message),
            )
          }
        >
          Confirm switch to cloud
        </button>
      ) : (
        <div className="hero">
          <h1>{code}</h1>
          <p>Enter under TV devices on the cloud site within 5 minutes.</p>
        </div>
      )}
      <button onClick={() => go(data.ready ? 'Dashboard' : 'Welcome')}>
        Back
      </button>
    </section>
  );
}

function Backup({ data, save }: Props) {
  const [file, select] = useState<File>();
  return (
    <section className="stack">
      <h2>Backup & restore</h2>
      {data.ready &&
        (native ? (
          <button onClick={() => request('backup')}>
            Export to USB or storage
          </button>
        ) : (
          <a className="primary" href="/api/backup" download>
            Download full ZIP backup
          </a>
        ))}
      <p className="tip">
        Keep the backup private. It contains Masjid content and history.
        Credentials are excluded. Restore replaces local data.
      </p>
      <form
        className="stack"
        onSubmit={async (e) => {
          e.preventDefault();
          if (confirm('Replace the local installation with this backup?'))
            await save('restore', values(e.currentTarget), file);
        }}
      >
        {!native && (
          <label>
            Smart Masjid ZIP
            <input
              type="file"
              accept=".zip"
              required
              onChange={(e) => select(e.target.files?.[0])}
            />
          </label>
        )}
        {pinInput('pin', data.pinSet ? 'Current PIN' : 'New PIN for this TV')}
        <button>
          {native ? 'Choose USB or local backup' : 'Restore backup'}
        </button>
      </form>
      {data.pinSet && (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            save('pin', values(e.currentTarget));
            e.currentTarget.reset();
          }}
        >
          <h3>Change PIN</h3>
          {pinInput('current', 'Current PIN')}
          {pinInput('pin', 'New PIN')}
          <button>Change PIN</button>
        </form>
      )}
      {data.config && (
        <button
          onClick={() =>
            confirm(
              'Remove expired schedules and unused files outside recovery copies?',
            ) && save('clean', {})
          }
        >
          Clean unused storage
        </button>
      )}
      <p>
        Administration address ·{' '}
        {native ? 'Select Local administration on the TV' : location.origin}
      </p>
      <p className="tip">
        If the phone cannot connect, verify both devices share the same network,
        disable client isolation or try a private router. No mobile data is
        needed.
      </p>
    </section>
  );
}

function Home({ data, go, save }: Props) {
  const [elapsed, set] = useState(0);
  useEffect(() => {
    set(0);
    const i = setInterval(() => set((t) => t + 1), 1000);
    return () => clearInterval(i);
  }, [data]);
  const snap = data.snapshot,
    c = data.config,
    now = snap.server + elapsed;
  const dt = new Date(now * 1000);
  const day = Object.keys(snap.days).sort()[1];
  const next = Object.values(snap.days as Record<string, Data>)
    .flatMap((x) => x.events)
    .find((e) => e.azan > now);
  return (
    <>
      <div className="hero">
        <span className="steps">Connected · TV 1.0.0</span>
        <h1>{c.name}</h1>
        <p>
          {dt.toLocaleString('en-GB', { timeZone: c.timezone })} · {c.timezone}
        </p>
        {next && (
          <div className="timers">
            <div>
              <span>Next Azan · {next.key}</span>
              <strong>
                {new Date((next.azan - now) * 1000).toISOString().slice(11, 19)}
              </strong>
            </div>
          </div>
        )}
      </div>
      <div className="columns">
        <section className="stack">
          <h2>Today · {snap.days[day]?.source}</h2>
          {snap.days[day]?.events.map((ev: Data) => (
            <div className="between" key={ev.key}>
              <b>{ev.key}</b>
              <span>
                {snap.days[day].times[ev.key]} → {ev.iq_clock}
              </span>
            </div>
          ))}
          <small>
            Sunrise {snap.days[day]?.times.sunrise} · Ishraq{' '}
            {snap.days[day]?.times.ishraq}
          </small>
        </section>
        <section className="stack">
          <h2>On screen</h2>
          <b>
            {snap.report.state || 'Awaiting report'} {snap.content?.title}
          </b>
          <button onClick={() => go('Preview')}>Synchronized preview</button>
          <button onClick={() => save('stop', {})}>
            Return to prayer dashboard
          </button>
          <h3>Storage</h3>
          <p>
            {(data.used / 1048576).toFixed(1)} MiB used ·{' '}
            {Math.floor(data.free / 1048576)} MiB free
          </p>
          <p>{Object.keys(data.draft).length} timetable drafts to review</p>
        </section>
      </div>
    </>
  );
}
function App() {
  const [data, set] = useState<Data>(),
    [page, select] = useState(''),
    [msg, message] = useState(''),
    [busy, wait] = useState(false),
    [closed, close] = useState(false);
  const revision = useRef(0);
  const go = (p: string) => {
    select(p);
    message('');
    window.scrollTo(0, 0);
  };
  async function refresh(initial = false) {
    const result = await request('view');
    if (result.version < revision.current) return;
    revision.current = result.version;
    set(result);
    if (initial)
      go(
        result.ready ? 'Dashboard' : result.config ? 'Prayer times' : 'Welcome',
      );
  }
  useEffect(() => {
    if (signed()) refresh(true).catch((e) => message(e.message));
  }, []);
  useEffect(() => {
    if (!['Dashboard', 'Preview'].includes(page) || closed) return;
    const id = setInterval(
      () => {
        if (!document.hidden) refresh().catch((e) => message(e.message));
      },
      page === 'Preview' ? 3000 : 15000,
    );
    return () => clearInterval(id);
  }, [page, closed]);
  const save: Save = async (action, b, file, progress) => {
    if (busy) return false;
    wait(true);
    message('');
    try {
      await request(
        action,
        { version: revision.current, ...b },
        file,
        progress,
      );
      await refresh();
      if (action === 'approve' || action === 'restore') go('Dashboard');
      message('Saved on this TV');
      return true;
    } catch (e: any) {
      message(e.message);
      return false;
    } finally {
      wait(false);
    }
  };
  const props = { data: data!, save, go };
  const pages = data?.ready
    ? [
        'Dashboard',
        'Preview',
        'Prayer times',
        'Settings',
        'Library',
        'Schedules',
        'Backup',
        ...(native ? ['Cloud'] : []),
      ]
    : data?.config
      ? ['Prayer times', 'Settings', 'Backup']
      : ['Welcome', 'Backup'];
  if (closed)
    return (
      <main className="local">
        <section>
          Local administration stopped. You can disconnect the hotspot.
        </section>
      </main>
    );
  return (
    <main className="local stack">
      <div className="bar">
        <img src="/mark.svg" alt="" />
        <strong>
          Smart Masjid<small>Local administration</small>
        </strong>
        {native ? (
          <>
            <button onClick={() => request('hotspot')}>Connect phone</button>
            {data?.ready && (
              <button onClick={() => request('back')}>Show TV</button>
            )}
          </>
        ) : (
          data && (
            <button
              onClick={async () => {
                await request('close');
                sessionStorage.clear();
                close(true);
              }}
            >
              Stop local administration
            </button>
          )
        )}
      </div>
      {msg && (
        <button role="alert" className="notice" onClick={() => message('')}>
          {msg}
        </button>
      )}
      {busy && (
        <div role="status" className="toast">
          Saving on TV…
        </div>
      )}
      {!data ? (
        signed() ? (
          <section>Connecting to TV…</section>
        ) : (
          <section className="authbox">
            <form
              className="stack"
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  await request('login', values(e.currentTarget));
                  await refresh(true);
                } catch (e: any) {
                  message(e.message);
                }
              }}
            >
              <h1>Connect to your TV</h1>
              <p>
                Use the code shown on the TV. Connect only on a trusted private
                network.
              </p>
              <label>
                One-time code
                <input
                  autoComplete="off"
                  required
                  inputMode="numeric"
                  pattern="[0-9]{8}"
                  name="code"
                />
              </label>
              <label>
                Administrator PIN · leave blank for first setup
                <input
                  type="password"
                  name="pin"
                  autoComplete="off"
                  inputMode="numeric"
                />
              </label>
              <button className="primary">Connect</button>
            </form>
          </section>
        )
      ) : (
        <>
          {(data.clockWarning ||
            Math.abs(Date.now() / 1000 - data.server) > 120) && (
            <p className="notice">
              Check the date and time on the TV and phone. Use Android settings,
              then confirm the TV clock from Menu.
            </p>
          )}
          {page !== 'Setup' && (
            <div className="nav">
              {pages.map((p) => (
                <button
                  key={p}
                  className={page === p ? 'primary' : ''}
                  onClick={() => go(p)}
                >
                  {p}
                </button>
              ))}
            </div>
          )}
          {page === 'Welcome' && (
            <div className="hero stack">
              <span className="steps">Universal TV · 1.0.0</span>
              <h1>Set up your Masjid</h1>
              <p>
                Generate the prayer calendar here. No account, router or
                internet required.
              </p>
              <div className="actions">
                <button autoFocus onClick={() => go('Setup')}>
                  Standalone setup
                </button>
                {native && (
                  <button onClick={() => go('Cloud')}>Cloud connection</button>
                )}
              </div>
            </div>
          )}
          {page === 'Cloud' && <Cloud {...props} />}
          {['Setup', 'Settings'].includes(page) && (
            <Settings key={page + data.version} {...props} />
          )}
          {page === 'Dashboard' && <Home {...props} />}
          {page === 'Prayer times' && <Timetable {...props} />}
          {page === 'Preview' && <Preview {...props} />}
          {['Library', 'Schedules'].includes(page) && (
            <Media key={page} {...props} page={page} />
          )}
          {page === 'Backup' && <Backup {...props} />}
        </>
      )}
    </main>
  );
}
createRoot(document.getElementById('root')!).render(<App />);
