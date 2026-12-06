// Клиент SSE на fetch (EventSource не умеет заголовок Authorization). Возобновление по курсору, дедупликация, сброс по снимку.
import type { ServerEvent } from './dto';

export type EventStreamOptions = {
  baseUrl?: string;
  getToken: () => string | null;
  getCursor: () => number;
  onEvent: (e: ServerEvent) => void;
  onReset: (newCursor: number) => void | Promise<void>;
  onStatus?: (s: 'open' | 'closed') => void;
  signal: AbortSignal;
  fetchImpl?: typeof fetch;
  retryMs?: number;
};

/** Разбор текстового потока SSE в сообщения {id,event,data}. */
export function parseSse(buffer: string): { messages: { id?: string; event: string; data: string }[]; rest: string } {
  const parts = buffer.split('\n\n');
  const rest = parts.pop() ?? '';
  const messages = [];
  for (const raw of parts) {
    let id: string | undefined, event = 'message', data = '';
    for (const line of raw.split('\n')) {
      if (line.startsWith(':')) continue;
      if (line.startsWith('id:')) id = line.slice(3).trim();
      else if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) data += line.slice(5).trim();
    }
    if (data || event !== 'message') messages.push({ id, event, data });
  }
  return { messages, rest };
}

/** Возвращает промис, который завершается при отмене signal. Подписка очищается через AbortController. */
export async function runEventStream(o: EventStreamOptions): Promise<void> {
  const f = o.fetchImpl ?? fetch;
  const seen = new Set<number>();
  while (!o.signal.aborted) {
    try {
      const res = await f(`${o.baseUrl ?? '/api/v1'}/events`, {
        headers: { authorization: `Bearer ${o.getToken() ?? ''}`, 'last-event-id': String(o.getCursor()) },
        signal: o.signal,
      });
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
      o.onStatus?.('open');
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        const p = parseSse(buf);
        buf = p.rest;
        for (const m of p.messages) {
          if (m.event === 'reset') await o.onReset(JSON.parse(m.data).cursor);
          else if (m.event === 'change') {
            const e = JSON.parse(m.data) as ServerEvent;
            if (seen.has(e.eventId)) continue; // дубль по eventId
            seen.add(e.eventId);
            o.onEvent(e);
          }
        }
      }
    } catch (e) {
      if (o.signal.aborted) break;
    }
    o.onStatus?.('closed');
    if (o.signal.aborted) break;
    await new Promise((r) => setTimeout(r, o.retryMs ?? 1000));
  }
}

/** Применение события к локальному представлению: устаревшие версии игнорируются. */
export function applyVersioned<T extends { id: string; version: number }>(map: Record<string, T>, e: ServerEvent): { stale: boolean; needsFetch: boolean } {
  const cur = map[e.entityId];
  if (cur && cur.version >= e.version) return { stale: true, needsFetch: false };
  return { stale: false, needsFetch: true };
}
