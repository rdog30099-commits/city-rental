import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boot, issueItems } from './helpers.ts';
import { Outbox, MemoryOutboxStore, ApiFailure, withRetry, createApiClient, type QueuedCommand } from '../packages/shared/src/index.ts';

const FUT = { start: '2028-02-01T08:00:00.000Z', end: '2028-02-01T10:00:00.000Z' };

async function prepared(t: Awaited<ReturnType<typeof boot>>) {
  const org = await t.as('org1@demo.local'), disp = await t.as('disp1@demo.local'), staff = await t.as('staff1@demo.local');
  const c = (await org.req('POST', '/requests', { locationId: 'loc-1', interval: FUT, lines: [{ equipmentTypeId: 'eq-01', quantity: 1 }] }, { 'idempotency-key': 'ob-c' })).json;
  await disp.req('POST', `/requests/${c.id}/commands`, { type: 'confirm' }, { 'if-match': '"1"' });
  return { org, disp, staff, c };
}

test('офлайн: выдача и зависимый возврат уходят после восстановления сети; возврат берёт версию из подтверждения выдачи', async () => {
  const t = await boot();
  try {
    const { staff, c } = await prepared(t);
    const store = new MemoryOutboxStore();
    let ob = new Outbox(store, staff.user.id);
    const items = issueItems(c.lines);
    const issue = await ob.enqueue(c.id, 2, { type: 'issue', code: c.code, items });
    await ob.enqueue(c.id, 3 /* предположение; заменится версией из подтверждения */, { type: 'return', code: c.code, items }, issue.id);

    let online = false;
    const send = async (q: QueuedCommand, version: number) => {
      if (!online) throw new ApiFailure(0, null);
      return staff.api.command(q.requestId, q.command, version, q.id);
    };
    assert.deepEqual(await ob.flush(send), { sent: 0, stopped: 'network' });
    // «закрыли приложение»: новый экземпляр над тем же хранилищем
    ob = new Outbox(store, staff.user.id);
    assert.equal((await ob.list()).length, 2);
    assert.equal(ob.hasUnsynced(await ob.list()), true);
    online = true;
    const r = await ob.flush(send);
    assert.equal(r.sent, 2);
    const row = t.db.prepare('SELECT status, version FROM requests WHERE id = ?').get(c.id) as any;
    assert.deepEqual({ ...row }, { status: 'returned', version: 4 });
    assert.equal(ob.hasUnsynced(await ob.list()), false);
  } finally { await t.close(); }
});

test('потеря ответа: повтор с тем же ключом даёт тот же результат, одна запись в журнале', async () => {
  const t = await boot();
  try {
    const { staff, c } = await prepared(t);
    const ob = new Outbox(new MemoryOutboxStore(), staff.user.id);
    await ob.enqueue(c.id, 2, { type: 'issue', code: c.code, items: issueItems(c.lines) });
    let dropResponse = true;
    const send = async (q: QueuedCommand, v: number) => {
      const res = await staff.api.command(q.requestId, q.command, v, q.id); // сервер записал
      if (dropResponse) { dropResponse = false; throw new ApiFailure(0, null); } // ответ потерян
      return res;
    };
    assert.equal((await ob.flush(send)).stopped, 'network');
    assert.equal((await ob.flush(send)).sent, 1);
    const n = (sql: string) => (t.db.prepare(sql).get(c.id) as any).n;
    assert.equal(n("SELECT COUNT(*) n FROM audit WHERE request_id=? AND action='issue'"), 1);
    assert.equal(n("SELECT COUNT(*) n FROM acts WHERE request_id=?"), 1);
    assert.equal(n('SELECT version n FROM requests WHERE id=?'), 3);
  } finally { await t.close(); }
});

test('412: команда ждёт решения; зависимая не уходит; повтор с новой версией и новым ключом', async () => {
  const t = await boot();
  try {
    const { staff, disp, c } = await prepared(t);
    const ob = new Outbox(new MemoryOutboxStore(), staff.user.id);
    const items = issueItems(c.lines);
    const issue = await ob.enqueue(c.id, 2, { type: 'issue', code: c.code, items });
    const ret = await ob.enqueue(c.id, 3, { type: 'return', code: c.code, items }, issue.id);
    await disp.req('POST', `/requests/${c.id}/commands`, { type: 'note', note: 'изменено' }, { 'if-match': '"2"' });
    const send = (q: QueuedCommand, v: number) => staff.api.command(q.requestId, q.command, v, q.id);
    const r1 = await ob.flush(send);
    assert.equal(r1.stopped, 'conflict');
    let list = await ob.list();
    const conflicted = list.find((x) => x.id === issue.id)!;
    assert.equal(conflicted.state, 'conflict');
    assert.equal(conflicted.conflict!.current.version, 3);
    assert.equal(list.find((x) => x.id === ret.id)!.state, 'pending', 'зависимая ждёт');
    const fresh = await ob.resolveResend(issue.id);
    assert.notEqual(fresh.id, issue.id, 'новый ключ');
    assert.equal(fresh.expectedVersion, 3);
    const r2 = await ob.flush(send);
    assert.equal(r2.sent, 2);
    list = await ob.list();
    assert.ok(list.filter((x) => x.state === 'done').length === 2);
    assert.equal((t.db.prepare('SELECT status FROM requests WHERE id=?').get(c.id) as any).status, 'returned');
  } finally { await t.close(); }
});

test('401 останавливает очередь; очередь привязана к владельцу', async () => {
  const store = new MemoryOutboxStore();
  const a = new Outbox(store, 'u-staff-1');
  const b = new Outbox(store, 'u-staff-2');
  await a.enqueue('r1', 1, { type: 'confirm' });
  assert.equal((await b.list()).length, 0, 'чужая очередь недоступна');
  const r = await a.flush(async () => { throw new ApiFailure(401, { error: { code: 'unauthorized', message: 'x' } }); });
  assert.equal(r.stopped, 'auth');
  assert.equal((await a.list())[0]!.state, 'pending', 'команда сохранена до повторного входа');
  await a.resolveCancel('nope');
  await store.clear('u-staff-1');
  assert.equal((await a.list()).length, 0);
});

test('ограниченный повтор: растущая задержка и остановка на нерetraбельной ошибке', async () => {
  const delays: number[] = [];
  let n = 0;
  const v = await withRetry(async () => { if (++n < 3) throw new ApiFailure(503, null); return 'ok'; }, { sleep: async (ms) => { delays.push(ms); }, baseMs: 100 });
  assert.equal(v, 'ok');
  assert.deepEqual(delays, [100, 200]);
  await assert.rejects(withRetry(async () => { throw new ApiFailure(422, null); }, { sleep: async () => { throw new Error('не должен ждать'); } }));
  let calls = 0;
  await assert.rejects(withRetry(async () => { calls++; throw new ApiFailure(0, null); }, { attempts: 3, sleep: async () => {} }));
  assert.equal(calls, 3);
});

test('API-клиент: устаревший ответ можно отменить через AbortController', async () => {
  const t = await boot();
  try {
    const org = await t.as('org1@demo.local');
    const api = createApiClient({ baseUrl: `${t.base}/api/v1`, getToken: () => org.token });
    const ac = new AbortController();
    const p = api.catalog({ locationId: 'loc-1', ...FUT, signal: ac.signal });
    ac.abort();
    await assert.rejects(p, (e: Error) => e.name === 'AbortError');
  } finally { await t.close(); }
});
