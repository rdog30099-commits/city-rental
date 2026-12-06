import { createHash, randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import {
  CommandSchema,
  CreateRequestSchema,
  checkAvailability,
  peakUsage,
  nextStatus,
  roleAllowed,
  validateIssueItems,
  zodFields,
  type ApiError,
  type Role,
  type ServerEvent,
  type RequestDto,
} from '../../packages/shared/src/index.ts';
import { all, one, run, tx, type Db } from './db.ts';

export type Ctx = { db: Db; now: () => Date; newId: () => string; retention: number };
export type Principal = { id: string; role: Role; name: string; locationIds: string[] };
export type Result = { status: number; body: unknown; headers?: Record<string, string> };

const FOREVER = '9999-12-31T00:00:00.000Z';

export function makeCtx(db: Db, over: Partial<Ctx> = {}): Ctx {
  return { db, now: () => new Date(), newId: () => randomUUID(), retention: 10_000, ...over };
}

function err(status: number, code: ApiError['error']['code'], message: string, extra: Partial<ApiError['error']> = {}): Result {
  return { status, body: { error: { code, message, ...extra } } satisfies ApiError };
}

// ---------- пароли и сессии ----------
export function hashPassword(password: string, salt = randomBytes(16).toString('hex')) {
  return { salt, hash: scryptSync(password, salt, 32).toString('hex') };
}

export function login(ctx: Ctx, email: string, password: string): Result {
  const u = one<{ id: string; name: string; role: Role; pass_salt: string; pass_hash: string }>(
    ctx.db,
    'SELECT * FROM users WHERE email = ?',
    email,
  );
  const bad = err(401, 'unauthorized', 'Неверный логин или пароль');
  if (!u) return bad;
  const h = Buffer.from(hashPassword(password, u.pass_salt).hash, 'hex');
  if (!timingSafeEqual(h, Buffer.from(u.pass_hash, 'hex'))) return bad;
  const token = randomBytes(24).toString('hex');
  run(ctx.db, 'INSERT INTO sessions (token, user_id, created_at) VALUES (?, ?, ?)', token, u.id, ctx.now().toISOString());
  const locationIds = all<{ location_id: string }>(ctx.db, 'SELECT location_id FROM user_locations WHERE user_id = ?', u.id).map((r) => r.location_id);
  return { status: 200, body: { token, user: { id: u.id, name: u.name, role: u.role, locationIds } } };
}

export function authenticate(ctx: Ctx, token: string | null): Principal | null {
  if (!token) return null;
  const u = one<{ id: string; name: string; role: Role }>(
    ctx.db,
    'SELECT u.id, u.name, u.role FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ?',
    token,
  );
  if (!u) return null;
  const locationIds = all<{ location_id: string }>(ctx.db, 'SELECT location_id FROM user_locations WHERE user_id = ?', u.id).map((r) => r.location_id);
  return { id: u.id, name: u.name, role: u.role, locationIds };
}

export function logout(ctx: Ctx, token: string): Result {
  run(ctx.db, 'DELETE FROM sessions WHERE token = ?', token);
  return { status: 204, body: null };
}

// ---------- чтение моделей ----------
type ReqRow = {
  id: string; version: number; status: RequestDto['status']; owner_id: string; location_id: string;
  start: string; end: string; note: string | null; code: string; issued_version: number | null;
  created_at: string; updated_at: string;
};

function toDto(ctx: Ctx, r: ReqRow): RequestDto {
  const lines = all<{ equipment_type_id: string; quantity: number }>(
    ctx.db,
    'SELECT equipment_type_id, quantity FROM request_lines WHERE request_id = ? ORDER BY equipment_type_id',
    r.id,
  ).map((l) => ({ equipmentTypeId: l.equipment_type_id, quantity: l.quantity }));
  return {
    id: r.id, version: r.version, status: r.status, ownerId: r.owner_id, locationId: r.location_id,
    interval: { start: r.start, end: r.end }, lines, note: r.note, code: r.code,
    issuedVersion: r.issued_version, createdAt: r.created_at, updatedAt: r.updated_at,
  };
}

function visible(p: Principal, r: ReqRow): boolean {
  if (p.role === 'organizer') return r.owner_id === p.id;
  return p.locationIds.includes(r.location_id);
}

function cursorNow(ctx: Ctx): number {
  return one<{ m: number | null }>(ctx.db, 'SELECT MAX(event_id) AS m FROM events')?.m ?? Number(one<{ v: string }>(ctx.db, "SELECT v FROM meta WHERE k='events_floor'")!.v);
}

/** Брони, занимающие остаток. Выданная заявка учитывается один раз; просроченная держит остаток до возврата. */
function activeBookings(ctx: Ctx, locationId: string, excludeId: string | null) {
  const now = ctx.now().toISOString();
  return all<{ equipment_type_id: string; start: string; end: string; status: string; quantity: number }>(
    ctx.db,
    `SELECT l.equipment_type_id, r.start, r.end, r.status, l.quantity
       FROM requests r JOIN request_lines l ON l.request_id = r.id
      WHERE r.location_id = ? AND r.status IN ('confirmed','issued') AND r.id != ?`,
    locationId,
    excludeId ?? '',
  ).map((b) => ({
    equipmentTypeId: b.equipment_type_id,
    quantity: b.quantity,
    interval: { start: b.start, end: b.status === 'issued' && b.end < now ? FOREVER : b.end },
  }));
}

function stockFor(ctx: Ctx, locationId: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const s of all<{ equipment_type_id: string; total: number }>(ctx.db, 'SELECT equipment_type_id, total FROM stock WHERE location_id = ?', locationId))
    out[s.equipment_type_id] = s.total;
  return out;
}

