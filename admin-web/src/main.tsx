import { useEffect, useState, useRef, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import {
  HashRouter,
  Link,
  NavLink,
  useLocation,
  useNavigate,
} from 'react-router-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import { Status } from './api';
import {
  LayoutDashboard,
  Tv,
  CalendarDays,
  Clock3,
  Image,
  MessagesSquare,
  CalendarClock,
  QrCode,
  BookOpen,
  Palette,
  MonitorCog,
  Settings2,
  Users,
  History,
  LogOut,
  Menu,
  X,
  Building2,
  KeyRound,
  ShieldCheck,
  Trash2,
  ArrowRight,
  Plus,
  ChevronRight,
  Sunrise,
  Sun,
  Sunset,
  Moon,
  CloudSun,
  Activity,
  Loader2,
  CheckCircle2,
  AlertTriangle,
} from 'lucide-react';
import {
  queries,
  renew,
  session,
  request,
  clear,
  useInfo,
  useData,
  useApp,
  Context,
  fields,
  Field,
  useClock,
  ImageFile,
  stamp,
  Empty,
  type User,
  type Site,
  type Data,
} from './api';
import { Settings, Staff, Logins, Iqamat, Timetable } from './settings';
import { Library, Calendar, Devices, Preview } from './display';
import '@fontsource-variable/manrope';
import './styles.css';

const menu = [
  ['platform', 'Platform', Building2],
  ['logins', 'All logins', ShieldCheck],
  ['home', 'Dashboard', LayoutDashboard],
  ['preview', 'Live TV preview', Tv],
  ['prayers', 'Prayer times', CalendarDays],
  ['iqamat', 'Iqamat rules', Clock3],
  ['poster', 'Posters', Image],
  ['announcement', 'Announcements', MessagesSquare],
  ['calendar', 'Schedule', CalendarClock],
  ['qr', 'Donation QR codes', QrCode],
  ['dhikr', 'Dhikr & Dua', BookOpen],
  ['themes', 'Themes', Palette],
  ['devices', 'TV devices', MonitorCog],
  ['settings', 'Masjid settings', Settings2],
  ['users', 'People', Users],
  ['activity', 'Activity history', History],
  ['password', 'Change password', KeyRound],
] as const;
function Brand() {
  return (
    <div className="brand">
      <img src="/admin/mark.png" alt="" />
      waqdh · Cloud
    </div>
  );
}

function Auth({
  onLogin,
  change = false,
}: {
  onLogin?: (u: User) => void;
  change?: boolean;
}) {
  const { pathname } = useLocation(),
    nav = useNavigate();
  const forgot = pathname === '/forgot',
    reset = pathname.startsWith('/reset/');
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState('');
  useEffect(() => {
    setError('');
    setMessage('');
  }, [pathname]);
  const title = change
    ? 'Change password'
    : forgot
      ? 'Forgot password?'
      : reset
        ? 'Choose a password'
        : 'Welcome back';
  async function submit(e: FormEvent<HTMLFormElement>) {
    const f = fields(e);
    setBusy(true);
    setError('');
    try {
      if (forgot) {
        await request('/auth/forgot', 'POST', f, false);
        setMessage(
          'If an account exists, check your email. Contact your administrator if the link does not arrive.',
        );
      } else if (change || reset) {
        await request(
          change ? '/auth/change' : '/auth/reset',
          'POST',
          reset ? { ...f, token: pathname.split('/')[2] } : f,
          change,
        );
        clear();
        nav('/login');
      } else {
        const u = await session('login', f);
        onLogin?.(u);
        nav(u.role === 'SUPER_ADMIN' ? '/platform' : '/home');
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const form = (
    <form className="stack" onSubmit={submit} key={pathname}>
      {!change && (
        <>
          <h1>{title}</h1>
          <p>
            {forgot
              ? 'Enter your account email to request a reset link.'
              : reset
                ? 'Use at least 12 characters.'
                : 'Sign in to manage your Masjid.'}
          </p>
        </>
      )}
      {!change && !reset && (
        <Field
          name="email"
          label="Email address"
          autoComplete="email"
          type="email"
          required
        />
      )}
      {change && (
        <Field
          name="current"
          label="Current password"
          type="password"
          autoComplete="current-password"
          required
        />
      )}
      {!forgot && (
        <Field
          name="password"
          label={change || reset ? 'New password' : 'Password'}
          type="password"
          minLength={change || reset ? 12 : 1}
          autoComplete={change || reset ? 'new-password' : 'current-password'}
          required
        />
      )}
      {error && <p role="alert">{error}</p>}
      {message && <p role="status">{message}</p>}
      <button className="primary" disabled={busy}>
        {busy
          ? 'Please wait…'
          : forgot
            ? 'Send reset link'
            : change || reset
              ? 'Save password'
              : 'Sign in'}
        <ArrowRight />
      </button>
      {!change && (
        <Link to={forgot || reset ? '/login' : '/forgot'}>
          {forgot || reset ? 'Back to sign in' : 'Forgot password?'}
        </Link>
      )}
    </form>
  );
  return change ? (
    <section>{form}</section>
  ) : (
    <main className="auth">
      <div className="login">
        <Brand />
        {form}
      </div>
      <div className="art" aria-hidden="true" />
    </main>
  );
}

function ActivityList({ rows = [] }: { rows?: Data[] }) {
  const { site } = useApp();
  return (
    <div>
      {!rows.length && <Empty>No activity yet.</Empty>}
      {rows.map((r) => (
        <div className="line" key={r.id}>
          <Activity />
          <div>
            <strong>{r.event.replaceAll('.', ' ')}</strong>
            <small>
              {r.actor} · {stamp(r.created, site?.config.timezone)}
            </small>
            <small>
              {Object.entries(r.detail)
                .map(
                  ([k, v]) =>
                    k + ' ' + (typeof v === 'object' ? JSON.stringify(v) : v),
                )
                .join(' · ')}
            </small>
          </div>
        </div>
      ))}
    </div>
  );
}
function ActivityPage() {
  const { p } = useApp();
  const [offset, set] = useState(0);
  const { data = [] } = useData(p + '/activity?offset=' + offset);
  return (
    <section>
      <ActivityList rows={data} />
      <div className="row">
        <button disabled={!offset} onClick={() => set(offset - 100)}>
          Previous
        </button>
        <button disabled={data.length < 100} onClick={() => set(offset + 100)}>
          Older
        </button>
      </div>
    </section>
  );
}
function Platform({ sites }: { sites: Site[] }) {
  const { choose, act } = useApp();
  const data = useInfo('/platform', 15000).data;
  if (!data) return <p>Loading platform…</p>;
  const active = sites.filter((m) => m.active).length,
    n = data.devices.filter((d: Data) => d.online).length;
  return (
    <>
      <div className="metrics">
        {[
          [
            'Masjids',
            sites.length,
            active + ' active · ' + (sites.length - active) + ' inactive',
          ],
          [
            'Registered TVs',
            data.devices.length,
            n + ' online · ' + (data.devices.length - n) + ' offline',
          ],
        ].map(([label, value, sub]) => (
          <section key={label}>
            <span>{label}</span>
            <h1>{value}</h1>
            <p>{sub}</p>
          </section>
        ))}
      </div>
      <section>
        <div className="between">
          <h2>Masjids</h2>
          <Link className="primary" to="/register">
            <Plus />
            Register Masjid
          </Link>
        </div>
        {!sites.length && (
          <Empty>
            Register the first Masjid to assign administrators and pair TVs.
          </Empty>
        )}
        {sites.map((m) => (
          <div className="between line" key={m.id}>
            <Link to="/home" onClick={() => choose(m.id)}>
              {m.config.name}
              <small>
                {m.config.city} · {m.active ? 'Active' : 'Inactive'}
              </small>
            </Link>
            <div className="row">
              <button
                onClick={() => {
                  if (
                    m.active &&
                    !confirm(
                      'Deactivate this Masjid and revoke staff sessions?',
                    )
                  )
                    return;
                  act(() =>
                    request('/m/' + m.id + '/active', 'PUT', {
                      active: !m.active,
                    }),
                  );
                }}
              >
                {m.active ? 'Deactivate' : 'Activate'}
              </button>
              <Link to="/users" onClick={() => choose(m.id)}>
                People
              </Link>
              <button
                className="danger"
                onClick={() => {
                  if (
                    confirm(
                      'Permanently DELETE "' +
                        m.config.name +
                        '" and ALL of its data — TVs, posters, QR codes, schedules, staff accounts and history? This cannot be undone.',
                    ) &&
                    confirm(
                      'Final check: erase everything for "' +
                        m.config.name +
                        '"?',
                    )
                  )
                    act(
                      () => request('/m/' + m.id, 'DELETE'),
                      'Masjid deleted',
                    );
                }}
              >
                <Trash2 />
                Delete
              </button>
            </div>
          </div>
        ))}
      </section>
      <section>
        <h2>TV connectivity</h2>
        {data.devices.map((d: Data) => (
          <div className="between line" key={d.id}>
            <span>
              {d.name} · {sites.find((m) => m.id === d.tenant)?.config.name}
            </span>
            <Status on={d.online} />
          </div>
        ))}
      </section>
      <section>
        <h2>Platform settings</h2>
        <form
          className="row"
          onSubmit={(e) => {
            const f = fields(e);
            act(() =>
              request('/platform', 'PUT', {
                name: f.name,
                pairing_enabled: !!f.pairing,
              }),
            );
          }}
        >
          <Field name="name" label="Platform name" value={data.name} required />
          <label>
            <input
              type="checkbox"
              name="pairing"
              defaultChecked={data.pairing_enabled}
            />{' '}
            Allow TV pairing
          </label>
          <button>Save</button>
        </form>
      </section>
      <section>
        <h2>Recent activity</h2>
        <ActivityList rows={data.activity} />
      </section>
    </>
  );
}
function countdown(value: number) {
  const n = Math.max(Math.ceil(value), 0);
  return [Math.floor(n / 3600), Math.floor(n / 60) % 60, n % 60]
    .map((x) => String(x).padStart(2, '0'))
    .join(':');
}
function Home() {
  const { site, p, editor } = useApp(),
    c = site.config;
  const time = useClock();
  const { data } = useInfo(p + '/prayers/today', 30000);
  const devices = useData(p + '/devices', 8000).data || [],
    schedules = useData(p + '/schedules', 30000).data || [],
    items = useData(p + '/content').data || [];
  if (!data) return <p>Loading dashboard…</p>;
  const day = data.days[data.today],
    events = (Object.values(data.days) as Data[])
      .flatMap((d) => d.events)
      .sort((a, b) => a.azan - b.azan);
  const next = events.find((x) => x.azan > time / 1000),
    iq = events.find((x) => x.iqamat > time / 1000);
  const local = new Date(time),
    zone = c.timezone;
  const upcoming = schedules
    .filter((x) => x.next && x.enabled)
    .sort((a, b) => a.next.localeCompare(b.next));
  const lines = Object.entries(day.times)
    .filter(
      ([key]) =>
        day.events.some((e: Data) => e.key === key) || key === 'sunrise',
    )
    .map(([key, v]) => ({
      key,
      clock: v as string,
      iq: day.events.find((e: Data) => e.key === key)?.iq_clock,
    }))
    .sort((a, b) => a.clock.localeCompare(b.clock));
  const icons: Record<string, typeof Moon> = {
    fajr: CloudSun,
    sunrise: Sunrise,
    dhuhr: Sun,
    asr: Sun,
    maghrib: Sunset,
    isha: Moon,
    jumuah: Sun,
  };
  return (
    <>
      <div className="hero">
        <div className="hero-brand">
          {c.logo && <ImageFile path={p + '/content/' + c.logo + '/image'} />}
          <span>{c.name}</span>
        </div>
        <p>
          {local.toLocaleDateString('en-GB', {
            weekday: 'long',
            day: 'numeric',
            month: 'long',
            timeZone: zone,
          })}{' '}
          · {local.toLocaleTimeString('en-GB', { timeZone: zone })}
        </p>
        <div className="timers">
          {next && (
            <div>
              <span>Next Azan · {next.key}</span>
              <strong>{countdown(next.azan - time / 1000)}</strong>
            </div>
          )}
          {iq && (
            <div>
              <span>Iqamat · {iq.key}</span>
              <strong>{countdown(iq.iqamat - time / 1000)}</strong>
            </div>
          )}
        </div>
      </div>
      <div className="quick">
        {[
          ['announcement', 'New announcement', MessagesSquare],
          ['poster', 'Add poster', Plus],
          ...(!editor ? [['preview', 'Preview TV', Tv]] : []),
        ].map(([key, label, Icon]: any) => (
          <Link to={'/' + key} key={key}>
            <Icon />
            {label}
          </Link>
        ))}
      </div>
      <div className="columns">
        <section>
          <div className="between">
            <h2>Today’s prayers</h2>
            {!editor && (
              <Link to="/prayers">
                Timetable <ChevronRight />
              </Link>
            )}
          </div>
          <div className="prayer head">
            <span>Prayer</span>
            <span>Azan</span>
            <span>Iqamat</span>
          </div>
          {lines.map(({ key, clock, iq }) => {
            const Icon = icons[key];
            return (
              <div
                key={key}
                className={'prayer ' + (key === next?.key ? 'next' : '')}
              >
                <span>
                  <Icon />
                  {key === 'jumuah' ? 'Jumu’ah' : key}
                </span>
                <b>{clock}</b>
                <b>{iq || '—'}</b>
              </div>
            );
          })}
          <small>
            {day.source} · {zone} · Ishraq {day.times.ishraq}
          </small>
        </section>
        <div className="stack">
          <section>
            <div className="between">
              <h2>TV displays</h2>
              <Link to="/devices">
                {devices.filter((x) => x.online).length} of {devices.length}{' '}
                online <ChevronRight />
              </Link>
            </div>
            {!devices.length && <Empty>No TVs paired yet.</Empty>}
            {devices.map((d) => (
              <div className="line" key={d.id}>
                <Tv />
                <div className="grow">
                  <b>{d.name}</b>
                  <small>
                    {d.online ? '' : 'Last known · '}
                    {d.report.state || 'Awaiting status'}{' '}
                    {items.find((i) => i.id === d.report.content_id)?.title}
                  </small>
                </div>
                <Status on={d.online} />
              </div>
            ))}
          </section>
          <section>
            <div className="between">
              <h2>Coming up</h2>
              <Link to="/calendar">
                Schedule <ChevronRight />
              </Link>
            </div>
            {!upcoming.length && <Empty>No upcoming content scheduled.</Empty>}
            {upcoming.slice(0, 6).map((r) => (
              <div className="line" key={r.id}>
                <CalendarClock />
                <div>
                  <strong>
                    {items.find((i) => i.id === r.content_id)?.title}
                  </strong>
                  <small>
                    {stamp(r.next, zone)} · {r.rule.mode}
                  </small>
                </div>
              </div>
            ))}
          </section>
        </div>
      </div>
    </>
  );
}

function Workspace({ user }: { user: User }) {
  const owner = user.role === 'SUPER_ADMIN',
    editor = user.role === 'MASJID_EDITOR';
  const nav = useNavigate(),
    path = useLocation().pathname.slice(1);
  const [selected, choose] = useState(''),
    [open, menuOpen] = useState(false),
    [notice, setNotice] = useState(''),
    [noticeKind, setNoticeKind] = useState<'ok' | 'err'>('ok'),
    [busy, setBusy] = useState(''),
    [working, setWorking] = useState(false);
  const timer = useRef<number>(0);
  const result = useData('/masjids', 30000),
    sites = (result.data || []) as Site[];
  const site = sites.find((m) => m.id === selected) || sites[0];
  const entries = menu.filter(
    ([key]) =>
      ((key !== 'platform' && key !== 'logins') || owner) &&
      (!editor ||
        [
          'home',
          'poster',
          'announcement',
          'calendar',
          'devices',
          'password',
        ].includes(key)) &&
      (site || ['platform', 'logins', 'password'].includes(key)),
  );
  const page =
    path === 'register' && owner
      ? path
      : entries.find((x) => x[0] === path)?.[0] ||
        (owner ? 'platform' : 'home');
  function notify(msg: string, kind: 'ok' | 'err' = 'ok') {
    clearTimeout(timer.current);
    setNoticeKind(kind);
    setNotice(msg);
    timer.current = window.setTimeout(() => setNotice(''), 6000);
  }
  useEffect(() => {
    menuOpen(false);
    window.scrollTo(0, 0);
  }, [path]);
  useEffect(
    () =>
      queries.getQueryCache().subscribe((e) => {
        if (e.type === 'updated' && e.action.type === 'error')
          notify(e.action.error.message, 'err');
      }),
    [],
  );
  async function act(
    fn: () => Promise<any>,
    message = 'Saved',
    label = 'Saving…',
  ) {
    setBusy(label);
    setWorking(true);
    try {
      const r = await fn();
      await queries.invalidateQueries();
      if (message) notify(message);
      return r ?? true;
    } catch (e) {
      notify((e as Error).message, 'err');
      return null;
    } finally {
      setWorking(false);
      setBusy('');
    }
  }
  if (result.isLoading) return <p className="loading">Opening waqdh…</p>;
  const title =
    page === 'register'
      ? 'Register Masjid'
      : entries.find((x) => x[0] === page)?.[1];
  function render() {
    if (page === 'platform') return <Platform sites={sites} />;
    if (page === 'logins') return <Logins />;
    if (page === 'register') return <Settings create />;
    if (page === 'password') return <Auth change />;
    if (!site)
      return (
        <Empty>Unable to load Masjid. Check your connection and reload.</Empty>
      );
    switch (page) {
      case 'home':
        return <Home />;
      case 'settings':
      case 'themes':
      case 'dhikr':
        return <Settings part={page} />;
      case 'users':
        return <Staff />;
      case 'iqamat':
        return <Iqamat />;
      case 'prayers':
        return <Timetable />;
      case 'activity':
        return <ActivityPage />;
      case 'devices':
        return <Devices />;
      case 'preview':
        return <Preview />;
      case 'calendar':
        return <Calendar />;
      default:
        return <Library kind={page} />;
    }
  }
  const links = entries.map(([key, label, Icon]) => (
    <NavLink
      key={key}
      to={'/' + key}
      className={page === key ? 'selected' : ''}
      onClick={() => menuOpen(false)}
    >
      <Icon />
      {label}
    </NavLink>
  ));
  return (
    <Context.Provider
      value={{ user, site, p: '/m/' + site?.id, act, choose, owner, editor }}
    >
      <div className="shell">
        {open && (
          <button
            className="shade"
            aria-label="Close menu"
            onClick={() => menuOpen(false)}
          />
        )}
        <aside className={open ? 'open' : ''}>
          <div className="between">
            <Brand />
            <button
              className="mobile"
              onClick={() => menuOpen(false)}
              aria-label="Close"
            >
              <X />
            </button>
          </div>
          {site && (
            <select
              aria-label="Current Masjid"
              value={site.id}
              onChange={(e) => {
                choose(e.target.value);
                nav('/home');
              }}
            >
              {sites.map((m) => (
                <option value={m.id} key={m.id}>
                  {m.config.name}
                </option>
              ))}
            </select>
          )}
          <nav>{links}</nav>
          <div className="account">
            <div>
              <b>{user.email}</b>
              <small>{user.role.replaceAll('_', ' ').toLowerCase()}</small>
            </div>
            <button
              aria-label="Sign out"
              title="Sign out"
              onClick={() =>
                act(async () => {
                  await request('/auth/logout', 'POST');
                  clear();
                  nav('/login');
                }, '')
              }
            >
              <LogOut />
            </button>
          </div>
        </aside>
        <main>
          <header>
            <button
              className="mobile"
              aria-label="Open navigation"
              onClick={() => menuOpen(true)}
            >
              <Menu />
            </button>
            <h1>{title}</h1>
            {site && (
              <Link className="topsite" to="/home">
                {site.config.name}
              </Link>
            )}
          </header>
          <div className="body stack" key={page + site?.id}>
            {render()}
          </div>
        </main>
        <nav className="bottom">
          {links.filter((_, i) =>
            [
              'home',
              'calendar',
              'devices',
              editor ? 'announcement' : 'preview',
            ].includes(entries[i][0]),
          )}
          <button onClick={() => menuOpen(true)}>
            <Menu />
            More
          </button>
        </nav>
        {notice && (
          <div className="notice-layer" aria-live="assertive">
            <button
              role="status"
              className={'toast ' + noticeKind}
              onClick={() => setNotice('')}
            >
              {noticeKind === 'err' ? <AlertTriangle /> : <CheckCircle2 />}
              <span>{notice}</span>
              <X className="toast-close" />
            </button>
          </div>
        )}
        {working && (
          <div className="busy-overlay" role="alert" aria-live="assertive">
            <div className="busy-card">
              <Loader2 className="busy-spin" />
              <strong>{busy || 'Working…'}</strong>
              <span>Please wait</span>
            </div>
          </div>
        )}
      </div>
    </Context.Provider>
  );
}

function App() {
  const [user, setUser] = useState<User | null | undefined>(undefined);
  useEffect(() => {
    const logout = () => setUser(null);
    window.addEventListener('signed-out', logout);
    if (location.hash.startsWith('#/reset/')) logout();
    else renew().then(setUser, logout);
    return () => window.removeEventListener('signed-out', logout);
  }, []);
  return user === undefined ? (
    <div className="loading">
      <Brand />
    </div>
  ) : user ? (
    <Workspace user={user} />
  ) : (
    <Auth onLogin={setUser} />
  );
}
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={queries}>
    <HashRouter>
      <App />
    </HashRouter>
  </QueryClientProvider>,
);
if (import.meta.env.PROD && 'serviceWorker' in navigator)
  navigator.serviceWorker.register('/admin/sw.js');
