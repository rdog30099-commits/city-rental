// Воспроизводимое наполнение: 3 площадки, 15 типов оборудования, 30 заявок, аккаунты всех ролей.
// Идентификаторы и время фиксированы, поэтому повторный запуск даёт тот же результат.
import { createHash } from 'node:crypto';
import type { Db } from './db.ts';
import { run, tx } from './db.ts';
import { hashPassword } from './service.ts';

export const PASSWORD = 'demo1234';

export const LOCATIONS = [
  { id: 'loc-1', slug: 'centr', name: 'Пункт «Центр»', tz: 'Asia/Almaty', hours: 'Пн–Сб 09:00–19:00', rules: 'Возврат комплекта целиком до конца срока брони. Повреждения фиксируются при приёме.' },
  { id: 'loc-2', slug: 'severnyj', name: 'Пункт «Северный»', tz: 'Asia/Almaty', hours: 'Пн–Вс 10:00–20:00', rules: 'Возврат с проверкой всех позиций. Просрочка блокирует остаток до возврата.' },
  { id: 'loc-3', slug: 'zapad', name: 'Пункт «Западный»', tz: 'Asia/Aqtobe', hours: 'Пн–Пт 09:00–18:00', rules: 'Выдача по QR-коду заявки. Без кода комплект не выдаётся.' },
];

export const EQUIPMENT = [
  'Сцена-мини', 'Акустика 2.0', 'Проектор', 'Экран 3 м', 'Палатка 3×3', 'Стол складной', 'Стул складной', 'Генератор 2 кВт',
  'Световой комплект', 'Микрофоны (4 шт.)', 'Ограждение', 'Тент 6×3', 'Обогреватель', 'Ретранслятор', 'Комплект «Гонка»',
].map((name, i) => ({ id: `eq-${String(i + 1).padStart(2, '0')}`, name }));

export const USERS = [
  { id: 'u-org-1', email: 'org1@demo.local', name: 'Организатор Айдос', role: 'organizer', locs: [] as string[] },
  { id: 'u-org-2', email: 'org2@demo.local', name: 'Организатор Мария', role: 'organizer', locs: [] },
  { id: 'u-disp-1', email: 'disp1@demo.local', name: 'Диспетчер Нурлан', role: 'dispatcher', locs: ['loc-1', 'loc-2'] },
  { id: 'u-disp-2', email: 'disp2@demo.local', name: 'Диспетчер Ольга', role: 'dispatcher', locs: ['loc-1', 'loc-2', 'loc-3'] },
  { id: 'u-staff-1', email: 'staff1@demo.local', name: 'Сотрудник Данияр', role: 'staff', locs: ['loc-1'] },
  { id: 'u-staff-2', email: 'staff2@demo.local', name: 'Сотрудник Ляззат', role: 'staff', locs: ['loc-2'] },
];