function availabilityFor(ctx: Ctx, r: RequestDto) {
  return checkAvailability(r.interval, r.lines, stockFor(ctx, r.locationId), activeBookings(ctx, r.locationId, r.id));
}

function warningsFor(ctx: Ctx, r: RequestDto): string[] {
  if (r.status !== 'confirmed') return [];
  const a = availabilityFor(ctx, r);
  if (a.ok) return [];
  return a.shortages.map((s) => `Просрочка другого комплекта: ${s.equipmentTypeId} — нужно ${s.requested}, доступно ${s.available}. Выдача будет заблокирована.`);
}

// ---------- публичное ----------
export function listLocations(ctx: Ctx): Result {
  const items = all<{ id: string; slug: string; name: string; time_zone: string }>(ctx.db, 'SELECT id, slug, name, time_zone FROM locations ORDER BY id').map((l) => ({
    id: l.id, slug: l.slug, name: l.name, timeZone: l.time_zone,
  }));
  return { status: 200, body: { items } };
}

export function getCatalog(ctx: Ctx, q: { locationId: string | null; start: string | null; end: string | null; limit?: number; after?: string | null }): Result {
  if (!q.locationId || !q.start || !q.end) return err(422, 'validation', 'Нужны locationId, start, end', { fields: [{ field: 'query', message: 'locationId, start, end обязательны' }] });
  if (Number.isNaN(Date.parse(q.start)) || Number.isNaN(Date.parse(q.end)) || Date.parse(q.start) >= Date.parse(q.end))
    return err(422, 'validation', 'Некорректный интервал', { fields: [{ field: 'end', message: 'Начало должно быть раньше конца' }] });
  const loc = one(ctx.db, 'SELECT id FROM locations WHERE id = ?', q.locationId);
  if (!loc) return err(404, 'not_found', 'Площадка не найдена');
  const interval = { start: q.start, end: q.end };
  // снимок и курсор потока читаются в одной транзакции — согласованная исходная позиция
  return tx(ctx.db, () => {
    const cursor = cursorNow(ctx);
    const stock = stockFor(ctx, q.locationId!);
    const bookings = activeBookings(ctx, q.locationId!, null);
    const names = new Map(all<{ id: string; name: string }>(ctx.db, 'SELECT id, name FROM equipment_types').map((e) => [e.id, e.name]));
    const ids = Object.keys(stock).sort();
    const limit = Math.min(Math.max(q.limit ?? 100, 1), 200);
    const startIdx = q.after ? ids.indexOf(q.after) + 1 : 0;
    const page = ids.slice(startIdx, startIdx + limit);
    const items = page.map((id) => {
      const used = peakUsage(interval, bookings.filter((b) => b.equipmentTypeId === id));
      const total = stock[id]!;
      return { equipmentTypeId: id, name: names.get(id) ?? id, total, available: Math.max(0, total - used) };
    });
    const next = startIdx + limit < ids.length ? page[page.length - 1]! : null;
    return { status: 200, body: { items, next, cursor } };
  });
}

