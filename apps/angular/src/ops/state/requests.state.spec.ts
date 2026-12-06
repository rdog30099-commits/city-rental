import type { RequestDto } from '../../../../../packages/shared/src/index';
import { Requests, initialState, requestsReducer, selectCounters, selectJournal, selectQueue, adapter } from './requests.state';

const req = (id: string, over: Partial<RequestDto> = {}): RequestDto => ({
  id, version: 1, status: 'pending', ownerId: 'o', locationId: 'loc-1', interval: { start: '2028-01-01T08:00:00.000Z', end: '2028-01-01T10:00:00.000Z' },
  lines: [{ equipmentTypeId: 'eq-01', quantity: 1 }], note: null, code: 'KIT-' + id, issuedVersion: null, createdAt: '', updatedAt: '2028-01-01T00:00:00.000Z', ...over,
});
const load = (items: RequestDto[]) => requestsReducer(initialState, Requests.loadSuccess({ items, cursor: 7 }));

describe('requests reducer', () => {
  it('нормализует по ID и запоминает курсор', () => {
    const s = load([req('a'), req('b')]);
    expect(s.ids.length).toBe(2);
    expect(s.cursor).toBe(7);
  });

  it('событие или ответ со старой версией не затирает новую', () => {
    let s = load([req('a', { version: 3, status: 'confirmed' })]);
    s = requestsReducer(s, Requests.upsert({ request: req('a', { version: 2, status: 'pending' }) }));
    expect(s.entities['a']!.version).toBe(3);
    s = requestsReducer(s, Requests.upsert({ request: req('a', { version: 4, status: 'issued' }) }));
    expect(s.entities['a']!.status).toBe('issued');
  });

  it('оптимистичное подтверждение откатывается при нехватке остатка', () => {
    let s = load([req('a')]);
    s = requestsReducer(s, Requests.command({ id: 'a', command: { type: 'confirm' }, version: 1, key: 'k' }));
    expect(s.entities['a']!.status).toBe('confirmed');
    s = requestsReducer(s, Requests.commandShortage({ id: 'a', shortages: [{ equipmentTypeId: 'eq-01', requested: 2, available: 0 }] }));
    expect(s.entities['a']!.status).toBe('pending');
    expect(s.shortages['a']!.length).toBe(1);
  });

  it('конфликт версий: берётся актуальная версия сервера и показывается причина', () => {
    let s = load([req('a')]);
    s = requestsReducer(s, Requests.command({ id: 'a', command: { type: 'confirm' }, version: 1, key: 'k' }));
    s = requestsReducer(s, Requests.commandConflict({ id: 'a', current: req('a', { version: 3, status: 'rejected' }), message: 'Заявка изменилась' }));
    expect(s.entities['a']!.version).toBe(3);
    expect(s.entities['a']!.status).toBe('rejected');
    expect(s.conflict!.message).toBe('Заявка изменилась');
    expect(s.previous['a']).toBeUndefined();
    s = requestsReducer(s, Requests.dismissConflict());
    expect(s.conflict).toBeNull();
  });
});

describe('selectors', () => {
  const state = { requests: adapter.setAll([req('a'), req('b', { status: 'confirmed', locationId: 'loc-2', updatedAt: '2028-02-01T00:00:00.000Z' }), req('c', { status: 'confirmed' })], initialState) };

  it('счётчики по статусам', () => {
    const c = selectCounters(state);
    expect(c['pending']).toBe(1);
    expect(c['confirmed']).toBe(2);
  });
  it('очередь фильтруется по статусу и площадке', () => {
    expect(selectQueue.projector(Object.values(state.requests.entities) as RequestDto[], { status: 'confirmed', locationId: 'loc-1' }).map((r) => r.id)).toEqual(['c']);
  });
  it('журнал — по убыванию времени изменения', () => {
    expect(selectJournal(state)[0]!.id).toBe('b');
  });
});
