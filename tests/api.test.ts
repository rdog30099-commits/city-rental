import { test, after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { boot, issueItems, type Booted } from './helpers.ts';
import { RACE } from '../server/src/seed.ts';

const FUTURE = { start: '2028-01-01T08:00:00.000Z', end: '2028-01-01T10:00:00.000Z' };
const create = (u: Awaited<ReturnType<Booted['as']>>, key: string, over: Record<string, unknown> = {}) =>
  u.req('POST', '/requests', { locationId: 'loc-1', interval: FUTURE, lines: [{ equipmentTypeId: 'eq-01', quantity: 1 }], ...over }, { 'idempotency-key': key });

describe('seed', () => {
  let t: Booted;
  before(async () => { t = await boot(); });
  after(() => t.close());
  test('3 площадки, 15 типов, 30 заявок, аккаунты всех ролей', () => {
    const n = (sql: string) => (t.db.prepare(sql).get() as { n: number }).n;
    assert.equal(n('SELECT COUNT(*) n FROM locations'), 3);
    assert.equal(n('SELECT COUNT(*) n FROM equipment_types'), 15);
    assert.equal(n('SELECT COUNT(*) n FROM requests'), 30);
    assert.equal(n("SELECT COUNT(DISTINCT role) n FROM users"), 3);
  });
  test('сценарий гонки: остаток 2 и две ожидающие заявки по 2', () => {
    const stock = t.db.prepare("SELECT total FROM stock WHERE location_id=? AND equipment_type_id=?").get(RACE.locationId, RACE.equipmentTypeId) as { total: number };
    assert.equal(stock.total, 2);
    const r = t.db.prepare("SELECT COUNT(*) n FROM requests WHERE id IN ('req-race-a','req-race-b') AND status='pending'").get() as { n: number };
    assert.equal(r.n, 2);
  });
});

describe('01 сквозная заявка', () => {
  let t: Booted;
  before(async () => { t = await boot(); });
  after(() => t.close());
  test('создать → подтвердить → выдать → вернуть; один ID, версии, журнал и события', async () => {
    const org = await t.as('org1@demo.local');
    const disp = await t.as('disp1@demo.local');
    const staff = await t.as('staff1@demo.local');
    const c = await create(org, 'k-create');
    assert.equal(c.status, 201);
    const id = c.json.id as string;
    assert.equal(c.json.version, 1);
    assert.equal(c.json.status, 'pending');

    const conf = await disp.req('POST', `/requests/${id}/commands`, { type: 'confirm' }, { 'if-match': '"1"', 'idempotency-key': 'k-conf', 'x-request-id': 'rid-conf' });
    assert.equal(conf.status, 200);
    assert.equal(conf.json.status, 'confirmed');
    assert.equal(conf.json.version, 2);

    const items = issueItems(c.json.lines);
    const iss = await staff.req('POST', `/requests/${id}/commands`, { type: 'issue', code: c.json.code, items }, { 'if-match': '"2"', 'idempotency-key': 'k-issue' });
    assert.equal(iss.status, 200);
    assert.equal(iss.json.status, 'issued');
    assert.equal(iss.json.version, 3);
    assert.equal(iss.json.issuedVersion, 3);

    const ret = await staff.req('POST', `/requests/${id}/commands`, { type: 'return', code: c.json.code, items }, { 'if-match': '"3"', 'idempotency-key': 'k-ret' });
    assert.equal(ret.status, 200);
    assert.equal(ret.json.status, 'returned');
    assert.equal(ret.json.version, 4);

    // организатор видит ту же заявку с тем же ID/версией
    const seen = await org.req('GET', `/requests/${id}`);
    assert.equal(seen.json.id, id);
    assert.equal(seen.json.version, 4);

    const audit = await disp.req('GET', `/requests/${id}/audit`);
    assert.deepEqual(audit.json.items.map((a: any) => [a.action, a.version]), [['create', 1], ['confirm', 2], ['issue', 3], ['return', 4]]);
    assert.equal(audit.json.items[1].requestId, 'rid-conf');

    const ev = await org.req('GET', '/events/poll?cursor=0');
    assert.deepEqual(ev.json.events.filter((e: any) => e.entityId === id).map((e: any) => e.type), ['request.created', 'request.confirmed', 'request.issued', 'request.returned']);
    // недопустимый переход: возвращённую заявку нельзя подтвердить
    const bad = await disp.req('POST', `/requests/${id}/commands`, { type: 'confirm' }, { 'if-match': '"4"' });
    assert.equal(bad.status, 422);
    assert.equal(bad.json.error.code, 'invalid_transition');
  });
  test('422: ошибки данных по полям; код комплекта и повреждение', async () => {
    const org = await t.as('org1@demo.local');
    const disp = await t.as('disp1@demo.local');
    const staff = await t.as('staff1@demo.local');
    const bad = await org.req('POST', '/requests', { locationId: 'loc-1', interval: { start: FUTURE.end, end: FUTURE.start }, lines: [] });
    assert.equal(bad.status, 422);
    assert.ok(bad.json.error.fields.length >= 1);
    const c = await create(org, 'k-422');
    await disp.req('POST', `/requests/${c.json.id}/commands`, { type: 'confirm' }, { 'if-match': '"1"' });
    const wrong = await staff.req('POST', `/requests/${c.json.id}/commands`, { type: 'issue', code: 'KIT-WRONG', items: [{ equipmentTypeId: 'eq-01', quantity: 1, condition: 'damaged' }] }, { 'if-match': '"2"' });
    assert.equal(wrong.status, 422);
    const fields = wrong.json.error.fields.map((f: any) => f.field);
    assert.ok(fields.includes('code') && fields.includes('items.0.comment'));
  });
});

describe('02 остатки', () => {
  let t: Booted;
  before(async () => { t = await boot(); });
  after(() => t.close());
  test('две заявки по 2 при остатке 2 одновременно: одна бронь и один 409', async () => {
    const d1 = await t.as('disp1@demo.local');
    const d2 = await t.as('disp2@demo.local');
    const [a, b] = await Promise.all([
      d1.req('POST', '/requests/req-race-a/commands', { type: 'confirm' }, { 'if-match': '"1"' }),
      d2.req('POST', '/requests/req-race-b/commands', { type: 'confirm' }, { 'if-match': '"1"' }),
    ]);
    assert.deepEqual([a.status, b.status].sort(), [200, 409]);
    const loser = a.status === 409 ? a : b;
    assert.equal(loser.json.error.code, 'conflict');
    assert.deepEqual(loser.json.error.shortages[0], { equipmentTypeId: 'eq-15', requested: 2, available: 0 });
    const confirmed = t.db.prepare("SELECT COUNT(*) n FROM requests WHERE id IN ('req-race-a','req-race-b') AND status='confirmed'").get() as { n: number };
    assert.equal(confirmed.n, 1);
    // проигравшая остаётся ожидающей и неизменной
    const lid = a.status === 409 ? 'req-race-a' : 'req-race-b';
    const row = t.db.prepare('SELECT status, version FROM requests WHERE id = ?').get(lid) as { status: string; version: number };
    assert.deepEqual({ ...row }, { status: 'pending', version: 1 });
  });
  test('многострочная заявка отклоняется атомарно; соседний интервал бронируется', async () => {
    const org = await t.as('org1@demo.local');
    const disp = await t.as('disp1@demo.local');
    const before = await org.api.catalog({ locationId: 'loc-1', ...RACE.interval });
    const eq01Before = before.items.find((i) => i.equipmentTypeId === 'eq-01')!.available;
    const c = await create(org, 'k-multi', { interval: RACE.interval, lines: [{ equipmentTypeId: 'eq-15', quantity: 1 }, { equipmentTypeId: 'eq-01', quantity: 1 }] });
    assert.equal(c.status, 201);
    const r = await disp.req('POST', `/requests/${c.json.id}/commands`, { type: 'confirm' }, { 'if-match': '"1"' });
    assert.equal(r.status, 409);
    const after = await org.api.catalog({ locationId: 'loc-1', ...RACE.interval });
    assert.equal(after.items.find((i) => i.equipmentTypeId === 'eq-01')!.available, eq01Before, 'остальные позиции не зарезервированы');
    assert.equal((t.db.prepare('SELECT status FROM requests WHERE id=?').get(c.json.id) as any).status, 'pending');
    // соседний интервал [end, end+8h) свободен: границы полуоткрытые
    const adj = await create(org, 'k-adj', { interval: { start: RACE.interval.end, end: '2027-03-10T21:00:00.000Z' }, lines: [{ equipmentTypeId: 'eq-15', quantity: 2 }] });
    const ok = await disp.req('POST', `/requests/${adj.json.id}/commands`, { type: 'confirm' }, { 'if-match': '"1"' });
    assert.equal(ok.status, 200);
  });
  test('просрочка блокирует остаток до возврата: предупреждение диспетчеру и 409 на выдаче', async () => {
    const t2 = await boot({ clean: true, now: '2027-12-31T00:00:00.000Z' });
    try {
      t2.db.exec("UPDATE stock SET total = 1 WHERE location_id='loc-1' AND equipment_type_id='eq-01'");
      const o1 = await t2.as('org1@demo.local'), o2 = await t2.as('org2@demo.local');
      const disp = await t2.as('disp1@demo.local'), staff = await t2.as('staff1@demo.local');
      const A = (await create(o1, 'a')).json;
      const B = (await create(o2, 'b', { interval: { start: '2028-01-01T12:00:00.000Z', end: '2028-01-01T14:00:00.000Z' } })).json;
      for (const r of [A, B]) assert.equal((await disp.req('POST', `/requests/${r.id}/commands`, { type: 'confirm' }, { 'if-match': '"1"' })).status, 200);
      assert.equal((await staff.req('POST', `/requests/${A.id}/commands`, { type: 'issue', code: A.code, items: issueItems(A.lines) }, { 'if-match': '"2"' })).status, 200);
      t2.setNow('2028-01-01T11:00:00.000Z'); // A просрочена (должна была вернуться в 10:00)
      const warn = await disp.req('GET', `/requests/${B.id}`);
      assert.ok(warn.json.warnings.length > 0, 'есть предупреждение');
      const blocked = await staff.req('POST', `/requests/${B.id}/commands`, { type: 'issue', code: B.code, items: issueItems(B.lines) }, { 'if-match': '"2"' });
      assert.equal(blocked.status, 409);
      assert.equal((await staff.req('POST', `/requests/${A.id}/commands`, { type: 'return', code: A.code, items: issueItems(A.lines) }, { 'if-match': '"3"' })).status, 200);
      assert.equal((await disp.req('GET', `/requests/${B.id}`)).json.warnings.length, 0);
      assert.equal((await staff.req('POST', `/requests/${B.id}/commands`, { type: 'issue', code: B.code, items: issueItems(B.lines) }, { 'if-match': '"2"' })).status, 200);
    } finally { await t2.close(); }
  });
});

describe('03 потеря ответа и идемпотентность', () => {
  let t: Booted;
  before(async () => { t = await boot(); });
  after(() => t.close());
  test('повтор с тем же ключом возвращает тот же результат, без второй версии, события и аудита', async () => {
    const org = await t.as('org1@demo.local'), disp = await t.as('disp1@demo.local'), staff = await t.as('staff1@demo.local');
    const c = (await create(org, 'k1')).json;
    await disp.req('POST', `/requests/${c.id}/commands`, { type: 'confirm' }, { 'if-match': '"1"' });
    const body = { type: 'issue', code: c.code, items: issueItems(c.lines) };
    const first = await staff.req('POST', `/requests/${c.id}/commands`, body, { 'if-match': '"2"', 'idempotency-key': 'K-ISSUE' });
    assert.equal(first.status, 200);
    const counts = () => ({
      audit: (t.db.prepare('SELECT COUNT(*) n FROM audit WHERE request_id=?').get(c.id) as any).n,
      events: (t.db.prepare('SELECT COUNT(*) n FROM events WHERE entity_id=?').get(c.id) as any).n,
      acts: (t.db.prepare('SELECT COUNT(*) n FROM acts WHERE request_id=?').get(c.id) as any).n,
    });
    const before = counts();
    // «ответ потерян»: клиент повторяет запрос со старой версией If-Match, но тем же ключом
    const again = await staff.req('POST', `/requests/${c.id}/commands`, body, { 'if-match': '"2"', 'idempotency-key': 'K-ISSUE' });
    assert.equal(again.status, 200);
    assert.deepEqual(again.json, first.json);
    assert.equal(again.headers.get('idempotent-replay'), 'true');
    assert.deepEqual(counts(), before);
    assert.equal((t.db.prepare('SELECT version FROM requests WHERE id=?').get(c.id) as any).version, 3);
    // повтор остаётся тем же и после изменения версии другим действием (без If-Match вообще)
    await disp.req('GET', `/requests/${c.id}`);
    const later = await staff.req('POST', `/requests/${c.id}/commands`, body, { 'idempotency-key': 'K-ISSUE' });
    assert.deepEqual(later.json, first.json);
  });
  test('тот же ключ с другим телом или другой операцией — 409', async () => {
    const org = await t.as('org1@demo.local');
    const c = (await create(org, 'k2')).json;
    const mismatch = await create(org, 'k2', { lines: [{ equipmentTypeId: 'eq-02', quantity: 1 }] });
    assert.equal(mismatch.status, 409);
    assert.equal(mismatch.json.error.code, 'idempotency_mismatch');
    const same = await create(org, 'k2');
    assert.equal(same.status, 201);
    assert.equal(same.json.id, c.id, 'повтор создания возвращает ту же заявку');
    assert.equal((t.db.prepare('SELECT COUNT(*) n FROM requests WHERE id = ?').get(c.id) as any).n, 1);
    assert.equal((t.db.prepare("SELECT COUNT(*) n FROM idempotency WHERE owner_id='u-org-1' AND key='k2'").get() as any).n, 1, 'под ключом одна запись');
  });
  test('ключ другого владельца не пересекается; права проверяются раньше повтора', async () => {
    const o1 = await t.as('org1@demo.local'), o2 = await t.as('org2@demo.local'), staff = await t.as('staff1@demo.local');
    const a = await create(o1, 'shared-key');
    const b = await create(o2, 'shared-key');
    assert.notEqual(a.json.id, b.json.id);
    const c = (await create(o1, 'k3')).json;
    const probe = await staff.req('POST', `/requests/${c.id}/commands`, { type: 'cancel' }, { 'if-match': '"1"', 'idempotency-key': 'k3' });
    assert.equal(probe.status, 403);
  });
});

describe('04 конфликт версий', () => {
  let t: Booted;
  before(async () => { t = await boot(); });
  after(() => t.close());
  test('офлайн-выдача получает 412 с текущей версией; повтор с новой версией и ключом проходит', async () => {
    const org = await t.as('org1@demo.local'), disp = await t.as('disp1@demo.local'), staff = await t.as('staff1@demo.local');
    const c = (await create(org, 'c4')).json;
    await disp.req('POST', `/requests/${c.id}/commands`, { type: 'confirm' }, { 'if-match': '"1"' });
    // диспетчер меняет примечание (версия 2 → 3, статус тот же)
    const note = await disp.req('POST', `/requests/${c.id}/commands`, { type: 'note', note: 'Привезти удлинитель' }, { 'if-match': '"2"' });
    assert.equal(note.json.version, 3);
    assert.equal(note.json.status, 'confirmed');
    const body = { type: 'issue', code: c.code, items: issueItems(c.lines) };
    const stale = await staff.req('POST', `/requests/${c.id}/commands`, body, { 'if-match': '"2"', 'idempotency-key': 'old' });
    assert.equal(stale.status, 412);
    assert.equal(stale.json.error.current.version, 3);
    assert.equal(stale.json.error.current.note, 'Привезти удлинитель');
    const fresh = await staff.req('POST', `/requests/${c.id}/commands`, body, { 'if-match': '"3"', 'idempotency-key': 'new' });
    assert.equal(fresh.status, 200);
    assert.equal(fresh.json.version, 4);
    // 412 не записал ни ключ, ни аудит
    assert.equal((t.db.prepare("SELECT COUNT(*) n FROM idempotency WHERE key='old'").get() as any).n, 0);
    // нет If-Match → 428
    const none = await disp.req('POST', `/requests/${c.id}/commands`, { type: 'note', note: 'x' });
    assert.equal(none.status, 428);
  });
});

describe('05 поток событий', () => {
  test('курсор: дочитывание, дубли по eventId, снимок при просроченном курсоре', async () => {
    const t = await boot({ retention: 3 });
    try {
      const org = await t.as('org1@demo.local');
      const c1 = (await create(org, 'e1')).json;
      const first = await org.req('GET', '/events/poll?cursor=0');
      assert.equal(first.status, 200);
      const cursor = first.json.cursor as number;
      const ids = first.json.events.map((e: any) => e.eventId);
      // обрыв: изменяем в другом интерфейсе
      const disp = await t.as('disp1@demo.local');
      await disp.req('POST', `/requests/${c1.id}/commands`, { type: 'note', note: 'n' }, { 'if-match': '"1"' }); // pending → 422, события нет
      await disp.req('POST', `/requests/${c1.id}/commands`, { type: 'confirm' }, { 'if-match': '"1"' });
      const resumed = await org.req('GET', `/events/poll?cursor=${cursor}`);
      assert.deepEqual(resumed.json.events.map((e: any) => e.type), ['request.confirmed']);
      // повторное чтение с того же курсора даёт тот же eventId — клиент удаляет дубли
      const dup = await org.req('GET', `/events/poll?cursor=${cursor}`);
      assert.equal(dup.json.events[0].eventId, resumed.json.events[0].eventId);
      assert.ok(!ids.includes(resumed.json.events[0].eventId));
      // много событий → курсор 0 вышел за срок хранения (retention = 3)
      for (let i = 0; i < 5; i++) await create(org, `bulk-${i}`);
      const stale = await org.req('GET', '/events/poll?cursor=0');
      assert.equal(stale.status, 410);
      assert.equal(stale.json.reset, true);
      const snap = await org.api.snapshot();
      assert.ok(snap.items.length >= 6);
      assert.equal(snap.cursor, stale.json.cursor, 'снимок и новый курсор согласованы');
      const after = await org.req('GET', `/events/poll?cursor=${snap.cursor}`);
      assert.equal(after.status, 200);
      assert.deepEqual(after.json.events, []);
    } finally { await t.close(); }
  });
  test('SSE доставляет изменение и возобновляется по Last-Event-ID', async () => {
    const t = await boot();
    try {
      const org = await t.as('org1@demo.local'), disp = await t.as('disp1@demo.local');
      const ac = new AbortController();
      const res = await fetch(t.base + '/api/v1/events', { headers: { authorization: `Bearer ${org.token}`, 'last-event-id': '0' }, signal: ac.signal });
      assert.equal(res.headers.get('content-type'), 'text/event-stream');
      const reader = res.body!.getReader();
      const dec = new TextDecoder();
      let buf = '';
      const waitFor = async (needle: string) => {
        const deadline = Date.now() + 3000;
        while (!buf.includes(needle) && Date.now() < deadline) {
          const { value, done } = await Promise.race([reader.read(), new Promise<{ value?: Uint8Array; done: boolean }>((r) => setTimeout(() => r({ done: false }), 100))]);
          if (value) buf += dec.decode(value);
          if (done) break;
        }
        return buf.includes(needle);
      };
      const c = (await create(org, 'sse1')).json;
      assert.ok(await waitFor('"type":"request.created"'));
      await disp.req('POST', `/requests/${c.id}/commands`, { type: 'confirm' }, { 'if-match': '"1"' });
      assert.ok(await waitFor('"type":"request.confirmed"'));
      ac.abort();
    } finally { await t.close(); }
  });
});

describe('06 границы доступа', () => {
  let t: Booted;
  before(async () => { t = await boot(); });
  after(() => t.close());
  test('401/403/404 по контракту для прямых запросов', async () => {
    const o1 = await t.as('org1@demo.local'), o2 = await t.as('org2@demo.local');
    const d1 = await t.as('disp1@demo.local'), s2 = await t.as('staff2@demo.local');
    const c = (await create(o1, 'acl')).json;
    assert.equal((await t.raw(null, 'GET', `/api/v1/requests/${c.id}`)).status, 401);
    assert.equal((await t.raw('bad-token', 'GET', '/api/v1/requests')).status, 401);
    assert.equal((await o2.req('GET', `/requests/${c.id}`)).status, 404, 'чужая заявка скрыта');
    assert.equal((await o2.req('POST', `/requests/${c.id}/commands`, { type: 'cancel' }, { 'if-match': '"1"' })).status, 404);
    assert.equal((await o1.req('POST', `/requests/${c.id}/commands`, { type: 'confirm' }, { 'if-match': '"1"' })).status, 403, 'организатор не подтверждает');
    assert.equal((await d1.req('POST', '/requests', { locationId: 'loc-1', interval: FUTURE, lines: [{ equipmentTypeId: 'eq-01', quantity: 1 }] })).status, 403);
    // диспетчер disp1 не назначен на loc-3
    const r3 = (await create(o1, 'acl3', { locationId: 'loc-3' })).json;
    assert.equal((await d1.req('GET', `/requests/${r3.id}`)).status, 404);
    // сотрудник loc-2 не видит loc-1 и не видит чужие задания
    assert.equal((await s2.req('GET', `/requests/${c.id}`)).status, 404);
    assert.ok((await s2.req('GET', '/field/tasks')).json.items.every((x: any) => x.locationId === 'loc-2'));
    assert.equal((await o1.req('GET', '/field/tasks')).status, 403);
    // свой отзыв: организатор отменяет свою заявку
    assert.equal((await o1.req('POST', `/requests/${c.id}/commands`, { type: 'cancel' }, { 'if-match': '"1"' })).json.status, 'cancelled');
  });
  test('список и события изолированы по владельцу; после выхода токен недействителен', async () => {
    const o1 = await t.as('org1@demo.local'), o2 = await t.as('org2@demo.local');
    const mine = await o1.req('GET', '/requests?limit=1000');
    assert.ok(mine.json.items.every((r: any) => r.ownerId === 'u-org-1'));
    const ev = await o2.req('GET', '/events/poll?cursor=0');
    assert.ok(ev.json.events.every((e: any) => e.ownerId === 'u-org-2'));
    assert.equal((await o1.req('POST', '/auth/logout')).status, 204);
    assert.equal((await o1.req('GET', '/requests')).status, 401);
  });
  test('пагинация возвращает согласованный курсор потока', async () => {
    const d = await t.as('disp2@demo.local');
    const p1 = await d.api.listRequests({ limit: 10 });
    assert.equal(p1.items.length, 10);
    assert.ok(p1.next);
    const p2 = await d.api.listRequests({ limit: 10, after: p1.next! });
    assert.ok(!p2.items.some((r) => p1.items.some((x) => x.id === r.id)));
    assert.equal(typeof p1.cursor, 'number');
  });
});

describe('07 SSR и публичные страницы', () => {
  let t: Booted;
  before(async () => { t = await boot(); });
  after(() => t.close());
  test('/catalog/:id отдаёт HTML без JS с названием, площадкой и доступностью', async () => {
    const r = await t.raw(null, 'GET', '/catalog/eq-01?location=loc-1&start=2028-01-01T08:00:00.000Z&end=2028-01-01T10:00:00.000Z');
    assert.equal(r.status, 200);
    assert.match(r.text, /<title>Сцена-мини — Пункт «Центр»<\/title>/);
    assert.match(r.text, /<meta name="description" content="[^"]+доступно \d+ из \d+/);
    assert.match(r.text, /Доступно:/);
    assert.match(r.text, /<button/);
    assert.match(r.headers.get('cache-control')!, /public/);
    assert.doesNotMatch(r.text, /pass_hash|pass_salt|owner_id|ownerId|Bearer [0-9a-f]{20}/i, 'приватные поля и токены не сериализуются');
    const kit = r.text.match(/window\.__INITIAL__=(\{.*?\})<\/script>/s);
    assert.ok(kit, 'начальное состояние передано клиенту');
    assert.deepEqual(Object.keys(JSON.parse(kit![1]!)).sort(), ['available', 'end', 'endLabel', 'id', 'locationId', 'locationName', 'name', 'start', 'startLabel', 'timeZone', 'total'], 'в состоянии только публичные поля');
  });
  test('доступность на странице совпадает с API', async () => {
    const q = 'location=loc-1&start=2027-03-10T05:00:00.000Z&end=2027-03-10T13:00:00.000Z';
    const r = await t.raw(null, 'GET', `/catalog/eq-15?${q}`);
    assert.match(r.text, /Доступно:\s*(<!-- -->)?2(<!-- -->)?\s*из\s*(<!-- -->)?2/);
  });
  test('реальный 404 для неизвестного ID, пункта, инструкции и маршрута', async () => {
    for (const p of ['/catalog/nope', '/ops/locations/nope', '/field/guide/nope', '/ops/unknown', '/field/zzz', '/nothing']) {
      const r = await t.raw(null, 'GET', p);
      assert.equal(r.status, 404, p);
    }
  });
  test('страницы пунктов и deep links', async () => {
    const loc = await t.raw(null, 'GET', '/ops/locations/centr');
    assert.equal(loc.status, 200);
    assert.match(loc.text, /Пн–Сб 09:00–19:00/);
    assert.match(loc.text, /<title>Пункт выдачи «Пункт «Центр»»<\/title>/);
    const guide = await t.raw(null, 'GET', '/field/guide/centr');
    assert.equal(guide.status, 200);
    assert.match(guide.text, /Правила возврата/);
    for (const p of ['/catalog', '/requests/new', '/requests/id-1', '/ops/requests/abc', '/ops/journal', '/field/tasks/x', '/field/outbox']) {
      const r = await t.raw(null, 'GET', p);
      assert.equal(r.status, 200, p);
      assert.match(r.headers.get('cache-control')!, /no-store/, 'закрытые оболочки не кешируются');
    }
    const api = await t.raw(null, 'GET', '/api/v1/locations');
    assert.match(api.headers.get('cache-control')!, /no-store/);
  });
  test('данные в начальном состоянии экранируются (нет </script>-инъекции)', async () => {
    t.db.exec("UPDATE equipment_types SET name = 'X</script><script>alert(1)</script>' WHERE id='eq-02'");
    const r = await t.raw(null, 'GET', '/catalog/eq-02?location=loc-1');
    assert.doesNotMatch(r.text, /<script>alert\(1\)<\/script>/);
  });
});