export function getLocationPublic(ctx: Ctx, slug: string) {
  return one<{ id: string; slug: string; name: string; time_zone: string; hours: string; rules: string }>(ctx.db, 'SELECT * FROM locations WHERE slug = ?', slug);
}

// ---------- заявки ----------
function bodyHash(v: unknown): string {
  return createHash('sha256').update(JSON.stringify(v)).digest('hex');
}

function replay(ctx: Ctx, owner: string, key: string | null, op: string, hash: string): Result | null {
  if (!key) return null;
  const row = one<{ operation: string; body_hash: string; status_code: number; response_json: string }>(
    ctx.db,
    'SELECT * FROM idempotency WHERE owner_id = ? AND key = ?',
    owner,
    key,
  );
  if (!row) return null;
  if (row.operation !== op || row.body_hash !== hash)
    return err(409, 'idempotency_mismatch', 'Ключ идемпотентности уже использован для другой операции или данных');
  return { status: row.status_code, body: JSON.parse(row.response_json), headers: { 'idempotent-replay': 'true' } };
}

function storeIdem(ctx: Ctx, owner: string, key: string | null, op: string, hash: string, status: number, body: unknown) {
  if (!key) return;
  run(ctx.db, 'INSERT INTO idempotency (owner_id, key, operation, body_hash, status_code, response_json) VALUES (?, ?, ?, ?, ?, ?)', owner, key, op, hash, status, JSON.stringify(body));
}

function writeEventAndAudit(ctx: Ctx, dto: RequestDto, type: ServerEvent['type'], action: string, actor: string, reqUid: string | null) {
  const at = ctx.now().toISOString();
  run(ctx.db, 'INSERT INTO audit (request_id, action, actor_id, at, request_uid, version) VALUES (?, ?, ?, ?, ?, ?)', dto.id, action, actor, at, reqUid, dto.version);
  // transactional outbox: событие пишется в той же транзакции, что и изменение
  run(ctx.db, 'INSERT INTO events (entity_id, version, type, location_id, owner_id, status, at) VALUES (?, ?, ?, ?, ?, ?, ?)', dto.id, dto.version, type, dto.locationId, dto.ownerId, dto.status, at);
  const max = one<{ m: number }>(ctx.db, 'SELECT MAX(event_id) AS m FROM events')!.m;
  const floor = max - ctx.retention;
  if (floor > 0) {
    run(ctx.db, 'DELETE FROM events WHERE event_id <= ?', floor);
    run(ctx.db, "UPDATE meta SET v = ? WHERE k = 'events_floor'", String(floor));
  }
}

export function createRequest(ctx: Ctx, p: Principal, raw: unknown, key: string | null, reqUid: string | null): Result {
  if (p.role !== 'organizer') return err(403, 'forbidden', 'Заявки создаёт организатор');
  const parsed = CreateRequestSchema.safeParse(raw);
  if (!parsed.success) return err(422, 'validation', 'Ошибка данных', { fields: zodFields(parsed.error) });
  const dto = parsed.data;
  const op = 'POST /requests';
  const hash = bodyHash(dto);
  return tx(ctx.db, () => {
    const rep = replay(ctx, p.id, key, op, hash);
    if (rep) return rep;
    if (!one(ctx.db, 'SELECT id FROM locations WHERE id = ?', dto.locationId))
      return err(422, 'validation', 'Ошибка данных', { fields: [{ field: 'locationId', message: 'Площадка не найдена' }] });
    const stock = stockFor(ctx, dto.locationId);
    const fields: { field: string; message: string }[] = [];
    dto.lines.forEach((l, i) => { if (!(l.equipmentTypeId in stock)) fields.push({ field: `lines.${i}.equipmentTypeId`, message: 'Нет такого оборудования на площадке' }); });
    const seen = new Set<string>();
    dto.lines.forEach((l, i) => { if (seen.has(l.equipmentTypeId)) fields.push({ field: `lines.${i}.equipmentTypeId`, message: 'Позиция повторяется' }); seen.add(l.equipmentTypeId); });
    if (fields.length) return err(422, 'validation', 'Ошибка данных', { fields });
    const id = ctx.newId();
    const now = ctx.now().toISOString();
    const code = 'KIT-' + createHash('sha1').update(id).digest('hex').slice(0, 8).toUpperCase();
    run(ctx.db, 'INSERT INTO requests (id, version, status, owner_id, location_id, start, end, note, code, issued_version, created_at, updated_at) VALUES (?, 1, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)', id, 'pending', p.id, dto.locationId, dto.interval.start, dto.interval.end, dto.note ?? null, code, now, now);
    for (const l of dto.lines) run(ctx.db, 'INSERT INTO request_lines (request_id, equipment_type_id, quantity) VALUES (?, ?, ?)', id, l.equipmentTypeId, l.quantity);
    const out = toDto(ctx, one<ReqRow>(ctx.db, 'SELECT * FROM requests WHERE id = ?', id)!);
    writeEventAndAudit(ctx, out, 'request.created', 'create', p.id, reqUid);
    storeIdem(ctx, p.id, key, op, hash, 201, out);
    return { status: 201, body: out, headers: { etag: `"${out.version}"`, location: `/api/v1/requests/${id}` } };
  });
}

