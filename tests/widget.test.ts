import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mountWidget, parseShiftEvent, summarize, SCHEMA_VERSION, SHIFT_EVENT, readSession, writeSession, clearSession, homeFor } from '../packages/shared/src/index.ts';

class Target {
  private l = new Map<string, Set<(e: { detail: unknown }) => void>>();
  addEventListener(t: string, f: (e: { detail: unknown }) => void) { (this.l.get(t) ?? this.l.set(t, new Set()).get(t)!).add(f); }
  removeEventListener(t: string, f: (e: { detail: unknown }) => void) { this.l.get(t)?.delete(f); }
  emit(t: string, detail: unknown) { this.l.get(t)?.forEach((f) => f({ detail })); }
  count(t: string) { return this.l.get(t)?.size ?? 0; }
}

test('событие с версией схемы меняет фильтр; чужая версия и мусор отбрасываются', () => {
  assert.deepEqual(parseShiftEvent({ schema: SCHEMA_VERSION, locationId: 'loc-1' }), { schema: SCHEMA_VERSION, locationId: 'loc-1' });
  assert.equal(parseShiftEvent({ schema: 1, locationId: 'loc-1' }), null);
  assert.equal(parseShiftEvent({ schema: SCHEMA_VERSION, locationId: '' }), null);
  assert.equal(parseShiftEvent(null), null);
  assert.equal(parseShiftEvent('x'), null);
});

test('виджет: данные доходят до фильтра, подписка снимается и не дублируется при повторном монтировании', async () => {
  const target = new Target();
  const got: string[] = [];
  const host = { load: async () => {}, target, onFilter: (l: string) => got.push(l), onFallback: () => assert.fail('не должен падать') };
  const off1 = await mountWidget(host);
  target.emit(SHIFT_EVENT, { schema: SCHEMA_VERSION, locationId: 'loc-2' });
  assert.deepEqual(got, ['loc-2']);
  off1();
  assert.equal(target.count(SHIFT_EVENT), 0, 'подписка очищена');
  target.emit(SHIFT_EVENT, { schema: SCHEMA_VERSION, locationId: 'loc-3' });
  assert.deepEqual(got, ['loc-2'], 'после очистки событие не доставляется');
  const off2 = await mountWidget(host);
  assert.equal(target.count(SHIFT_EVENT), 1, 'один подписчик после повторного монтирования');
  off2();
});

test('виджет недоступен: ошибка загрузки и тайм-аут включают запасное представление, подписки нет', async () => {
  const target = new Target();
  const reasons: string[] = [];
  const bad = { target, onFilter: () => {}, onFallback: (r: string) => reasons.push(r) };
  await mountWidget({ ...bad, load: async () => { throw new Error('ChunkLoadError'); } });
  await mountWidget({ ...bad, load: () => new Promise(() => {}), timeoutMs: 20 });
  assert.deepEqual(reasons, ['ChunkLoadError', 'timeout']);
  assert.equal(target.count(SHIFT_EVENT), 0);
});

test('сводка смены считает просрочку по времени', () => {
  const items = [
    { locationId: 'a', status: 'issued', interval: { end: '2027-01-01T10:00:00.000Z' } },
    { locationId: 'a', status: 'issued', interval: { end: '2027-01-01T20:00:00.000Z' } },
    { locationId: 'a', status: 'confirmed', interval: { end: '2027-01-01T10:00:00.000Z' } },
    { locationId: 'b', status: 'issued', interval: { end: '2020-01-01T10:00:00.000Z' } },
  ];
  assert.deepEqual(summarize(items, 'a', new Date('2027-01-01T12:00:00.000Z')), { locationId: 'a', confirmed: 1, issued: 2, overdue: 1 });
});

test('сессии по ролям: вход в другой кабинет не выбрасывает из первого', () => {
  const mem = new Map<string, string>();
  const s = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) };
  const u = (role: string) => ({ id: role, name: role, role, locationIds: [] });
  writeSession({ token: 'o', user: u('organizer') }, s);
  writeSession({ token: 'd', user: u('dispatcher') }, s);
  assert.equal(readSession(s, 'organizer')!.token, 'o');
  assert.equal(readSession(s, 'dispatcher')!.token, 'd');
  assert.equal(readSession(s, 'staff'), null, 'для роли без входа сессии нет');
  assert.equal(readSession(s, null)!.token, 'd', 'вне кабинета — последний вход');
  clearSession(s, 'dispatcher');
  assert.equal(readSession(s, 'dispatcher'), null);
  assert.equal(readSession(s, 'organizer')!.token, 'o', 'выход из одного кабинета не трогает другой');
  clearSession(s, 'organizer', true);
  assert.equal(mem.size, 0);
});

test('единая сессия: запись, чтение, очистка; битые данные не ломают', () => {
  const mem = new Map<string, string>();
  const s = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) };
  assert.equal(readSession(s), null);
  writeSession({ token: 't', user: { id: 'u', name: 'N', role: 'staff', locationIds: ['loc-1'] } }, s);
  assert.equal(readSession(s)!.user.role, 'staff');
  mem.set('rental.session.v1', '{bad');
  assert.equal(readSession(s), null);
  clearSession(s);
  assert.equal(mem.size, 0);
  assert.equal(homeFor('dispatcher'), '/ops/requests');
  assert.equal(homeFor('staff'), '/field/tasks');
  assert.equal(homeFor('organizer'), '/catalog');
});
