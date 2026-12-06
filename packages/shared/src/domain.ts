// Доменные правила. Чистые функции, без зависимостей от React/Angular/Vue.

export type Role = 'organizer' | 'dispatcher' | 'staff';

export type RequestStatus =
  | 'pending'
  | 'confirmed'
  | 'rejected'
  | 'cancelled'
  | 'issued'
  | 'returned';

export type Command =
  | { type: 'confirm' }
  | { type: 'reject'; reason?: string }
  | { type: 'cancel' }
  | { type: 'issue'; code: string; items: ItemCondition[] }
  | { type: 'return'; code: string; items: ItemCondition[] }
  | { type: 'note'; note: string };

export type ItemCondition = {
  equipmentTypeId: string;
  quantity: number;
  condition: 'ok' | 'damaged';
  comment?: string;
};

export type Interval = { start: string; end: string }; // ISO UTC, полуоткрытый [start, end)

export type Line = { equipmentTypeId: string; quantity: number };

const TERMINAL: ReadonlySet<RequestStatus> = new Set(['rejected', 'cancelled', 'returned']);

export function isTerminal(s: RequestStatus): boolean {
  return TERMINAL.has(s);
}

/** Допустимый переход статуса. Возвращает новый статус или null. */
export function nextStatus(current: RequestStatus, cmd: Command['type']): RequestStatus | null {
  switch (cmd) {
    case 'confirm':
      return current === 'pending' ? 'confirmed' : null;
    case 'reject':
      return current === 'pending' ? 'rejected' : null;
    case 'cancel':
      return current === 'pending' ? 'cancelled' : null;
    case 'issue':
      return current === 'confirmed' ? 'issued' : null;
    case 'return':
      return current === 'issued' ? 'returned' : null;
    case 'note':
      return current === 'confirmed' ? 'confirmed' : null; // версия растёт, статус тот же
  }
}

/** Какая роль может выполнить команду. */
export function roleAllowed(role: Role, cmd: Command['type']): boolean {
  switch (cmd) {
    case 'cancel':
      return role === 'organizer';
    case 'confirm':
    case 'reject':
    case 'note':
      return role === 'dispatcher';
    case 'issue':
    case 'return':
      return role === 'staff';
  }
}

// ---------- интервалы [start, end) ----------

export function parseInterval(i: Interval): { s: number; e: number } {
  return { s: Date.parse(i.start), e: Date.parse(i.end) };
}

export function isValidInterval(i: Interval): boolean {
  const { s, e } = parseInterval(i);
  return Number.isFinite(s) && Number.isFinite(e) && s < e;
}

/** Пересечение полуоткрытых интервалов: [a,b) и [c,d) пересекаются, если a<d && c<b. */
export function overlaps(a: Interval, b: Interval): boolean {
  const x = parseInterval(a);
  const y = parseInterval(b);
  return x.s < y.e && y.s < x.e;
}

/**
 * Максимальная одновременная занятость в интервале (метод заметающей прямой).
 * Занятость в каждый момент, а не сумма по всем заявкам.
 */
export function peakUsage(target: Interval, bookings: { interval: Interval; quantity: number }[]): number {
  const t = parseInterval(target);
  const events: { at: number; delta: number }[] = [];
  for (const b of bookings) {
    const p = parseInterval(b.interval);
    if (!(p.s < t.e && t.s < p.e)) continue;
    events.push({ at: Math.max(p.s, t.s), delta: b.quantity });
    events.push({ at: Math.min(p.e, t.e), delta: -b.quantity });
  }
  // в момент равенства сначала освобождаем (конец полуоткрытый)
  events.sort((a, b) => a.at - b.at || a.delta - b.delta);
  let cur = 0;
  let peak = 0;
  for (const ev of events) {
    cur += ev.delta;
    if (cur > peak) peak = cur;
  }
  return peak;
}

/** Хватает ли остатка для всех позиций (проверка в каждый момент интервала). */
export function checkAvailability(
  target: Interval,
  lines: Line[],
  stock: Record<string, number>,
  bookings: { equipmentTypeId: string; interval: Interval; quantity: number }[],
): { ok: true } | { ok: false; shortages: { equipmentTypeId: string; requested: number; available: number }[] } {
  const shortages: { equipmentTypeId: string; requested: number; available: number }[] = [];
  const merged = new Map<string, number>();
  for (const l of lines) merged.set(l.equipmentTypeId, (merged.get(l.equipmentTypeId) ?? 0) + l.quantity);
  for (const [typeId, requested] of merged) {
    const total = stock[typeId] ?? 0;
    const used = peakUsage(
      target,
      bookings.filter((b) => b.equipmentTypeId === typeId),
    );
    const available = Math.max(0, total - used);
    if (requested > available) shortages.push({ equipmentTypeId: typeId, requested, available });
  }
  return shortages.length ? { ok: false, shortages } : { ok: true };
}

export function validateIssueItems(
  items: ItemCondition[],
  requested: Line[],
): { field: string; message: string }[] {
  const errs: { field: string; message: string }[] = [];
  const need = new Map(requested.map((l) => [l.equipmentTypeId, l.quantity]));
  const seen = new Set<string>();
  items.forEach((it, idx) => {
    const key = `items.${idx}`;
    seen.add(it.equipmentTypeId);
    const q = need.get(it.equipmentTypeId);
    if (q === undefined) errs.push({ field: `${key}.equipmentTypeId`, message: 'Позиции нет в заявке' });
    else if (it.quantity !== q) errs.push({ field: `${key}.quantity`, message: `Ожидается ${q}` });
    if (it.condition === 'damaged' && !(it.comment && it.comment.trim()))
      errs.push({ field: `${key}.comment`, message: 'При повреждении нужен комментарий' });
  });
  for (const id of need.keys())
    if (!seen.has(id)) errs.push({ field: 'items', message: `Не проверена позиция ${id}` });
  return errs;
}

/** Время площадки: отображение UTC в часовом поясе площадки. */
export function formatInZone(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat('ru-RU', {
    timeZone,
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(new Date(iso));
}

/** Смещение часового пояса (мс) в момент t: локальное время зоны минус UTC. */
function zoneOffsetMs(t: number, timeZone: string): number {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
      .formatToParts(new Date(t))
      .map((x) => [x.type, x.value]),
  ) as Record<string, string>;
  const asUtc = Date.UTC(+p.year!, +p.month! - 1, +p.day!, +p.hour!, +p.minute!, +p.second!);
  return asUtc - Math.floor(t / 1000) * 1000;
}

/** Локальное время площадки ('YYYY-MM-DDTHH:mm') → ISO UTC. */
export function zonedToUtc(local: string, timeZone: string): string {
  const naive = Date.parse(local + ':00Z');
  let t = naive - zoneOffsetMs(naive, timeZone);
  t = naive - zoneOffsetMs(t, timeZone); // второй проход для перехода на летнее время
  return new Date(t).toISOString();
}

/** ISO UTC → 'YYYY-MM-DDTHH:mm' в часовом поясе площадки (для datetime-local). */
export function utcToZoned(iso: string, timeZone: string): string {
  const t = Date.parse(iso);
  return new Date(t + zoneOffsetMs(t, timeZone)).toISOString().slice(0, 16);
}
