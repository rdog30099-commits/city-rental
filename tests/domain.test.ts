import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  checkAvailability, nextStatus, overlaps, peakUsage, roleAllowed, validateIssueItems, isValidInterval,
  CreateRequestSchema, CommandSchema, formatInZone,
} from '../packages/shared/src/index.ts';

const I = (s: string, e: string) => ({ start: `2027-01-01T${s}:00.000Z`, end: `2027-01-01T${e}:00.000Z` });

test('интервал [начало, конец): смежные не пересекаются', () => {
  assert.equal(overlaps(I('08:00', '10:00'), I('10:00', '12:00')), false);
  assert.equal(overlaps(I('08:00', '10:01'), I('10:00', '12:00')), true);
  assert.equal(isValidInterval(I('10:00', '10:00')), false);
  assert.equal(isValidInterval(I('11:00', '10:00')), false);
});

test('занятость считается в каждый момент, а не суммой', () => {
  const b = [
    { interval: I('08:00', '10:00'), quantity: 2 },
    { interval: I('10:00', '12:00'), quantity: 2 },
  ];
  assert.equal(peakUsage(I('08:00', '12:00'), b), 2); // подряд — пик 2, не 4
  const c = [...b, { interval: I('09:00', '11:00'), quantity: 1 }];
  assert.equal(peakUsage(I('08:00', '12:00'), c), 3); // в 09–10 и в 10–11 одновременно 3
});

test('доступность нескольких позиций: отказ по одной позиции отказывает всей заявке', () => {
  const stock = { a: 2, b: 5 };
  const bookings = [{ equipmentTypeId: 'a', interval: I('08:00', '12:00'), quantity: 2 }];
  const r = checkAvailability(I('09:00', '11:00'), [{ equipmentTypeId: 'a', quantity: 1 }, { equipmentTypeId: 'b', quantity: 1 }], stock, bookings);
  assert.equal(r.ok, false);
  if (!r.ok) assert.deepEqual(r.shortages, [{ equipmentTypeId: 'a', requested: 1, available: 0 }]);
  assert.equal(checkAvailability(I('12:00', '14:00'), [{ equipmentTypeId: 'a', quantity: 2 }], stock, bookings).ok, true);
});

test('переходы статусов и роли', () => {
  assert.equal(nextStatus('pending', 'confirm'), 'confirmed');
  assert.equal(nextStatus('pending', 'issue'), null);
  assert.equal(nextStatus('confirmed', 'issue'), 'issued');
  assert.equal(nextStatus('issued', 'return'), 'returned');
  assert.equal(nextStatus('confirmed', 'note'), 'confirmed');
  assert.equal(nextStatus('pending', 'note'), null);
  for (const s of ['rejected', 'cancelled', 'returned'] as const)
    for (const c of ['confirm', 'reject', 'cancel', 'issue', 'return', 'note'] as const) assert.equal(nextStatus(s, c), null);
  assert.equal(roleAllowed('organizer', 'cancel'), true);
  assert.equal(roleAllowed('organizer', 'confirm'), false);
  assert.equal(roleAllowed('dispatcher', 'issue'), false);
  assert.equal(roleAllowed('staff', 'issue'), true);
});

test('схемы DTO', () => {
  const ok = CreateRequestSchema.safeParse({ locationId: 'loc-1', interval: I('08:00', '10:00'), lines: [{ equipmentTypeId: 'eq-01', quantity: 1 }] });
  assert.equal(ok.success, true);
  assert.equal(CreateRequestSchema.safeParse({ locationId: 'loc-1', interval: I('10:00', '08:00'), lines: [{ equipmentTypeId: 'eq-01', quantity: 1 }] }).success, false);
  assert.equal(CreateRequestSchema.safeParse({ locationId: 'loc-1', interval: I('08:00', '10:00'), lines: [] }).success, false);
  assert.equal(CreateRequestSchema.safeParse({ locationId: 'loc-1', interval: { start: '2027-01-01T08:00:00', end: '2027-01-01T10:00:00' }, lines: [{ equipmentTypeId: 'x', quantity: 1 }] }).success, false, 'нужен UTC (Z)');
  assert.equal(CommandSchema.safeParse({ type: 'explode' }).success, false);
  assert.equal(CommandSchema.safeParse({ type: 'confirm' }).success, true);
});

test('выдача: целиком, все позиции, комментарий при повреждении', () => {
  const lines = [{ equipmentTypeId: 'a', quantity: 2 }, { equipmentTypeId: 'b', quantity: 1 }];
  assert.deepEqual(validateIssueItems([{ equipmentTypeId: 'a', quantity: 2, condition: 'ok' }, { equipmentTypeId: 'b', quantity: 1, condition: 'ok' }], lines), []);
  const e = validateIssueItems([{ equipmentTypeId: 'a', quantity: 1, condition: 'damaged' }], lines);
  assert.ok(e.some((x) => x.field === 'items.0.quantity'));
  assert.ok(e.some((x) => x.field === 'items.0.comment'));
  assert.ok(e.some((x) => x.field === 'items'));
});

test('часовой пояс площадки отображается из UTC', () => {
  const iso = '2027-01-01T08:00:00.000Z';
  assert.notEqual(formatInZone(iso, 'Asia/Almaty'), formatInZone(iso, 'UTC'));
});

import { zonedToUtc, utcToZoned } from '../packages/shared/src/index.ts';
test('локальное время площадки ↔ UTC', () => {
  // Asia/Almaty = UTC+5 с 2024 года
  assert.equal(zonedToUtc('2027-03-10T10:00', 'Asia/Almaty'), '2027-03-10T05:00:00.000Z');
  assert.equal(utcToZoned('2027-03-10T05:00:00.000Z', 'Asia/Almaty'), '2027-03-10T10:00');
  assert.equal(zonedToUtc('2027-07-01T12:00', 'UTC'), '2027-07-01T12:00:00.000Z');
  // лето в Нью-Йорке (UTC-4) и зима (UTC-5)
  assert.equal(zonedToUtc('2027-07-01T12:00', 'America/New_York'), '2027-07-01T16:00:00.000Z');
  assert.equal(zonedToUtc('2027-01-15T12:00', 'America/New_York'), '2027-01-15T17:00:00.000Z');
});
