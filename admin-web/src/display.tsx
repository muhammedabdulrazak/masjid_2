import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  CalendarClock,
  Copy,
  Pause,
  Play,
  Plus,
  Trash2,
  Monitor,
  Camera,
  RefreshCw,
  Radio,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import {
  useApp,
  useData,
  useInfo,
  Field,
  Weekdays,
  Empty,
  fields,
  request,
  getBlob,
  ImageFile,
  stamp,
  prayers,
  themes,
  type Data,
} from './api';
import { Status } from './api';
import { Link } from 'react-router-dom';

const fits = ['contain', 'cover', 'stretch', 'center'];
function ScheduleForm({
  item,
  close,
  immediate = false,
}: {
  item: Data;
  close: () => void;
  immediate?: boolean;
}) {
  const { p, site, act, editor } = useApp();
  const devices = useData(p + '/devices').data || [];
  const [mode, setMode] = useState(immediate ? 'now' : 'once');
  async function submit(e: FormEvent<HTMLFormElement>) {
    const form = new FormData(e.currentTarget),
      f = fields(e);
    const rule = {
      content_id: item.id,
      mode,
      start: f.start || null,
      end: f.end || null,
      duration: +f.duration,
      interval: f.interval ? Number(f.interval) : null,
      weekdays: form.getAll('day').map(Number),
      targets: form.getAll('target'),
      priority: +f.priority,
      window_start: f.window_start || null,
      window_end: f.window_end || null,
      prayer: f.prayer || 'fajr',
      anchor: f.anchor || 'azan',
      offset: +f.offset || 0,
      interruption: f.interruption,
      missed: f.missed || 'skip',
      expiry: f.expiry || 'finish',
      purge: (mode === 'now' || mode === 'once') && !!form.get('purge'),
    };
    if (
      await act(
        () => request(p + '/schedules', 'POST', rule),
        'Queued. Check device history for acknowledgement.',
        'Sending to TV…',
      )
    )
      close();
  }
  return (
    <form className="stack inset" onSubmit={submit}>
      <h3>
        {immediate ? 'Display now' : 'Schedule'} · {item.title}
      </h3>
      <p>Times use {site.config.timezone}. Prayer displays take priority.</p>
      <div className="gridform">
        {!immediate && (
          <>
            <Field
              name="mode"
              options={['once', 'interval', 'daily', 'weekly', 'prayer']}
              label="Repeat"
              onChange={(e: any) => setMode(e.target.value)}
            />
            <Field
              name="start"
              label={mode === 'prayer' ? 'Active from' : 'Start'}
              type="datetime-local"
              required
            />
            <Field name="end" label="End (optional)" type="datetime-local" />
            {mode === 'interval' && (
              <Field
                name="interval"
                label="Start to start (seconds)"
                type="number"
                value={600}
                required
              />
            )}
            {mode === 'prayer' && (
              <>
                <Field name="prayer" label="Prayer" options={prayers} />
                <Field
                  name="anchor"
                  label="Relative to"
                  options={['azan', 'iqamat', 'salah_end']}
                />
                <Field
                  name="offset"
                  label="Minutes before (−) or after (+)"
                  type="number"
                  value={-10}
                  min={-720}
                  max={720}
                />
              </>
            )}
            {['interval', 'prayer'].includes(mode) && (
              <>
                <Field label="Window opens" name="window_start" type="time" />
                <Field label="Window closes" name="window_end" type="time" />
              </>
            )}
            <Field
              name="missed"
              label="Missed display"
              options={['skip', 'catch_up']}
            />
            <Field
              name="expiry"
              label="At end of schedule"
              options={['finish', 'stop']}
            />
          </>
        )}
        <Field
          name="duration"
          label="Duration (seconds)"
          type="number"
          min={3}
          max={86400}
          value={30}
          required
        />
        <Field
          name="priority"
          label="Priority"
          type="number"
          value={5}
          min={0}
          max={editor ? 10 : 100}
          required
        />
        <Field
          name="interruption"
          label="If interrupted"
          options={['resume', 'skip', 'reschedule']}
        />
      </div>
      {['weekly', 'interval', 'prayer'].includes(mode) && <Weekdays />}
      {(immediate || mode === 'once') && (
        <label className="toggle">
          <input type="checkbox" name="purge" />
          Delete this poster automatically after it is shown
        </label>
      )}
      <fieldset>
        <legend>TVs · leave empty for all</legend>
        <div className="row">
          {devices.map((d) => (
            <label key={d.id}>
              <input type="checkbox" name="target" value={d.id} />
              {d.name}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="row">
        <button className="primary">
          {immediate ? 'Send to TV' : 'Create schedule'}
        </button>
        <button type="button" onClick={close}>
          Cancel
        </button>
      </div>
    </form>
  );
}
// Downscale and re-encode a large poster in the browser before upload, so it
// stays well under the server/platform request limits and uploads quickly.
// Transparent areas are flattened onto white (posters are opaque anyway).
async function compressImage(
  file: File,
  maxDim = 2000,
  quality = 0.85,
): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('no canvas');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close?.();
  return await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('compress failed'))),
      'image/jpeg',
      quality,
    ),
  );
}