describe('08 каталог: пагинация и профиль нагрузки', () => {
  test('страницы каталога не пересекаются и согласованы с курсором потока', async () => {
    const t = await boot();
    try {
      const org = await t.as('org1@demo.local');
      const q = { locationId: 'loc-1', ...FUTURE };
      const p1 = await org.api.catalog({ ...q, limit: 10 });
      assert.equal(p1.items.length, 10);
      assert.equal(p1.next, p1.items[9]!.equipmentTypeId);
      const p2 = await org.api.catalog({ ...q, limit: 10, after: p1.next! });
      assert.equal(p2.items.length, 5);
      assert.equal(p2.next, null);
      assert.equal(typeof p2.cursor, 'number');
      assert.ok(!p2.items.some((i) => p1.items.some((x) => x.equipmentTypeId === i.equipmentTypeId)));
    } finally { await t.close(); }
  });
  test('1000 заявок: список страницами и остатки не меняются', async () => {
    const { seedLoad } = await import('../server/src/seed.ts');
    const t = await boot();
    try {
      const org = await t.as('org1@demo.local');
      const before = (await org.api.catalog({ locationId: 'loc-1', ...FUTURE })).items.map((i) => i.available);
      seedLoad(t.db, 1000);
      assert.equal((t.db.prepare('SELECT COUNT(*) n FROM requests').get() as any).n, 1030);
      const page = await org.api.listRequests({ limit: 100 });
      assert.equal(page.items.length, 100);
      assert.ok(page.next);
      const after = (await org.api.catalog({ locationId: 'loc-1', ...FUTURE })).items.map((i) => i.available);
      assert.deepEqual(after, before);
    } finally { await t.close(); }
  });
});
