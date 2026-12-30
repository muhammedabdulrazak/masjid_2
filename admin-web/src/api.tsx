import {
  useState,
  useEffect,
  createContext,
  useContext,
  type ReactNode,
  type FormEvent,
} from 'react';
import { QueryClient, useQuery } from '@tanstack/react-query';
export type Data = Record<string, any>;
export type User = {
  id: string;
  email: string;
  role: 'SUPER_ADMIN' | 'MASJID_ADMIN' | 'MASJID_EDITOR';
  tenant: string | null;
};
export type Site = {
  id: string;
  config: Data;
  active: boolean;
  version: number;
};
export const queries = new QueryClient({
  defaultOptions: {
    queries: { retry: false, refetchOnWindowFocus: true, staleTime: 2000 },
  },
});
let token = '';
let refreshing: Promise<User> | null = null;
export async function session(
  path = 'refresh',
  body: Data = {},
): Promise<User> {
  const result = await request('/auth/' + path, 'POST', body, false);
  token = result.access;
  return result.user;
}
export function renew() {
  if (!refreshing) {
    const run = () => session();
    refreshing = (
      navigator.locks ? navigator.locks.request('masjid-refresh', run) : run()
    ).finally(() => (refreshing = null));
  }
  return refreshing;
}
export function clear() {
  token = '';
  queries.clear();
  window.dispatchEvent(new Event('signed-out'));
}
export async function request(
  path: string,
  method = 'GET',
  body?: unknown,
  retry = true,
  blob = false,
): Promise<any> {
  const headers: Record<string, string> = { 'X-Masjid': '1' };
  if (token) headers.Authorization = 'Bearer ' + token;
  if (body && !(body instanceof FormData))
    headers['Content-Type'] = 'application/json';
  const res = await fetch('/api' + path, {
    method,
    headers,
    body: body instanceof FormData ? body : JSON.stringify(body),
    cache: 'no-store',
  });
  if (res.status === 401 && retry) {
    try {
      await renew();
    } catch {
      clear();
      throw Error('Sign in again');
    }
    return request(path, method, body, false, blob);
  }
  if (!res.ok)
    throw Error(
      (await res.json().catch(() => ({}))).detail ||
        'Request failed. Try again.',
    );
  return blob ? res.blob() : res.json();
}
export const getBlob = (path: string): Promise<Blob> =>
  request(path, 'GET', undefined, true, true);
export function useData(path: string, interval?: number) {
  return useQuery<Data[]>({
    queryKey: [path],
    queryFn: () => request(path),
    enabled: !!path,
    refetchInterval: interval,
  });
}
export function useInfo(path: string, interval?: number) {
  return useQuery<Data>({
    queryKey: [path],
    queryFn: () => request(path),
    enabled: !!path,
    refetchInterval: interval,
  });
}
export function ImageFile({ path, alt = '' }: { path: string; alt?: string }) {
  const [src, set] = useState('');
  useEffect(() => {
    let live = true,
      url = '';
    getBlob(path)
      .then((blob) => {
        if (live) {
          url = URL.createObjectURL(blob);
          set(url);
        }
      })
      .catch(() => set(''));
    return () => {
      live = false;
      URL.revokeObjectURL(url);
    };
  }, [path]);
  return src ? <img src={src} alt={alt} /> : null;
}
export async function download(path: string, name: string) {
  const url = URL.createObjectURL(await getBlob(path));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
export const Context = createContext<{
  user: User;
  site: Site;
  p: string;
  act: (
    fn: () => Promise<any>,
    message?: string,
    label?: string,
  ) => Promise<any>;
  choose: (id: string) => void;
  owner: boolean;
  editor: boolean;
}>(null!);
export const useApp = () => useContext(Context);
export function useClock() {
  const [time, set] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => set(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  return time;
}
export function stamp(raw: string, zone?: string) {
  return raw
    ? new Date(raw).toLocaleString('en-GB', {
        timeZone: zone,
        dateStyle: 'medium',
        timeStyle: 'short',
      })
    : '—';
}
export function fields(event: FormEvent<HTMLFormElement>) {
  event.preventDefault();
  return Object.fromEntries(new FormData(event.currentTarget)) as Record<
    string,
    string
  >;
}
export function Field({
  label,
  name,
  type = 'text',
  value,
  required = false,
  options,
  children,
  ...props
}: {
  label: string;
  name: string;
  type?: string;
  value?: any;
  required?: boolean;
  options?: string[];
  children?: ReactNode;
  [key: string]: any;
}) {
  const attrs = { name, required, defaultValue: value ?? '', ...props };
  const [reveal, setReveal] = useState(false);
  const isPassword = type === 'password';
  return (
    <label>
      {label}
      {children ||
        (options ? (
          <select {...attrs}>
            {options.map((o) => (
              <option key={o} value={o}>
                {o.replaceAll('_', ' ') || 'Use default'}
              </option>
            ))}
          </select>
        ) : type === 'textarea' ? (
          <textarea {...attrs} />
        ) : isPassword ? (
          <span className="password-field">
            <input type={reveal ? 'text' : 'password'} {...attrs} />
            <button
              type="button"
              className="reveal"
              onClick={() => setReveal((r) => !r)}
              aria-label={reveal ? 'Hide password' : 'Show password'}
              title={reveal ? 'Hide password' : 'Show password'}
            >
              {reveal ? (
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 10 8 10 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24" />
                  <path d="M1 1l22 22M6.61 6.61A13.5 13.5 0 0 0 2 12s3 8 10 8a9.74 9.74 0 0 0 5.39-1.61" />
                </svg>
              ) : (
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                  <circle cx="12" cy="12" r="3" />
                </svg>
              )}
            </button>
          </span>
        ) : (
          <input type={type} {...attrs} />
        ))}
    </label>
  );
}
export const themes = [
  'navy',
  'slate',
  'emerald',
  'crimson',
  'heritage',
  'mihrab',
];
export function Status({ on }: { on: boolean }) {
  return (
    <span className={'status ' + (on ? 'on' : '')}>
      {on ? 'Online' : 'Offline'}
    </span>
  );
}
export const prayers = ['fajr', 'dhuhr', 'asr', 'maghrib', 'isha', 'jumuah'];
export const keys = [
  'fajr',
  'sunrise',
  'dhuhr',
  'asr',
  'maghrib',
  'isha',
  'jumuah',
  'ishraq',
];
export function Weekdays() {
  return (
    <fieldset className="days">
      <legend>Weekdays</legend>
      {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((x, i) => (
        <label key={x}>
          <input type="checkbox" name="day" value={i} />
          {x}
        </label>
      ))}
    </fieldset>
  );
}
export function Empty({ children }: { children: ReactNode }) {
  return <p className="empty">{children}</p>;
}