export function Library({ kind }: { kind: string }) {
  const { p, act, editor } = useApp();
  const url = p + '/content',
    rows =
      useData(url).data?.filter(
        (i) =>
          i.kind === kind ||
          (!editor && kind === 'poster' && i.kind === 'logo'),
      ) || [];
  const [selected, select] = useState(''),
    [action, set] = useState(''),
    [image, preview] = useState('');
  useEffect(
    () => () => {
      if (image) URL.revokeObjectURL(image);
    },
    [image],
  );
  function show(id: string, what: string) {
    select(id);
    set(what);
  }
  return (
    <>
      <section>
        <h2>
          {kind === 'announcement'
            ? 'Write announcement'
            : kind === 'qr'
              ? 'Upload donation QR code'
              : 'Upload media'}
        </h2>
        <form
          className="stack"
          onSubmit={async (e) => {
            e.preventDefault();
            const form = e.currentTarget,
              f = new FormData(form);
            const file = f.get('file');
            if (
              file instanceof File &&
              file.size > 0 &&
              /^image\//.test(file.type)
            ) {
              try {
                const small = await compressImage(file);
                if (small.size < file.size)
                  f.set(
                    'file',
                    small,
                    file.name.replace(/\.[^.]+$/, '') + '.jpg',
                  );
              } catch {
                /* keep original if the browser can't compress */
              }
            }
            if (
              await act(
                () => request(url, 'POST', f),
                'Added to library',
                'Uploading…',
              )
            ) {
              form.reset();
              preview('');
            }
          }}
        >
          <div className="gridform">
            <Field label="Title" name="title" required maxLength={140} />
            {kind === 'poster' && !editor ? (
              <Field name="kind" label="Type" options={['poster', 'logo']} />
            ) : (
              <input type="hidden" name="kind" value={kind} />
            )}
            {kind !== 'announcement' && (
              <>
                <Field
                  label="JPEG, PNG or WebP · large images are compressed automatically"
                  name="file"
                  type="file"
                  required
                  accept="image/jpeg,image/png,image/webp"
                  onChange={(e: any) =>
                    preview(
                      e.target.files.length
                        ? URL.createObjectURL(e.target.files[0])
                        : '',
                    )
                  }
                />
                <Field name="fit" label="Image fit" options={fits} />
              </>
            )}
          </div>
          {image && <img className="thumb" src={image} alt="Upload preview" />}
          <Field
            label={kind === 'announcement' ? 'Message' : 'Description'}
            name="description"
            type="textarea"
            maxLength={3000}
            required={kind === 'announcement'}
          />
          <div>
            <button className="primary">
              <Plus />
              Add to library
            </button>
          </div>
        </form>
      </section>
      {!rows.length && <Empty>Your library is empty.</Empty>}
      {rows.map((i) => (
        <section key={i.id}>
          <div className="line">
            {i.image && (
              <div className="thumbnail">
                <ImageFile path={url + '/' + i.id + '/image'} alt={i.title} />
              </div>
            )}
            <div className="grow">
              <h2>{i.title}</h2>
              <p>{i.description}</p>
              <small>
                {i.kind} · {stamp(i.created)} ·{' '}
                {i.enabled ? 'Enabled' : 'Disabled'}{' '}
                {i.image &&
                  ' · ' +
                    i.image.width +
                    ' × ' +
                    i.image.height +
                    ' · ' +
                    Math.ceil(i.image.size / 1024) +
                    ' KB'}
              </small>
            </div>
          </div>
          <div className="row">
            {i.enabled && i.kind !== 'logo' && (
              <>
                {!editor && (
                  <button className="primary" onClick={() => show(i.id, 'now')}>
                    <Play />
                    Display now
                  </button>
                )}
                <button onClick={() => show(i.id, 'schedule')}>
                  <CalendarClock />
                  Schedule
                </button>
              </>
            )}
            <button onClick={() => show(i.id, 'edit')}>Edit</button>
            <button
              onClick={() =>
                act(
                  () => request(url + '/' + i.id + '/duplicate', 'POST'),
                  'Duplicated',
                )
              }
            >
              <Copy />
              Duplicate
            </button>
            <button
              className="danger"
              onClick={() => {
                if (confirm('Delete ' + i.title + '?'))
                  act(() => request(url + '/' + i.id, 'DELETE'), 'Deleted');
              }}
            >
              <Trash2 />
              Delete
            </button>
          </div>
          {selected === i.id &&
            (action === 'edit' ? (
              <form
                className="stack inset"
                onSubmit={async (e) => {
                  const f = fields(e);
                  if (
                    await act(() =>
                      request(url + '/' + i.id, 'PUT', {
                        ...f,
                        enabled: !!f.enabled,
                      }),
                    )
                  )
                    select('');
                }}
              >
                <Field name="title" label="Title" value={i.title} required />
                <Field
                  name="description"
                  type="textarea"
                  label="Description"
                  value={i.description}
                />
                {i.image && (
                  <Field name="fit" label="Fit" options={fits} value={i.fit} />
                )}
                <label>
                  <input
                    name="enabled"
                    type="checkbox"
                    defaultChecked={i.enabled}
                  />
                  Enabled
                </label>
                <div className="row">
                  <button>Save</button>
                  <button type="button" onClick={() => select('')}>
                    Cancel
                  </button>
                </div>
              </form>
            ) : (
              <ScheduleForm
                key={action}
                item={i}
                immediate={action === 'now'}
                close={() => select('')}
              />
            ))}
        </section>
      ))}
    </>
  );
}

