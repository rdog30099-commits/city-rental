// Контракт виджета «сводка смены» (Vue → Angular). Чистая логика без DOM-фреймворков: проверяется тестами в Node.
export const SCHEMA_VERSION = 2;
export const SHIFT_EVENT = 'field:shift-selected';

export type ShiftSelected = { schema: number; locationId: string };
export type ShiftSummary = { locationId: string; issued: number; confirmed: number; overdue: number };

/** Аргумент события проверяется на границе: неизвестная версия схемы отбрасывается. */
export function parseShiftEvent(detail: unknown): ShiftSelected | null {
  if (!detail || typeof detail !== 'object') return null;
  const d = detail as Record<string, unknown>;
  if (d.schema !== SCHEMA_VERSION || typeof d.locationId !== 'string' || !d.locationId) return null;
  return { schema: SCHEMA_VERSION, locationId: d.locationId };
}

export function summarize(items: { locationId: string; status: string; interval: { end: string } }[], locationId: string, now: Date): ShiftSummary {
  const mine = items.filter((r) => r.locationId === locationId);
  return {
    locationId,
    confirmed: mine.filter((r) => r.status === 'confirmed').length,
    issued: mine.filter((r) => r.status === 'issued').length,
    overdue: mine.filter((r) => r.status === 'issued' && Date.parse(r.interval.end) < now.getTime()).length,
  };
}

export type WidgetHost = {
  load: () => Promise<void>; // загрузка удалённого модуля (динамический import / Module Federation)
  target: { addEventListener: (t: string, f: (e: { detail: unknown }) => void) => void; removeEventListener: (t: string, f: (e: { detail: unknown }) => void) => void };
  onFilter: (locationId: string) => void;
  onFallback: (reason: string) => void;
  timeoutMs?: number;
};

/**
 * Лениво загружает виджет. При ошибке или тайм-ауте включает запасное представление (приложение продолжает работать).
 * Возвращает функцию очистки: подписка на событие снимается при уничтожении компонента.
 */
export async function mountWidget(h: WidgetHost): Promise<() => void> {
  const handler = (e: { detail: unknown }) => {
    const p = parseShiftEvent(e.detail);
    if (p) h.onFilter(p.locationId);
  };
  try {
    await Promise.race([h.load(), new Promise<never>((_, rej) => setTimeout(() => rej(new Error('timeout')), h.timeoutMs ?? 3000))]);
  } catch (e) {
    h.onFallback((e as Error).message || 'widget unavailable');
    return () => {};
  }
  h.target.addEventListener(SHIFT_EVENT, handler);
  return () => h.target.removeEventListener(SHIFT_EVENT, handler);
}