export function listRequests(ctx: Ctx, p: Principal, q: { status?: string | null; limit?: number; after?: string | null }): Result {
  const limit = Math.min(Math.max(q.limit ?? 50, 1), 1000);
  return tx(ctx.db, () => {
    const cursor = cursorNow(ctx);
    const rows = all<ReqRow>(ctx.db, 'SELECT * FROM requests ORDER BY created_at, id').filter((r) => visible(p, r) && (!q.status || r.status === q.status));
    const start = q.after ? rows.findIndex((r) => r.id === q.after) + 1 : 0;
    const page = rows.slice(start, start + limit);
    const next = start + limit < rows.length ? page[page.length - 1]!.id : null;
    return { status: 200, body: { items: page.map((r) => toDto(ctx, r)), next, cursor } };
  });
}

export function getRequest(ctx: Ctx, p: Principal, id: string): Result {
  const r = one<ReqRow>(ctx.db, 'SELECT * FROM requests WHERE id = ?', id);
  if (!r || !visible(p, r)) return err(404, 'not_found', 'Заявка не найдена');
  const dto = toDto(ctx, r);
  const body = p.role === 'dispatcher' ? { ...dto, warnings: warningsFor(ctx, dto) } : dto;
  return { status: 200, body, headers: { etag: `"${dto.version}"` } };
}

export function getAudit(ctx: Ctx, p: Principal, id: string): Result {
  const r = one<ReqRow>(ctx.db, 'SELECT * FROM requests WHERE id = ?', id);
  if (!r || !visible(p, r)) return err(404, 'not_found', 'Заявка не найдена');
  if (p.role === 'staff') return err(403, 'forbidden', 'Журнал доступен диспетчеру и организатору');
  const items = all<Record<string, unknown>>(ctx.db, 'SELECT id, action, actor_id AS actorId, at, request_uid AS requestId, version FROM audit WHERE request_id = ? ORDER BY id', id);
  return { status: 200, body: { items } };
}

export function fieldTasks(ctx: Ctx, p: Principal): Result {
  if (p.role !== 'staff') return err(403, 'forbidden', 'Задания смены доступны сотруднику');
  return tx(ctx.db, () => {
    const cursor = cursorNow(ctx);
    const rows = all<ReqRow>(ctx.db, "SELECT * FROM requests WHERE status IN ('confirmed','issued') ORDER BY start, id").filter((r) => p.locationIds.includes(r.location_id));
    return { status: 200, body: { items: rows.map((r) => toDto(ctx, r)), cursor } };
  });
}

const EVENT_TYPE: Record<string, ServerEvent['type']> = {
  confirm: 'request.confirmed', reject: 'request.rejected', cancel: 'request.cancelled',
  issue: 'request.issued', return: 'request.returned', note: 'request.noted',
};

