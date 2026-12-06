import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { reducer, emptyDraft } from '../apps/react/src/store.ts';
import { KitPage, type KitInitial } from '../apps/react/src/KitPage.tsx';

const kit = (over: Partial<KitInitial> = {}): KitInitial => ({
  id: 'eq-01', name: 'Сцена-мини', locationId: 'loc-1', locationName: 'Пункт «Центр»', timeZone: 'Asia/Almaty',
  start: '2028-01-01T08:00:00.000Z', end: '2028-01-01T10:00:00.000Z', startLabel: '01.01.28, 13:00', endLabel: '01.01.28, 15:00', total: 4, available: 3, ...over,
});

test('редьюсер черновика: patch, setQty добавляет и удаляет позицию, reset даёт новый ключ идемпотентности', () => {
  let s = emptyDraft();
  s = reducer(s, { type: 'patch', patch: { locationId: 'loc-1', step: 2 } });
  assert.equal(s.step, 2);
  s = reducer(s, { type: 'setQty', id: 'eq-01', qty: 2 });
  s = reducer(s, { type: 'setQty', id: 'eq-02', qty: 1 });
  assert.deepEqual(s.lines, { 'eq-01': 2, 'eq-02': 1 });
  const frozen = s.lines;
  const s2 = reducer(s, { type: 'setQty', id: 'eq-01', qty: 0 });
  assert.deepEqual(s2.lines, { 'eq-02': 1 });
  assert.deepEqual(frozen, { 'eq-01': 2, 'eq-02': 1 }, 'исходное состояние не изменено (иммутабельность)');
  const r = reducer(s2, { type: 'reset' });
  assert.notEqual(r.idempotencyKey, s.idempotencyKey);
  assert.deepEqual(r.lines, {});
});

test('SSR-компонент: название, площадка, часовой пояс площадки и доступность в разметке', () => {
  const html = renderToString(createElement(KitPage, { kit: kit() }));
  assert.match(html, /Сцена-мини/);
  assert.match(html, /Пункт «Центр»|Пункт &quot;Центр&quot;|Пункт «Центр»/);
  assert.match(html, /Asia\/Almaty/);
  assert.match(html, /Доступно:[\s\S]*3[\s\S]*из[\s\S]*4/);
  assert.doesNotMatch(html, /disabled=""/);
});

test('SSR-компонент: нет остатка — кнопка заблокирована; имя экранируется', () => {
  const html = renderToString(createElement(KitPage, { kit: kit({ available: 0, name: '<img src=x onerror=alert(1)>' }) }));
  assert.match(html, /disabled=""/);
  assert.doesNotMatch(html, /<img src=x/);
  assert.match(html, /&lt;img/);
});
