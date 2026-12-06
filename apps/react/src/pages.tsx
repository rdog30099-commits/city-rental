import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { ApiFailure, formatInZone, utcToZoned, zonedToUtc, type RequestDto, type ServerEvent } from '../../../packages/shared/src/index.ts';
import { Link, match, useQueryState, useRouter } from './router.tsx';
import { useSession } from './session.tsx';
import { useRemote } from './hooks.ts';
import { dispatch, getDraft, loadSavedDraft, useDraft } from './store.ts';

const STATUS_RU: Record<string, string> = { pending: 'Ожидает', confirmed: 'Подтверждена', rejected: 'Отклонена', cancelled: 'Отменена', issued: 'Выдана', returned: 'Возвращена' };

function Async<T>({ r, retry, children, emptyText }: { r: ReturnType<typeof useRemote<T>>['r']; retry: () => void; children: (d: T) => React.ReactNode; emptyText: string }) {
  if (r.state === 'loading') return <div>{r.stale ? children(r.stale) : null}<p role="status">Загрузка…</p></div>;
  if (r.state === 'empty') return <p>{emptyText}</p>;
  if (r.state === 'error') return <div role="alert" className="err"><p>{r.message}</p><button type="button" onClick={retry}>Повторить</button>{r.stale ? children(r.stale) : null}</div>;
  return <>{children(r.data)}</>;
}

export function LoginPage() {
  const { signIn } = useSession();
  const [email, setEmail] = useState('org1@demo.local');
  const [password, setPassword] = useState('demo1234');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setError('');
    try { await signIn(email, password); } catch (err) { setError(err instanceof ApiFailure ? err.message : 'Нет связи'); } finally { setBusy(false); }
  }
  return (
    <main>
      <h1>Вход</h1>
      <form onSubmit={submit} className="card" aria-label="Вход">
        <p><label>Email <input value={email} onChange={(e) => setEmail(e.target.value)} type="email" required /></label></p>
        <p><label>Пароль <input value={password} onChange={(e) => setPassword(e.target.value)} type="password" required /></label></p>
        {error && <p role="alert" className="err">{error}</p>}
        <button disabled={busy}>Войти</button>
      </form>
    </main>
  );
}

