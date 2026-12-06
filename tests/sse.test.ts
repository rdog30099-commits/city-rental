import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSse, applyVersioned, runEventStream } from '../packages/shared/src/index.ts';
import { boot } from './helpers.ts';

test('разбор SSE: комментарии, id, события, неполный хвост', () => {
  const r = parseSse(': ping\n\nid: 5\nevent: change\ndata: {"a":1}\n\nid: 6\nevent: ch');
  assert.equal(r.messages.length, 1);
  assert.deepEqual(r.messages[0], { id: '5', event: 'change', data: '{"a":1}' });
  assert.equal(r.rest, 'id: 6\nevent: ch');
});

test('устаревшая версия игнорируется', () => {
  const m = { r1: { id: 'r1', version: 3 } };
  const ev = (version: number) => ({ eventId: 1, entityId: 'r1', version, type: 'request.noted', locationId: 'l', ownerId: 'o', status: 'confirmed', at: '' }) as const;
  assert.equal(applyVersioned(m, ev(2)).stale, true);
  assert.equal(applyVersioned(m, ev(3)).stale, true);
  assert.deepEqual(applyVersioned(m, ev(4)), { stale: false, needsFetch: true });
});

test('клиент потока: получает изменение, не дублирует eventId, отписывается по abort', async () => {
  const t = await boot();
  try {
    const org = await t.as('org1@demo.local'), disp = await t.as('disp1@demo.local');
    const got: number[] = [];
    const ac = new AbortController();
    let cursor = 0;
    const run = runEventStream({ baseUrl: `${t.base}/api/v1`, getToken: () => org.token, getCursor: () => cursor, onEvent: (e) => { got.push(e.eventId); cursor = e.eventId; }, onReset: (c) => { cursor = c; }, signal: ac.signal, retryMs: 50 });
    const c = (await org.req('POST', '/requests', { locationId: 'loc-1', interval: { start: '2028-03-01T08:00:00.000Z', end: '2028-03-01T10:00:00.000Z' }, lines: [{ equipmentTypeId: 'eq-01', quantity: 1 }] })).json;
    await disp.req('POST', `/requests/${c.id}/commands`, { type: 'confirm' }, { 'if-match': '"1"' });
    const deadline = Date.now() + 3000;
    while (got.length < 2 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 50));
    assert.equal(got.length, 2);
    assert.equal(new Set(got).size, 2);
    ac.abort();
    await run; // завершилась — подписка очищена
  } finally { await t.close(); }
});
