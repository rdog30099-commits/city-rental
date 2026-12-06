// Хранилище черновика по принципу Redux: единственный reducer, действия, подписка. Черновик живёт в sessionStorage.
import { useSyncExternalStore } from 'react';

export type Draft = {
  step: 1 | 2 | 3;
  locationId: string;
  start: string; // datetime-local в часовом поясе площадки
  end: string;
  lines: Record<string, number>;
  note: string;
  idempotencyKey: string; // один ключ на черновик: повторная отправка не создаёт вторую заявку
};

export const emptyDraft = (): Draft => ({ step: 1, locationId: '', start: '', end: '', lines: {}, note: '', idempotencyKey: crypto.randomUUID() });

export type Action =
  | { type: 'patch'; patch: Partial<Draft> }
  | { type: 'setQty'; id: string; qty: number }
  | { type: 'reset' }
  | { type: 'restore'; draft: Draft };

export function reducer(s: Draft, a: Action): Draft {
  switch (a.type) {
    case 'patch': return { ...s, ...a.patch };
    case 'setQty': {
      const lines = { ...s.lines };
      if (a.qty > 0) lines[a.id] = a.qty; else delete lines[a.id];
      return { ...s, lines };
    }
    case 'reset': return emptyDraft();
    case 'restore': return a.draft;
  }
}

const KEY = 'rental.draft.v1';
let state: Draft = emptyDraft();
const subs = new Set<() => void>();

export function loadSavedDraft(): Draft | null {
  try { const raw = sessionStorage.getItem(KEY); return raw ? (JSON.parse(raw) as Draft) : null; } catch { return null; }
}
export function dispatch(a: Action) {
  state = reducer(state, a);
  try {
    if (a.type === 'reset') sessionStorage.removeItem(KEY);
    else sessionStorage.setItem(KEY, JSON.stringify(state));
  } catch { /* хранилище недоступно — черновик живёт только в памяти */ }
  subs.forEach((f) => f());
}
export const getDraft = () => state;
export function useDraft(): Draft {
  return useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => state, () => state);
}