/** Каталог: площадка и интервал берутся из query string, поэтому состояние переживает обновление и копируется ссылкой. */
export function CatalogPage() {
  const { api } = useSession();
  const locs = useRemote((s) => api.locations(), []);
  const first = locs.r.state === 'ready' ? locs.r.data.items[0] : undefined;
  const [q, setQ] = useQueryState({ locationId: '', start: '', end: '' });
  const locationId = q.locationId || first?.id || '';
  const tz = (locs.r.state === 'ready' && locs.r.data.items.find((l) => l.id === locationId)?.timeZone) || 'UTC';
  const startUtc = q.start ? zonedToUtc(q.start, tz) : '';
  const endUtc = q.end ? zonedToUtc(q.end, tz) : '';
  const validInterval = !!startUtc && !!endUtc && Date.parse(startUtc) < Date.parse(endUtc);
  const cat = useRemote(
    (signal) => (validInterval && locationId ? api.catalog({ locationId, start: startUtc, end: endUtc, signal }) : Promise.resolve({ items: [], next: null, cursor: 0 })),
    [locationId, startUtc, endUtc],
    (d) => validInterval && d.items.length === 0,
  );
  const draft = useDraft();
  return (
    <main>
      <h1>Каталог оборудования</h1>
      <div className="card">
        <label>Площадка{' '}
          <select value={locationId} onChange={(e) => setQ({ locationId: e.target.value })}>
            {locs.r.state === 'ready' && locs.r.data.items.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
        </label>{' '}
        <label>Начало <input type="datetime-local" value={q.start} onChange={(e) => setQ({ start: e.target.value })} /></label>{' '}
        <label>Конец <input type="datetime-local" value={q.end} onChange={(e) => setQ({ end: e.target.value })} /></label>
        <p className="muted">Время указывается в часовом поясе площадки: {tz}.</p>
        {q.start && q.end && !validInterval && <p role="alert" className="err">Начало должно быть раньше конца.</p>}
      </div>
      {!validInterval ? <p>Укажите интервал, чтобы увидеть доступность.</p> : (
        <Async r={cat.r} retry={cat.retry} emptyText="На этой площадке нет оборудования.">
          {(d) => (
            <ul style={{ listStyle: 'none', padding: 0 }}>
              {d.items.map((it) => (
                <li key={it.equipmentTypeId} className="card">
                  <strong><a href={`/catalog/${it.equipmentTypeId}?location=${locationId}&start=${encodeURIComponent(startUtc)}&end=${encodeURIComponent(endUtc)}`}>{it.name}</a></strong>
                  {' — '}доступно {it.available} из {it.total}{' '}
                  <input aria-label={`Количество: ${it.name}`} type="number" min={0} max={it.available} value={draft.lines[it.equipmentTypeId] ?? 0} onChange={(e) => dispatch({ type: 'setQty', id: it.equipmentTypeId, qty: Math.min(Math.max(0, Number(e.target.value) || 0), it.available) })} />
                </li>
              ))}
            </ul>
          )}
        </Async>
      )}
      <ToNewRequest locationId={locationId} start={q.start} end={q.end} />
    </main>
  );
}

function ToNewRequest({ locationId, start, end }: { locationId: string; start: string; end: string }) {
  const { navigate } = useRouter();
  const draft = useDraft();
  const n = Object.keys(draft.lines).length;
  return <button disabled={!n || !locationId || !start || !end} onClick={() => { dispatch({ type: 'patch', patch: { locationId, start, end, step: 2 } }); navigate('/requests/new'); }}>Оформить заявку ({n})</button>;
}

/** Мастер заявки: три шага, черновик в sessionStorage, один ключ идемпотентности на черновик. */
export function NewRequestPage() {
  const { api } = useSession();
  const { navigate } = useRouter();
  const draft = useDraft();
  const [errors, setErrors] = useState<{ field: string; message: string }[]>([]);
  const [shortages, setShortages] = useState<{ equipmentTypeId: string; requested: number; available: number }[]>([]);
  const [busy, setBusy] = useState(false);
  const [fatal, setFatal] = useState('');
  const submitting = useRef(false);
  useEffect(() => { const saved = loadSavedDraft(); if (saved && !Object.keys(getDraft().lines).length) dispatch({ type: 'restore', draft: saved }); }, []);
  const locs = useRemote(() => api.locations(), []);
  const tz = (locs.r.state === 'ready' && locs.r.data.items.find((l) => l.id === draft.locationId)?.timeZone) || 'UTC';

  async function submit() {
    if (submitting.current) return; // защита от двойного клика
    submitting.current = true; setBusy(true); setErrors([]); setShortages([]); setFatal('');
    try {
      const created = await api.createRequest({
        locationId: draft.locationId,
        interval: { start: zonedToUtc(draft.start, tz), end: zonedToUtc(draft.end, tz) },
        lines: Object.entries(draft.lines).map(([equipmentTypeId, quantity]) => ({ equipmentTypeId, quantity })),
        note: draft.note || undefined,
      }, draft.idempotencyKey);
      dispatch({ type: 'reset' });
      navigate(`/requests/${created.id}`);
    } catch (e) {
      if (e instanceof ApiFailure && e.body?.error.fields) { setErrors(e.body.error.fields); dispatch({ type: 'patch', patch: { step: 1 } }); }
      else if (e instanceof ApiFailure && e.body?.error.shortages) setShortages(e.body.error.shortages);
      else setFatal(e instanceof ApiFailure && e.status === 0 ? 'Нет связи. Повторите — заявка не будет создана дважды.' : 'Не удалось создать заявку.');
    } finally { submitting.current = false; setBusy(false); }
  }

  const fieldErr = (f: string) => errors.filter((e) => e.field === f || e.field.startsWith(f + '.'));
  const lineCount = Object.keys(draft.lines).length;
  return (
    <main>
      <h1>Новая заявка</h1>
      <ol aria-label="Шаги" style={{ display: 'flex', gap: 16 }}>
        {['Оборудование', 'Интервал и примечание', 'Проверка'].map((t, i) => <li key={t} aria-current={draft.step === i + 1 ? 'step' : undefined} style={{ fontWeight: draft.step === i + 1 ? 700 : 400 }}>{t}</li>)}
      </ol>
      {draft.step === 1 && (
        <div className="card">
          <p>Выбрано позиций: {lineCount}. <Link to="/catalog">Вернуться в каталог</Link></p>
          {fieldErr('lines').map((e) => <p key={e.field} role="alert" className="err">{e.message}</p>)}
          <button disabled={!lineCount} onClick={() => dispatch({ type: 'patch', patch: { step: 2 } })}>Далее</button>
        </div>
      )}
      {draft.step === 2 && (
        <div className="card">
          <p><label>Начало <input type="datetime-local" value={draft.start} onChange={(e) => dispatch({ type: 'patch', patch: { start: e.target.value } })} /></label></p>
          <p><label>Конец <input type="datetime-local" value={draft.end} onChange={(e) => dispatch({ type: 'patch', patch: { end: e.target.value } })} /></label></p>
          {fieldErr('interval').map((e) => <p key={e.field + e.message} role="alert" className="err">{e.message}</p>)}
          <p><label>Примечание <textarea value={draft.note} maxLength={500} onChange={(e) => dispatch({ type: 'patch', patch: { note: e.target.value } })} /></label></p>
          <button onClick={() => dispatch({ type: 'patch', patch: { step: 1 } })}>Назад</button>{' '}
          <button disabled={!draft.start || !draft.end || draft.start >= draft.end} onClick={() => dispatch({ type: 'patch', patch: { step: 3 } })}>Далее</button>
        </div>
      )}
      {draft.step === 3 && (
        <div className="card">
          <p>Площадка: <strong>{draft.locationId}</strong> ({tz})</p>
          <p>Интервал: {draft.start.replace('T', ' ')} — {draft.end.replace('T', ' ')}</p>
          <ul>{Object.entries(draft.lines).map(([id, q]) => <li key={id}>{id} × {q}</li>)}</ul>
          {draft.note && <p>Примечание: {draft.note}</p>}
          {errors.map((e) => <p key={e.field + e.message} role="alert" className="err">{e.field}: {e.message}</p>)}
          {shortages.map((s) => <p key={s.equipmentTypeId} role="alert" className="err">{s.equipmentTypeId}: нужно {s.requested}, доступно {s.available}</p>)}
          {fatal && <p role="alert" className="err">{fatal}</p>}
          <button onClick={() => dispatch({ type: 'patch', patch: { step: 2 } })}>Назад</button>{' '}
          <button disabled={busy} onClick={submit}>{busy ? 'Отправка…' : 'Создать заявку'}</button>
        </div>
      )}
    </main>
  );
}

export function RequestsPage({ events }: { events: ServerEvent | null }) {
  const { api } = useSession();
  const [q, setQ] = useQueryState({ status: '' });
  const list = useRemote((s) => api.listRequests({ status: q.status || undefined, limit: 100 }), [q.status, events?.eventId], (d) => d.items.length === 0);
  return (
    <main>
      <h1>Мои заявки</h1>
      <label>Статус{' '}
        <select value={q.status} onChange={(e) => setQ({ status: e.target.value })}>
          <option value="">Все</option>
          {Object.entries(STATUS_RU).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </label>
      <Async r={list.r} retry={list.retry} emptyText="Заявок нет.">
        {(d) => <ul style={{ listStyle: 'none', padding: 0 }}>{d.items.map((r) => (
          <li key={r.id} className="card"><Link to={`/requests/${r.id}`}>{r.code}</Link> — {STATUS_RU[r.status]} <span className="muted">v{r.version}</span></li>
        ))}</ul>}
      </Async>
    </main>
  );
}

export function RequestPage({ id, events }: { id: string; events: ServerEvent | null }) {
  const { api } = useSession();
  const { navigate } = useRouter();
  const [rev, setRev] = useState(0);
  const r = useRemote((s) => api.getRequest(id, s), [id, rev, events?.entityId === id ? events.eventId : 0]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  async function cancel(req: RequestDto) {
    setBusy(true); setMsg('');
    try { await api.command(req.id, { type: 'cancel' }, req.version, crypto.randomUUID()); setRev((n) => n + 1); }
    catch (e) { setMsg(e instanceof ApiFailure && e.status === 412 ? 'Заявка изменилась. Данные обновлены.' : e instanceof ApiFailure ? e.message : 'Нет связи'); setRev((n) => n + 1); }
    finally { setBusy(false); }
  }
  if (r.r.state === 'error' && r.r.message === 'Заявка не найдена') return <main><h1>Заявка не найдена</h1><Link to="/requests">К списку</Link></main>;
  return (
    <main>
      <p><button onClick={() => navigate('/requests')}>← К списку</button></p>
      <Async r={r.r} retry={r.retry} emptyText="Нет данных.">
        {(d) => (
          <div className="card">
            <h1>Заявка {d.code}</h1>
            <p data-testid="status">Статус: {STATUS_RU[d.status]} (версия {d.version})</p>
            <p>Интервал: {formatInZone(d.interval.start, 'UTC')} — {formatInZone(d.interval.end, 'UTC')} UTC / {utcToZoned(d.interval.start, 'Asia/Almaty').replace('T', ' ')} местн.</p>
            <ul>{d.lines.map((l) => <li key={l.equipmentTypeId}>{l.equipmentTypeId} × {l.quantity}</li>)}</ul>
            {d.status === 'confirmed' && <p>Покажите код <strong>{d.code}</strong> сотруднику пункта.</p>}
            {msg && <p role="status">{msg}</p>}
            <button disabled={d.status !== 'pending' || busy} onClick={() => cancel(d)}>Отменить заявку</button>
          </div>
        )}
      </Async>
    </main>
  );
}

export function useRoutes(events: ServerEvent | null) {
  const { loc } = useRouter();
  return useMemo(() => {
    if (loc.path === '/catalog') return <CatalogPage />;
    if (loc.path === '/requests') return <RequestsPage events={events} />;
    if (loc.path === '/requests/new') return <NewRequestPage />;
    const m = match('/requests/:id', loc.path);
    if (m) return <RequestPage id={m.id!} events={events} />;
    return <main><h1>Не найдено</h1><Link to="/catalog">В каталог</Link></main>;
  }, [loc.path, loc.search.toString(), events]);
}
