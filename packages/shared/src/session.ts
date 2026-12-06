// Сессии для трёх приложений. В одном браузере можно одновременно быть организатором, диспетчером и сотрудником:
// у каждой роли своя запись, поэтому вход в один кабинет не выбрасывает из другого. Токен живёт только здесь.
export type StoredUser = { id: string; name: string; role: string; locationIds: string[] };
export type StoredSession = { token: string; user: StoredUser };

/** Последний выполненный вход (используется вне кабинетов и как запасной вариант). */
export const SESSION_KEY = 'rental.session.v1';
/** Сессии по ролям: { organizer, dispatcher, staff }. */
export const SESSIONS_KEY = 'rental.sessions.v2';

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
const store = (): Store | null => { try { return globalThis.localStorage ?? null; } catch { return null; } };

/** Роль кабинета по адресу страницы; null вне кабинетов и вне браузера. */
export function cabinetRole(): string | null {
  try {
    const p = (globalThis as { location?: { pathname?: string } }).location?.pathname ?? '';
    for (const [prefix, role] of Object.entries(CABINET_ROLES)) if (p === prefix || p.startsWith(prefix + '/')) return role;
  } catch { /* не браузер */ }
  return null;
}

const valid = (v: unknown): v is StoredSession => !!v && typeof v === 'object' && typeof (v as StoredSession).token === 'string' && !!(v as StoredSession).user && typeof (v as StoredSession).user.role === 'string';
function readJson(s: Store | null, key: string): unknown { try { const v = s?.getItem(key); return v ? JSON.parse(v) : null; } catch { return null; } }
function readMap(s: Store | null): Record<string, StoredSession> {
  const m = readJson(s, SESSIONS_KEY);
  return m && typeof m === 'object' ? (m as Record<string, StoredSession>) : {};
}

/** Сессия для роли кабинета, в котором мы находимся. Вне кабинета — последний вход. */
export function readSession(s: Store | null = store(), role: string | null = cabinetRole()): StoredSession | null {
  const last = readJson(s, SESSION_KEY);
  if (!role) return valid(last) ? last : null;
  const own = readMap(s)[role];
  if (valid(own)) return own;
  return valid(last) && last.user.role === role ? last : null; // сессия, сохранённая старой версией
}
const notify = () => { try { (globalThis as { dispatchEvent?: (e: Event) => boolean }).dispatchEvent?.(new Event('rental:session')); } catch { /* не браузер */ } };
export function writeSession(v: StoredSession, s: Store | null = store()) {
  try {
    const m = readMap(s); m[v.user.role] = v;
    s?.setItem(SESSIONS_KEY, JSON.stringify(m));
    s?.setItem(SESSION_KEY, JSON.stringify(v));
  } catch { /* приватный режим */ }
  notify();
}
/** Выход из кабинета текущей роли; all = true или вне кабинета — выход везде. */
export function clearSession(s: Store | null = store(), role: string | null = cabinetRole(), all = false) {
  try {
    if (all || !role) { s?.removeItem(SESSIONS_KEY); s?.removeItem(SESSION_KEY); }
    else {
      const m = readMap(s); delete m[role];
      if (Object.keys(m).length) s?.setItem(SESSIONS_KEY, JSON.stringify(m)); else s?.removeItem(SESSIONS_KEY);
      const last = readJson(s, SESSION_KEY);
      if (valid(last) && last.user.role === role) s?.removeItem(SESSION_KEY);
    }
  } catch { /* ignore */ }
  notify();
}

/** Роли, которым разрешён каждый кабинет: используется guard-ами Angular и Vue и навигацией. */
export const CABINET_ROLES = { '/catalog': 'organizer', '/requests': 'organizer', '/ops': 'dispatcher', '/field': 'staff' } as const;
export function homeFor(role: string): string {
  return role === 'dispatcher' ? '/ops/requests' : role === 'staff' ? '/field/tasks' : '/catalog';
}