/** Детерминированный генератор псевдослучайных чисел (mulberry32). */
function rng(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const RACE = {
  locationId: 'loc-1',
  equipmentTypeId: 'eq-15',
  interval: { start: '2027-03-10T05:00:00.000Z', end: '2027-03-10T13:00:00.000Z' },
  requestIds: ['req-race-a', 'req-race-b'],
};

export function seed(db: Db, nowIso = '2026-11-30T09:00:00.000Z'): void {
  tx(db, () => {
    for (const t of ['events', 'audit', 'acts', 'idempotency', 'sessions', 'request_lines', 'requests', 'stock', 'equipment_types', 'locations', 'user_locations', 'users'])
      run(db, `DELETE FROM ${t}`);
    run(db, "UPDATE meta SET v = '0' WHERE k = 'events_floor'");
    run(db, "DELETE FROM sqlite_sequence WHERE name IN ('events','audit')");
    for (const l of LOCATIONS) run(db, 'INSERT INTO locations (id, slug, name, time_zone, hours, rules) VALUES (?, ?, ?, ?, ?, ?)', l.id, l.slug, l.name, l.tz, l.hours, l.rules);
    for (const e of EQUIPMENT) run(db, 'INSERT INTO equipment_types (id, name) VALUES (?, ?)', e.id, e.name);
    const r = rng(42);
    for (const l of LOCATIONS)
      for (const e of EQUIPMENT) {
        // eq-15 на loc-1 — ровно 2 единицы для сценария гонки
        const total = l.id === 'loc-1' && e.id === 'eq-15' ? 2 : 2 + Math.floor(r() * 9);
        run(db, 'INSERT INTO stock (location_id, equipment_type_id, total) VALUES (?, ?, ?)', l.id, e.id, total);
      }
    for (const u of USERS) {
      const { salt, hash } = hashPassword(PASSWORD, createHash('sha1').update(u.id).digest('hex').slice(0, 32));
      run(db, 'INSERT INTO users (id, email, name, role, pass_salt, pass_hash) VALUES (?, ?, ?, ?, ?, ?)', u.id, u.email, u.name, u.role, salt, hash);
      for (const loc of u.locs) run(db, 'INSERT INTO user_locations (user_id, location_id) VALUES (?, ?)', u.id, loc);
    }

    // 28 обычных заявок на разных статусах + 2 ожидающие для сценария гонки = 30.
    // Подтверждённые и выданные разнесены по неделям и позициям, поэтому не создают сверхбронирования.
    const statuses = ['pending', 'confirmed', 'issued', 'returned', 'rejected', 'cancelled', 'confirmed'] as const;
    const base = Date.parse('2026-12-01T05:00:00.000Z');
    const DAY = 86_400_000;
    for (let i = 0; i < 28; i++) {
      const id = `req-${String(i + 1).padStart(3, '0')}`;
      const status = statuses[i % statuses.length]!;
      const loc = LOCATIONS[i % 3]!;
      const owner = i % 2 === 0 ? 'u-org-1' : 'u-org-2';
      // каждая заявка — свой тип оборудования (i % 14 исключает eq-15) и своя неделя
      const typeId = EQUIPMENT[i % 14]!.id;
      const start = new Date(base + i * 7 * DAY).toISOString();
      const end = new Date(base + i * 7 * DAY + 8 * 3_600_000).toISOString();
      const issued = status === 'issued' || status === 'returned';
      const version = { pending: 1, confirmed: 2, issued: 3, returned: 4, rejected: 2, cancelled: 2 }[status];
      const code = 'KIT-' + createHash('sha1').update(id).digest('hex').slice(0, 8).toUpperCase();
      run(db, 'INSERT INTO requests (id, version, status, owner_id, location_id, start, end, note, code, issued_version, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', id, version, status, owner, loc.id, start, end, null, code, issued ? 3 : null, nowIso, nowIso);
      run(db, 'INSERT INTO request_lines (request_id, equipment_type_id, quantity) VALUES (?, ?, ?)', id, typeId, 1 + (i % 2));
    }
    RACE.requestIds.forEach((id, k) => {
      const code = 'KIT-' + createHash('sha1').update(id).digest('hex').slice(0, 8).toUpperCase();
      run(db, 'INSERT INTO requests (id, version, status, owner_id, location_id, start, end, note, code, issued_version, created_at, updated_at) VALUES (?, 1, ?, ?, ?, ?, ?, NULL, ?, NULL, ?, ?)', id, 'pending', k === 0 ? 'u-org-1' : 'u-org-2', RACE.locationId, RACE.interval.start, RACE.interval.end, code, nowIso, nowIso);
      run(db, 'INSERT INTO request_lines (request_id, equipment_type_id, quantity) VALUES (?, ?, 2)', id, RACE.equipmentTypeId);
    });
  });
}

/** Профиль нагрузки: n дополнительных заявок без влияния на остатки (возвращённые/отклонённые/отменённые/ожидающие). */
export function seedLoad(db: Db, n = 1000, nowIso = '2026-11-30T09:00:00.000Z'): void {
  tx(db, () => {
    const st = ['pending', 'returned', 'rejected', 'cancelled'] as const;
    const ver = { pending: 1, returned: 4, rejected: 2, cancelled: 2 };
    const base = Date.parse('2030-01-01T05:00:00.000Z');
    for (let i = 0; i < n; i++) {
      const id = `load-${String(i + 1).padStart(4, '0')}`;
      const status = st[i % st.length]!;
      const loc = LOCATIONS[i % 3]!.id;
      const start = new Date(base + i * 3_600_000 * 9).toISOString();
      const end = new Date(base + i * 3_600_000 * 9 + 4 * 3_600_000).toISOString();
      const code = 'KIT-' + createHash('sha1').update(id).digest('hex').slice(0, 8).toUpperCase();
      run(db, 'INSERT INTO requests (id, version, status, owner_id, location_id, start, end, note, code, issued_version, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, NULL, ?, ?)', id, ver[status], status, 'u-org-1', loc, start, end, code, nowIso, nowIso);
      run(db, 'INSERT INTO request_lines (request_id, equipment_type_id, quantity) VALUES (?, ?, 1)', id, EQUIPMENT[i % 14]!.id);
    }
  });
}