export function Calendar() {
  const { p, site, user, editor, act } = useApp();
  const url = p + '/schedules',
    items = useData(p + '/content').data || [];
  const zone = site.config.timezone;
  const key = (iso: string) =>
    new Date(iso).toLocaleDateString('sv-SE', { timeZone: zone });
  const today = key(new Date().toISOString());
  const [month, setMonth] = useState(today.slice(0, 7)),
    [selected, select] = useState('');
  const rows = useData(url + '?month=' + month, 30000).data || [];
  const [y, m] = month.split('-').map(Number);
  const offset = (new Date(y, m - 1, 1).getDay() + 6) % 7;
  const days = Array.from(
    { length: new Date(y, m, 0).getDate() },
    (_, i) => month + '-' + String(i + 1).padStart(2, '0'),
  );
  const matches = (r: Data, d: string) => !!r.calendar[d];
  function move(n: number) {
    select('');
    setMonth(new Date(y, m - 1 + n, 1).toLocaleDateString('sv-SE').slice(0, 7));
  }
  return (
    <>
      <section>
        <div className="between">
          <button aria-label="Previous month" onClick={() => move(-1)}>
            <ChevronLeft />
          </button>
          <h2>
            {new Date(y, m - 1, 1).toLocaleDateString('en', {
              month: 'long',
              year: 'numeric',
            })}
          </h2>
          <button aria-label="Next month" onClick={() => move(1)}>
            <ChevronRight />
          </button>
        </div>
        <div className="calendar">
          {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((l, i) => (
            <b key={i}>{l}</b>
          ))}
          {days.map((d, i) => (
            <button
              key={d}
              className={
                (selected === d ? 'chosen ' : '') + (today === d ? 'today' : '')
              }
              style={i === 0 ? { gridColumnStart: offset + 1 } : undefined}
              onClick={() => select(selected === d ? '' : d)}
            >
              {i + 1}
              {rows.some((r) => matches(r, d)) && <i />}
            </button>
          ))}
        </div>
        <small>
          Dots mark scheduled days in {zone}. Select a day to see its first
          start time.
        </small>
      </section>
      <div className="between">
        <h2>{selected || 'All schedules'}</h2>
        <Link to="/poster">Schedule a poster</Link>
      </div>
      {!rows.length && (
        <Empty>Choose a poster or announcement to schedule it.</Empty>
      )}
      {rows
        .filter((r) => !selected || matches(r, selected))
        .map((r) => (
          <section key={r.id}>
            <div className="between">
              <h2>{items.find((i) => i.id === r.content_id)?.title}</h2>
              <span>
                {!r.enabled ? 'Paused' : r.rule.mode} · {r.rule.duration}s
              </span>
            </div>
            {selected && (
              <strong>First start {stamp(r.calendar[selected], zone)}</strong>
            )}
            <p>
              Next {stamp(r.next, zone)} · Last {stamp(r.last, zone)} ·{' '}
              {r.count} completed
            </p>
            <small>
              {r.rule.targets.length || 'All'} TVs · Priority {r.rule.priority}{' '}
              · {r.rule.interruption} on interruption
            </small>
            {(!editor || r.author === user.id) && (
              <div className="row">
                <button
                  onClick={() =>
                    act(() =>
                      request(url + '/' + r.id, 'PUT', { active: !r.enabled }),
                    )
                  }
                >
                  {r.enabled ? <Pause /> : <Play />}
                  {r.enabled ? 'Pause' : 'Resume'}
                </button>
                <button
                  className="danger"
                  onClick={() => {
                    if (confirm('Cancel schedule?'))
                      act(
                        () => request(url + '/' + r.id, 'DELETE'),
                        'Cancelled',
                      );
                  }}
                >
                  Cancel
                </button>
              </div>
            )}
          </section>
        ))}
    </>
  );
}

