import { useEffect, useState, useRef } from 'react';
import { Data, prayers, request, image, native } from './data';
import { field, Props } from './forms';

function Schedule({
  data,
  save,
  go,
  item,
  rule,
}: { item: Data; rule?: Data } & Props) {
  const [r, set] = useState<Data>(
    rule || {
      content_id: item.id,
      mode: 'now',
      duration: 30,
      priority: 5,
      interval: 600,
      weekdays: [],
      prayer: 'maghrib',
      anchor: 'azan',
      offset: -5,
      missed: 'skip',
      interruption: 'resume',
      finish: false,
      temporary: false,
    },
  );
  const f = field(r, set),
    instant = ['now', 'hold'].includes(r.mode);
  return (
    <form
      className="stack"
      onSubmit={async (e) => {
        e.preventDefault();
        if (await save('schedule', { id: rule?.id, rule: r })) go('Schedules');
      }}
    >
      <h2>
        {rule ? 'Edit schedule' : 'Present or schedule'} · {item.title}
      </h2>
      <p className="tip">
        Times use {data.config.timezone}. Hold lasts until stopped. Prayer
        phases take priority.
      </p>
      <div className="gridform">
        {f('mode', 'Mode', [
          'now',
          'hold',
          'once',
          'interval',
          'daily',
          'weekly',
          'prayer',
        ])}
        {r.mode !== 'hold' &&
          f('duration', 'Seconds', 'number', {
            min: 1,
            max: 86400,
            required: true,
          })}
        {!instant &&
          f('startLocal', 'Start', 'datetime-local', { required: true })}
        {f('endLocal', 'End / expiry', 'datetime-local')}
        {r.mode === 'interval' &&
          f('interval', 'Repeat every (seconds)', 'number', {
            min: r.duration,
          })}
        {r.mode === 'prayer' && (
          <>
            {f('prayer', 'Prayer', prayers)}
            {f('anchor', 'Relative to', ['azan', 'iqamat', 'salah_end'])}
            {f('offset', 'Minutes before (−) or after (+)', 'number')}
          </>
        )}
        {['interval', 'prayer'].includes(r.mode) && (
          <>
            {f('from', 'Window opens', 'time')}
            {f('until', 'Window closes', 'time')}
          </>
        )}
        {f('priority', 'Priority · 0–100', 'number', { min: 0, max: 100 })}
        {f('interruption', 'Interruption', ['resume', 'skip', 'reschedule'])}
        {!instant && f('missed', 'Missed displays', ['skip', 'catch_up'])}
        {f('finish', 'Finish after end time', 'check')}
        {instant &&
          f('temporary', 'Delete after completion if unused', 'check')}
      </div>
      {['interval', 'weekly', 'prayer'].includes(r.mode) && (
        <div className="row">
          {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((day, i) => (
            <label key={day}>
              <input
                type="checkbox"
                checked={r.weekdays.includes(i)}
                onChange={(e) =>
                  set({
                    ...r,
                    weekdays: e.target.checked
                      ? [...r.weekdays, i]
                      : r.weekdays.filter((d: number) => d !== i),
                  })
                }
              />
              {day}
            </label>
          ))}
        </div>
      )}
      <button className="primary">
        {instant ? 'Display now' : 'Save schedule'}
      </button>
    </form>
  );
}
export function Media(props: Props & { page: string }) {
  const { data, save, page } = props;
  const blank = {
    kind: 'poster',
    title: '',
    description: '',
    enabled: true,
    fit: 'contain',
    language: 'en',
    size: 5,
  };
  const [item, set] = useState<Data>(blank),
    [file, choose] = useState<File>(),
    [src, show] = useState(''),
    [progress, track] = useState(0);
  const [active, open] = useState<Data>();
  const f = field(item, set);
  useEffect(() => {
    if (!file) {
      show('');
      return;
    }
    const url = URL.createObjectURL(file);
    show(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  const byId = (id: string) => data.library.find((i: Data) => i.id === id);
  const present = (item: Data, rule?: Data) => {
    open({ item, rule });
    window.scrollTo(0, 0);
  };
  return (
    <>
      {active && (
        <section className="stack">
          <Schedule
            {...props}
            key={active.item.id + (active.rule?.id || '')}
            {...active}
            item={active.item}
            go={(s) => {
              open(undefined);
              props.go(s);
            }}
          />
          <button onClick={() => open(undefined)}>Cancel</button>
        </section>
      )}
      {page === 'Library' && (
        <>
          <section>
            <form
              className="stack"
              key={item.id || 'new'}
              onSubmit={async (e) => {
                e.preventDefault();
                const form = e.currentTarget;
                if (
                  await save(
                    file ? 'upload' : 'content',
                    { item, id: item.id },
                    file,
                    track,
                  )
                ) {
                  form.reset();
                  choose(undefined);
                  set(blank);
                  track(0);
                }
              }}
            >
              <h2>{item.id ? 'Edit details' : 'Posters, notices & images'}</h2>
              <div className="gridform">
                {f(
                  'kind',
                  'Type',
                  ['poster', 'announcement', 'qr', 'logo', 'background'],
                  {
                    disabled: !!item.id,
                    onChange: (e: any) => {
                      set({ ...item, kind: e.target.value });
                      choose(undefined);
                    },
                  },
                )}
                {f('title', 'Title', 'text', {
                  required: true,
                  maxLength: 140,
                })}
                {item.kind !== 'announcement' ? (
                  <>
                    <label>
                      JPEG, PNG or WebP · 10 MiB
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        required={!item.id}
                        onChange={(e) => {
                          const val = e.target.files?.[0];
                          if (val && val.size > 10485760) {
                            alert('Select a smaller image');
                            e.target.value = '';
                            choose(undefined);
                          } else choose(val);
                        }}
                      />
                    </label>
                    {f('fit', 'Image fit', [
                      'contain',
                      'cover',
                      'center',
                      'stretch',
                    ])}
                  </>
                ) : (
                  <>
                    {f('language', 'Language', ['en', 'ml', 'ar'])}
                    {f('size', 'Text size', 'number', { min: 2, max: 10 })}
                  </>
                )}
              </div>
              {src && <img className="thumb" src={src} alt="Selected image" />}
              {f(
                'description',
                item.kind === 'announcement' ? 'Message' : 'Description',
                'area',
                { required: item.kind === 'announcement', maxLength: 3000 },
              )}
              {f('enabled', 'Enabled', 'check')}
              {progress > 0 && <progress value={progress} max={100} />}
              <button className="primary">
                {item.id ? 'Save changes' : 'Add to library'}
              </button>
              {item.id && (
                <button
                  type="button"
                  onClick={() => {
                    set(blank);
                    choose(undefined);
                  }}
                >
                  Cancel editing
                </button>
              )}
            </form>
          </section>
          <div className="columns">
            {data.library.map((i: Data) => (
              <section className="stack" key={i.id}>
                {i.file && (
                  <img
                    className="thumb"
                    src={image(i.id) + '?v=' + data.version}
                    alt={i.title}
                    loading="lazy"
                  />
                )}
                <h2 dir="auto">{i.title}</h2>
                <small>
                  {i.kind} · {i.enabled ? 'Enabled' : 'Disabled'}
                </small>
                <p dir="auto">{i.description}</p>
                <div className="actions">
                  {i.enabled &&
                    ['poster', 'qr', 'announcement'].includes(i.kind) && (
                      <button className="primary" onClick={() => present(i)}>
                        Display / schedule
                      </button>
                    )}
                  <button
                    onClick={() => {
                      set(i);
                      choose(undefined);
                      open(undefined);
                      window.scrollTo(0, 0);
                    }}
                  >
                    Edit
                  </button>
                  <button
                    onClick={() =>
                      confirm('Delete this item?') &&
                      save('delete', { id: i.id })
                    }
                  >
                    Delete
                  </button>
                </div>
              </section>
            ))}
          </div>
        </>
      )}
      {page === 'Schedules' && (
        <>
          <section className="stack">
            <div className="between">
              <h2>Schedules</h2>
              <button className="primary" onClick={() => props.go('Library')}>
                Choose content
              </button>
            </div>
            <button onClick={() => save('stop', {})}>
              Stop current presentations
            </button>
            {data.schedules.map((r: Data) => (
              <div className="stack strip" key={r.id}>
                <b>
                  {byId(r.content_id)?.title} · {r.mode}
                </b>
                <small>
                  {r.startLocal || new Date(r.start * 1000).toLocaleString()}{' '}
                  {r.endLocal && ' – ' + r.endLocal} ·{' '}
                  {r.enabled ? 'Enabled' : 'Paused'}
                </small>
                <div className="actions">
                  <button onClick={() => present(byId(r.content_id), r)}>
                    Edit schedule
                  </button>
                  <button onClick={() => save('pause', { id: r.id })}>
                    {r.enabled ? 'Pause' : 'Resume'}
                  </button>
                  <button
                    onClick={() =>
                      confirm('Remove schedule?') &&
                      save('cancel', { id: r.id })
                    }
                  >
                    Remove
                  </button>
                </div>
              </div>
            ))}
          </section>
          <section className="stack">
            <h2>Playback history</h2>
            {data.history
              .slice()
              .reverse()
              .map((x: Data) => (
                <div key={x.id}>
                  <b>{x.title}</b>
                  <small>
                    {new Date(x.at * 1000).toLocaleString()} · {x.status}
                  </small>
                </div>
              ))}
          </section>
        </>
      )}
    </>
  );
}

export function Preview({ data }: Props) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [ready, start] = useState(false),
    [shot, set] = useState(''),
    [fault, error] = useState(false);
  const d = data.snapshot,
    wide = d.config.orientation === 'landscape';
  useEffect(() => {
    const el = frame.current!;
    const ob = new ResizeObserver(() => {
      el.style.transform =
        'scale(' + el.parentElement!.clientWidth / el.offsetWidth + ')';
    });
    ob.observe(el.parentElement!);
    return () => ob.disconnect();
  }, [wide]);
  useEffect(() => {
    if (!ready) return;
    let active = true;
    const blob = async (id: string) =>
      id ? (await fetch(image(id))).blob() : null;
    Promise.all([
      blob(d.content?.file && d.content.id),
      blob(d.config.logo),
      blob(d.config.background),
    ])
      .then(([media, brand, background]) => {
        if (active)
          frame.current?.contentWindow?.postMessage(
            { type: 'preview', data: d, media, brand, background },
            location.origin,
          );
      })
      .catch(() => error(true));
    return () => {
      active = false;
    };
  }, [d, ready]);
  return (
    <section className="stack">
      <h2>Synchronized preview · {d.report.state || 'Waiting for TV'}</h2>
      <div className={'screen ' + (wide ? 'landscape' : '')}>
        <iframe
          title="Synchronized preview"
          src="/tv/?preview"
          ref={frame}
          onLoad={() => start(true)}
        />
      </div>
      <p>
        Recreated from TV time, settings and latest report. {d.config.theme} ·{' '}
        {d.config.orientation}
      </p>
      {!native && (
        <button
          onClick={() => {
            error(false);
            set('/api/screenshot?t=' + Date.now());
          }}
        >
          Capture actual app display
        </button>
      )}
      {fault && <p>Capture or preview image unavailable</p>}
      {shot && (
        <img
          className="pic"
          alt="Actual application screenshot"
          src={shot}
          onError={() => error(true)}
        />
      )}
    </section>
  );
}
