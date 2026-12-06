// NgRx: заявки нормализованы по ID (EntityAdapter). Серверное состояние отделено от локального и вычисляемого.
import { createActionGroup, createFeatureSelector, createReducer, createSelector, emptyProps, on, props } from '@ngrx/store';
import { createEntityAdapter, type EntityState } from '@ngrx/entity';
import type { CommandDto, RequestDto, ServerEvent } from '../../../../../packages/shared/src/index';

export type Shortage = { equipmentTypeId: string; requested: number; available: number };
export type Conflict = { id: string; current: RequestDto; message: string };

export interface RequestsState extends EntityState<RequestDto> {
  loading: boolean;
  error: string;
  cursor: number;
  filter: { status: string; locationId: string };
  previous: Record<string, RequestDto>; // для отката оптимистичного изменения
  conflict: Conflict | null;
  shortages: Record<string, Shortage[]>;
  streamOnline: boolean;
}

export const adapter = createEntityAdapter<RequestDto>({ selectId: (r) => r.id, sortComparer: (a, b) => a.interval.start.localeCompare(b.interval.start) || a.id.localeCompare(b.id) });

export const initialState: RequestsState = adapter.getInitialState({
  loading: false, error: '', cursor: 0, filter: { status: '', locationId: '' }, previous: {}, conflict: null, shortages: {}, streamOnline: false,
});

export const Requests = createActionGroup({
  source: 'Requests',
  events: {
    load: emptyProps(),
    'load success': props<{ items: RequestDto[]; cursor: number }>(),
    'load failure': props<{ message: string }>(),
    'start stream': emptyProps(),
    'stop stream': emptyProps(),
    'stream status': props<{ online: boolean }>(),
    'event received': props<{ event: ServerEvent }>(),
    upsert: props<{ request: RequestDto }>(),
    'set filter': props<{ status?: string; locationId?: string }>(),
    command: props<{ id: string; command: CommandDto; version: number; key: string }>(),
    'command success': props<{ request: RequestDto }>(),
    'command conflict': props<{ id: string; current: RequestDto; message: string }>(),
    'command shortage': props<{ id: string; shortages: Shortage[] }>(),
    'command failure': props<{ id: string; message: string }>(),
    'dismiss conflict': emptyProps(),
  },
});

/** Ожидаемый статус после команды — для мгновенного отображения; при отказе откатывается. */
const OPTIMISTIC: Partial<Record<CommandDto['type'], RequestDto['status']>> = { confirm: 'confirmed', reject: 'rejected' };

export const requestsReducer = createReducer(
  initialState,
  on(Requests.load, (s) => ({ ...s, loading: true, error: '' })),
  on(Requests.loadSuccess, (s, { items, cursor }) => adapter.setAll(items, { ...s, loading: false, cursor })),
  on(Requests.loadFailure, (s, { message }) => ({ ...s, loading: false, error: message })),
  on(Requests.streamStatus, (s, { online }) => ({ ...s, streamOnline: online })),
  // событие со старой или равной версией игнорируется
  on(Requests.eventReceived, (s, { event }) => ({ ...s, cursor: Math.max(s.cursor, event.eventId) })),
  on(Requests.upsert, (s, { request }) => {
    const cur = s.entities[request.id];
    return cur && cur.version >= request.version ? s : adapter.upsertOne(request, s);
  }),
  on(Requests.setFilter, (s, f) => ({ ...s, filter: { status: f.status ?? s.filter.status, locationId: f.locationId ?? s.filter.locationId } })),
  on(Requests.command, (s, { id, command }) => {
    const cur = s.entities[id];
    const next = OPTIMISTIC[command.type];
    if (!cur || !next) return { ...s, shortages: { ...s.shortages, [id]: [] } };
    return adapter.updateOne({ id, changes: { status: next } }, { ...s, previous: { ...s.previous, [id]: cur }, shortages: { ...s.shortages, [id]: [] } });
  }),
  on(Requests.commandSuccess, (s, { request }) => {
    const { [request.id]: _drop, ...previous } = s.previous;
    return adapter.upsertOne(request, { ...s, previous });
  }),
  // конфликт версий: возвращаем сервером присланную актуальную версию, объясняем причину (введённые данные остаются в форме)
  on(Requests.commandConflict, (s, { id, current, message }) => {
    const { [id]: _drop, ...previous } = s.previous;
    return adapter.upsertOne(current, { ...s, previous, conflict: { id, current, message } });
  }),
  // нехватка остатков: откат UI к предыдущему состоянию
  on(Requests.commandShortage, (s, { id, shortages }) => {
    const prev = s.previous[id];
    const { [id]: _drop, ...previous } = s.previous;
    return prev ? adapter.upsertOne(prev, { ...s, previous, shortages: { ...s.shortages, [id]: shortages } }) : { ...s, previous, shortages: { ...s.shortages, [id]: shortages } };
  }),
  on(Requests.commandFailure, (s, { id, message }) => {
    const prev = s.previous[id];
    const { [id]: _drop, ...previous } = s.previous;
    return prev ? adapter.upsertOne(prev, { ...s, previous, error: message }) : { ...s, previous, error: message };
  }),
  on(Requests.dismissConflict, (s) => ({ ...s, conflict: null })),
);

// ---------- селекторы: очередь, счётчики, журнал ----------
export const selectFeature = createFeatureSelector<RequestsState>('requests');
const { selectAll, selectEntities } = adapter.getSelectors(selectFeature);
export const selectFilter = createSelector(selectFeature, (s) => s.filter);
export const selectQueue = createSelector(selectAll, selectFilter, (all, f) =>
  all.filter((r) => (!f.status || r.status === f.status) && (!f.locationId || r.locationId === f.locationId)));
export const selectCounters = createSelector(selectAll, (all) => {
  const c: Record<string, number> = { pending: 0, confirmed: 0, rejected: 0, cancelled: 0, issued: 0, returned: 0 };
  for (const r of all) c[r.status] = (c[r.status] ?? 0) + 1;
  return c;
});
export const selectJournal = createSelector(selectAll, (all) => [...all].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id)).slice(0, 200));
export const selectById = (id: string) => createSelector(selectEntities, (e) => e[id]);
export const selectConflict = createSelector(selectFeature, (s) => s.conflict);
export const selectShortages = (id: string) => createSelector(selectFeature, (s) => s.shortages[id] ?? []);
export const selectLoading = createSelector(selectFeature, (s) => s.loading);
export const selectError = createSelector(selectFeature, (s) => s.error);
export const selectStreamOnline = createSelector(selectFeature, (s) => s.streamOnline);
