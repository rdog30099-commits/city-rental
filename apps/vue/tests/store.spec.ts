import { makeStore, api, withTimeout } from '../src/store/index.ts';
import { db } from '../src/db.ts';
import { ApiFailure, writeSession } from '../../../packages/shared/src/index.ts';

const user = { id: 'u-staff-1', name: 'S', role: 'staff', locationIds: ['loc-1'] };
beforeEach(async () => { await db.outbox.clear(); await db.shift.clear(); localStorage.clear(); writeSession({ token: 't', user }); });

test('enqueue пишет в IndexedDB до отправки; после «перезапуска» очередь восстанавливается в getters', async () => {
  const off = vi.spyOn(api, 'command').mockRejectedValue(new ApiFailure(0, null));
  const s1 = makeStore();
  await s1.dispatch('sync/enqueue', { request: { id: 'r1', version: 2 }, command: { type: 'issue', code: 'KIT-1', items: [] } });
  expect(await db.outbox.count()).toBe(1);
  expect(s1.getters['sync/unsynced']).toBe(1);
  const s2 = makeStore(); // «закрыли и открыли приложение»
  await s2.dispatch('sync/refresh');
  expect(s2.getters['sync/unsynced']).toBe(1);
  expect(s2.getters['sync/statusText']).toMatch(/Сохранено на устройстве|Ожидает отправки/);
  off.mockRestore();
});

test('flush: после восстановления сети команда уходит один раз с тем же ключом идемпотентности', async () => {
  const calls: string[] = [];
  vi.spyOn(api, 'command').mockImplementation(async (id, _c, v, key) => { calls.push(key); return { id, version: v + 1, status: 'issued' } as any; });
  vi.spyOn(api, 'fieldTasks').mockResolvedValue({ items: [], cursor: 0 });
  const s = makeStore();
  const q = await s.dispatch('sync/enqueue', { request: { id: 'r1', version: 2 }, command: { type: 'issue', code: 'K', items: [] } });
  // enqueue уже запустил отправку в фоне: ждём её завершения, а не вызываем flush поверх идущего
  await vi.waitFor(() => expect(s.getters['sync/unsynced']).toBe(0));
  await s.dispatch('sync/flush'); // повторный flush ничего не отправляет
  expect(calls).toEqual([q.id]);
});

test('снимок смены привязан к владельцу и не содержит токена', async () => {
  vi.spyOn(api, 'fieldTasks').mockResolvedValue({ items: [{ id: 'r1', version: 2, status: 'confirmed', code: 'K', locationId: 'loc-1', interval: { start: 'a', end: 'b' }, lines: [], ownerId: 'secret', note: 'x' } as any], cursor: 5 });
  const s = makeStore();
  await s.dispatch('shift/load');
  const snap = await db.shift.get('u-staff-1');
  expect(snap!.items[0]).not.toHaveProperty('ownerId');
  expect(JSON.stringify(snap)).not.toContain('"t"');
  expect(await db.shift.get('u-staff-2')).toBeUndefined();
});

test('тайм-аут превращается в сетевую ошибку', async () => {
  await expect(withTimeout(new Promise(() => {}), 10)).rejects.toMatchObject({ status: 0 });
});

test('миграция Dexie: команда в состоянии sending возвращается в pending и не теряется', async () => {
  const { FieldDb } = await import('../src/db.ts');
  const name = 'mig-' + Math.random();
  const Dexie = (await import('dexie')).default;
  const old = new Dexie(name); old.version(1).stores({ outbox: 'id, ownerId, requestId' });
  await old.table('outbox').put({ id: 'c1', requestId: 'r1', ownerId: 'u', state: 'sending', command: { type: 'confirm' } });
  old.close();
  const fresh = new FieldDb(name);
  expect((await fresh.outbox.get('c1'))!.state).toBe('pending');
});