export function runCommand(ctx: Ctx, p: Principal, id: string, raw: unknown, ifMatch: string | null, key: string | null, reqUid: string | null): Result {
  return tx(ctx.db, () => {
    const row = one<ReqRow>(ctx.db, 'SELECT * FROM requests WHERE id = ?', id);
    if (!row || !visible(p, row)) return err(404, 'not_found', 'Заявка не найдена');
    const parsed = CommandSchema.safeParse(raw);
    if (!parsed.success) return err(422, 'validation', 'Ошибка данных', { fields: zodFields(parsed.error) });
    const cmd = parsed.data;
    if (!roleAllowed(p.role, cmd.type)) return err(403, 'forbidden', 'Команда недоступна для вашей роли');
    if (cmd.type === 'cancel' && row.owner_id !== p.id) return err(404, 'not_found', 'Заявка не найдена');

    // 1) повтор распознаётся ДО проверки текущей версии
    const op = `POST /requests/${id}/commands`;
    const hash = bodyHash(cmd);
    const rep = replay(ctx, p.id, key, op, hash);
    if (rep) return rep;

    // 2) предусловие версии
    if (ifMatch === null) return err(428, 'precondition_failed', 'Нужен заголовок If-Match с версией заявки');
    const expected = Number(ifMatch.replace(/^W\//, '').replace(/"/g, ''));
    const current = toDto(ctx, row);
    if (!Number.isInteger(expected) || expected !== row.version)
      return { ...err(412, 'precondition_failed', 'Версия заявки устарела', { current }), headers: { etag: `"${row.version}"` } };

    // 3) переход статуса
    const target = nextStatus(row.status, cmd.type);
    if (!target) return err(422, 'invalid_transition', `Из статуса «${row.status}» команда «${cmd.type}» недопустима`);

    // 4) бизнес-проверки
    if (cmd.type === 'confirm') {
      const a = availabilityFor(ctx, current);
      if (!a.ok) return err(409, 'conflict', 'Недостаточно остатка: заявка не подтверждена целиком', { shortages: a.shortages });
    }
    if (cmd.type === 'issue' || cmd.type === 'return') {
      const fields: { field: string; message: string }[] = [];
      if (cmd.code.trim().toUpperCase() !== row.code) fields.push({ field: 'code', message: 'Код комплекта не совпадает с заявкой' });
      fields.push(...validateIssueItems(cmd.items, current.lines));
      if (fields.length) return err(422, 'validation', 'Ошибка данных', { fields });
    }
    if (cmd.type === 'issue') {
      const a = availabilityFor(ctx, current);
      if (!a.ok) return err(409, 'conflict', 'Выдача заблокирована: остаток занят просроченным комплектом', { shortages: a.shortages });
    }

    // 5) применение: версия +1, статус, акт, аудит, событие, ключ — одной транзакцией
    const now = ctx.now().toISOString();
    const newVersion = row.version + 1;
    const note = cmd.type === 'note' ? cmd.note : row.note;
    run(ctx.db, 'UPDATE requests SET version = ?, status = ?, note = ?, issued_version = ?, updated_at = ? WHERE id = ?', newVersion, target, note, cmd.type === 'issue' ? newVersion : row.issued_version, now, id);
    if (cmd.type === 'issue' || cmd.type === 'return')
      run(ctx.db, 'INSERT INTO acts (id, request_id, kind, items_json, staff_id, at) VALUES (?, ?, ?, ?, ?, ?)', ctx.newId(), id, cmd.type, JSON.stringify(cmd.items), p.id, now);
    const out = toDto(ctx, one<ReqRow>(ctx.db, 'SELECT * FROM requests WHERE id = ?', id)!);
    writeEventAndAudit(ctx, out, EVENT_TYPE[cmd.type]!, cmd.type, p.id, reqUid);
    storeIdem(ctx, p.id, key, op, hash, 200, out);
    return { status: 200, body: out, headers: { etag: `"${out.version}"` } };
  });
}

// ---------- события ----------
export function eventVisible(p: Principal, e: { owner_id: string; location_id: string }): boolean {
  return p.role === 'organizer' ? e.owner_id === p.id : p.locationIds.includes(e.location_id);
}

/** Чтение событий с курсора. Если курсор старше срока хранения — просим клиента загрузить снимок. */
export function eventsSince(ctx: Ctx, p: Principal, cursor: number): { reset: boolean; cursor: number; events: ServerEvent[] } {
  const floor = Number(one<{ v: string }>(ctx.db, "SELECT v FROM meta WHERE k='events_floor'")!.v);
  const head = cursorNow(ctx);
  if (cursor < floor) return { reset: true, cursor: head, events: [] };
  const rows = all<{ event_id: number; entity_id: string; version: number; type: ServerEvent['type']; location_id: string; owner_id: string; status: ServerEvent['status']; at: string }>(
    ctx.db,
    'SELECT * FROM events WHERE event_id > ? ORDER BY event_id',
    cursor,
  );
  const events = rows.filter((e) => eventVisible(p, e)).map((e) => ({
    eventId: e.event_id, entityId: e.entity_id, version: e.version, type: e.type, locationId: e.location_id, ownerId: e.owner_id, status: e.status, at: e.at,
  }));
  return { reset: false, cursor: rows.length ? rows[rows.length - 1]!.event_id : Math.max(cursor, head), events };
}