function DeviceForm({ device, done }: { device?: Data; done?: () => void }) {
  const { p, act } = useApp();
  return (
    <form
      className="gridform"
      onSubmit={async (e) => {
        const form = e.currentTarget,
          f = fields(e);
        const data = {
          name: f.name,
          location: f.location,
          code: f.code?.replaceAll(' ', ''),
          options: { ...device?.options, orientation: f.orientation || null },
        };
        if (
          await act(
            () =>
              request(
                p + '/devices' + (device ? '/' + device.id : ''),
                device ? 'PUT' : 'POST',
                data,
              ),
            device ? 'Device saved' : 'Pairing assigned',
          )
        ) {
          form.reset();
          done?.();
        }
      }}
    >
      {!device && (
        <Field
          name="code"
          label="8-digit pairing code"
          inputMode="numeric"
          autoComplete="off"
          required
        />
      )}
      <Field name="name" label="TV name" value={device?.name} required />
      <Field name="location" label="Location" value={device?.location} />
      <Field
        label="Orientation"
        name="orientation"
        options={['', 'portrait', 'landscape']}
        value={device?.options.orientation}
      />
      <button className="primary">{device ? 'Save TV' : 'Pair TV'}</button>
    </form>
  );
}

function Controls({ d }: { d: Data }) {
  const { p, act, site } = useApp();
  const url = p + '/devices/' + d.id;
  const commands = useData(p + '/commands?device=' + d.id, 3000).data || [];
  function send(action: string, options?: Data) {
    return act(
      () => request(url + '/commands', 'POST', { action, options }),
      'Command queued',
    );
  }
  return (
    <div className="stack inset">
      <div className="row">
        {[
          ['status', 'Request status'],
          ['sync', 'Synchronize'],
          ['refresh', 'Refresh configuration'],
          ['stop', 'Stop announcement'],
          ['dashboard', 'Return to dashboard'],
          ['screenshot', 'Request screenshot'],
        ].map(([key, label]) => (
          <button
            disabled={
              !d.active ||
              !d.paired ||
              (key === 'screenshot' && !d.report.screenshot)
            }
            key={key}
            onClick={() => send(key)}
          >
            {key === 'screenshot' && <Camera />}
            {label}
          </button>
        ))}
      </div>
      <form
        className="gridform"
        onSubmit={(e) => {
          const f = fields(e);
          const bool = (v: string) => (v ? v === 'enabled' : null);
          send('configure', {
            theme: f.theme || null,
            orientation: f.orientation || null,
            volume: f.volume ? Number(f.volume) : null,
            scheduled: bool(f.scheduled),
            beep: bool(f.beep),
          });
        }}
      >
        <Field
          label="Theme"
          name="theme"
          options={['', ...themes]}
          value={d.options.theme}
        />
        <Field
          label="Orientation"
          name="orientation"
          options={['', 'portrait', 'landscape']}
          value={d.options.orientation}
        />
        <Field
          label="Volume 0–100"
          name="volume"
          type="number"
          min={0}
          max={100}
          value={d.options.volume}
        />
        {['beep', 'scheduled'].map((k) => (
          <Field
            key={k}
            label={k === 'beep' ? 'Azan audio' : 'Scheduled content'}
            name={k}
            options={['', 'enabled', 'disabled']}
            value={
              d.options[k] === undefined
                ? ''
                : d.options[k]
                  ? 'enabled'
                  : 'disabled'
            }
          />
        ))}
        <button className="primary">Apply to TV</button>
      </form>
      <details>
        <summary>Edit TV identity</summary>
        <DeviceForm device={d} />
      </details>
      <div className="row">
        <button
          disabled={!d.paired}
          onClick={() =>
            act(() => request(url + '/active', 'PUT', { active: !d.active }))
          }
        >
          {d.active ? 'Deactivate' : 'Activate'}
        </button>
        <button
          disabled={!d.paired}
          className="danger"
          onClick={() => {
            if (
              confirm(
                'Revoke this TV credential? A new pairing code will be required.',
              )
            )
              act(() => request(url, 'DELETE'), 'Revoked');
          }}
        >
          Revoke device
        </button>
      </div>
      {d.captured && (
        <details>
          <summary>Last screenshot · {stamp(d.captured)}</summary>
          <ImageFile path={url + '/screenshot?t=' + d.captured} />
        </details>
      )}
      <h3>Command history</h3>
      <div className="scroll">
        {commands.map((r) => (
          <div key={r.id} className="between line">
            <span>
              {r.action} · {stamp(r.due, site.config.timezone)}
            </span>
            <b>
              {r.status} {r.error}
            </b>
          </div>
        ))}
      </div>
    </div>
  );
}
export function Devices() {
  const { p, editor } = useApp();
  const rows = useData(p + '/devices', 5000).data || [];
  const [active, set] = useState('');
  return (
    <>
      {!editor && (
        <section>
          <h2>Add TV device</h2>
          <p>
            Open{' '}
            <a href="/tv/?online" target="_blank" rel="noreferrer">
              this pairing screen
            </a>{' '}
            on the TV, then enter its code here.
          </p>
          <DeviceForm />
        </section>
      )}
      {!rows.length && <Empty>No TVs registered.</Empty>}
      {rows.map((d) => (
        <section key={d.id}>
          <div className="between">
            <h2>
              <Monitor /> {d.name}
            </h2>
            <Status on={d.online} />
          </div>
          <p>
            {d.location} ·{' '}
            {d.paired ? d.report.state || 'Waiting for heartbeat' : 'Unpaired'}{' '}
            · {stamp(d.heartbeat)}
          </p>
          <small>
            {d.report.orientation} {d.report.theme} · Config{' '}
            {d.report.version || '—'} · App {d.report.app || '—'} · Synced{' '}
            {stamp(d.report.synced)}
          </small>
          {!editor && (
            <div className="row">
              <button onClick={() => set(active === d.id ? '' : d.id)}>
                {active === d.id ? 'Hide controls' : 'Controls & history'}
              </button>
              <Link to={'/preview?tv=' + d.id}>Preview</Link>
            </div>
          )}
          {!editor && active === d.id && <Controls d={d} />}
        </section>
      ))}
    </>
  );
}
function Screen({ id }: { id: string }) {
  const { p, site } = useApp(),
    frame = useRef<HTMLIFrameElement>(null);
  const [ready, set] = useState(false);
  const { data, refetch } = useInfo(p + '/devices/' + id + '/preview', 3000);
  const [error, fail] = useState(false);
  const images = useRef(new Map<string, Promise<Blob>>());
  useEffect(() => {
    const element = frame.current;
    if (!ready || !element?.parentElement) return;
    const observer = new ResizeObserver(([entry]) => {
      element.style.transform =
        'scale(' + entry.contentRect.width / element.offsetWidth + ')';
    });
    observer.observe(element.parentElement);
    return () => observer.disconnect();
  }, [ready, data?.config.orientation]);
  useEffect(() => {
    if (!data || !ready) return;
    let live = true;
    const cache = images.current;
    for (const key of cache.keys()) {
      if (key !== data.content?.id && key !== data.config.logo)
        cache.delete(key);
    }
    const fetchImage = (key?: string) => {
      if (!key) return null;
      if (!cache.has(key)) {
        cache.set(
          key,
          getBlob(p + '/content/' + key + '/image').catch((error) => {
            cache.delete(key);
            throw error;
          }),
        );
      }
      return cache.get(key);
    };
    Promise.all([
      fetchImage(
        data.content?.kind === 'announcement' ? undefined : data.content?.id,
      ),
      fetchImage(data.config.logo),
    ])
      .then(([media, brand]) => {
        if (live) {
          fail(false);
          frame.current?.contentWindow?.postMessage(
            { type: 'preview', data, media, brand },
            location.origin,
          );
        }
      })
      .catch(() => {
        if (live) fail(true);
      });
    return () => {
      live = false;
    };
  }, [data, ready, p]);
  if (!data) return <p>Loading…</p>;
  const d = data.device,
    r = d.report,
    wide = data.config.orientation === 'landscape';
  return (
    <div className="preview">
      <div className={'screen ' + (wide ? 'landscape' : '')}>
        <iframe
          title="Synchronized TV rendering"
          src="/tv/?preview"
          ref={frame}
          onLoad={() => set(true)}
        />
      </div>
      <section>
        <div className="between">
          <h2>
            <Radio /> Synchronized preview
          </h2>
          <button aria-label="Refresh preview" onClick={() => refetch()}>
            <RefreshCw />
          </button>
        </div>
        <p>
          Recreated from settings, prayer times and the latest device report.
          This is not a live video feed.
        </p>
        {error && <p role="alert">Unable to load preview media.</p>}
        <Status on={d.online} />
        <h3>{d.online ? 'Confirmed by TV' : 'Last known TV state'}</h3>
        <strong>
          {r.state || 'No report yet'} {data.content?.title}
        </strong>
        <p>
          {r.theme} · {r.orientation}
        </p>
        <small>Heartbeat {stamp(d.heartbeat, site.config.timezone)}</small>
        <small>Device time {stamp(r.timestamp, site.config.timezone)}</small>
        <small>Last sync {stamp(r.synced, site.config.timezone)}</small>
        <small>
          Version {r.version || '—'} of {data.version} · App {r.app || '—'}
        </small>
        <small>
          Content {r.content_id || '—'} · Slide {r.slide || '—'}
        </small>
        {(!d.online || r.version !== data.version) && (
          <p>Current settings may differ from the last report.</p>
        )}
        {d.captured && (
          <>
            <h3>Captured {stamp(d.captured)}</h3>
            <ImageFile
              path={p + '/devices/' + id + '/screenshot?t=' + d.captured}
            />
          </>
        )}
      </section>
    </div>
  );
}
export function Preview() {
  const { p } = useApp(),
    devices = useData(p + '/devices').data || [];
  const [id, set] = useState(
    new URLSearchParams(location.hash.split('?')[1]).get('tv') || '',
  );
  const key = devices.find((d) => d.id === id)?.id || devices[0]?.id;
  if (!key)
    return (
      <section>
        <Empty>Pair a display to preview it.</Empty>
        <Link to="/devices">Add TV device</Link>
      </section>
    );
  return (
    <>
      <label>
        Display
        <select value={key} onChange={(e) => set(e.target.value)}>
          {devices.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </select>
      </label>
      <Screen id={key} key={key} />
    </>
  );
}
