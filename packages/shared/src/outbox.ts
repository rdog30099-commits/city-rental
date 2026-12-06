// Очередь команд на устройстве: чистая логика, хранилище подставляется (IndexedDB/Dexie, память в тестах).
import type { CommandDto, RequestDto } from './dto';
import { ApiFailure } from './api-client';

export type QueuedCommand = {
  id: string; // он же Idempotency-Key
  requestId: string;
  ownerId: string;
  expectedVersion: number;
  command: CommandDto;
  createdAt: string;
  state: 'pending' | 'sending' | 'done' | 'conflict' | 'failed' | 'closed'; // closed — закрыто решением пользователя
  dependsOn?: string; // id команды, чьё подтверждение даст версию
  result?: RequestDto;
  conflict?: { current: RequestDto };
  attempts: number;
};

export interface OutboxStore {
  all(): Promise<QueuedCommand[]>;
  put(c: QueuedCommand): Promise<void>;
  clear(ownerId: string): Promise<void>;
}

export class MemoryOutboxStore implements OutboxStore {
  private m = new Map<string, QueuedCommand>();
  async all() {
    return [...this.m.values()].map((c) => structuredClone(c));
  }
  async put(c: QueuedCommand) {
    this.m.set(c.id, structuredClone(c));
  }
  async clear(ownerId: string) {
    for (const [k, v] of this.m) if (v.ownerId === ownerId) this.m.delete(k);
  }
}

type Sender = (c: QueuedCommand, version: number) => Promise<RequestDto>;

export class Outbox {
  constructor(
    private store: OutboxStore,
    private ownerId: string,
    private newId: () => string = () => crypto.randomUUID(),
  ) {}

  /** Сохранить команду ДО показа результата «Ожидает отправки». */
  async enqueue(requestId: string, expectedVersion: number, command: CommandDto, dependsOn?: string): Promise<QueuedCommand> {
    const c: QueuedCommand = {
      id: this.newId(),
      requestId,
      ownerId: this.ownerId,
      expectedVersion,
      command,
      createdAt: new Date().toISOString(),
      state: 'pending',
      dependsOn,
      attempts: 0,
    };
    await this.store.put(c);
    return c;
  }

  async list(): Promise<QueuedCommand[]> {
    return (await this.store.all()).filter((c) => c.ownerId === this.ownerId);
  }

  /** Отправка последовательно по заявке; зависимые ждут подтверждения или разрешения конфликта. */
  async flush(send: Sender): Promise<{ sent: number; stopped: 'auth' | 'conflict' | 'network' | null }> {
    let sent = 0;
    const sorted = (await this.list()).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    // зависимая команда всегда идёт после той, от которой зависит (при равных отметках времени тоже)
    const items: QueuedCommand[] = [];
    const place = (c: QueuedCommand) => {
      if (items.includes(c)) return;
      const dep = c.dependsOn ? sorted.find((x) => x.id === c.dependsOn) : undefined;
      if (dep) place(dep);
      items.push(c);
    };
    sorted.forEach(place);
    const blockedRequests = new Set<string>();
    for (const c of items) {
      if (c.state === 'done' || c.state === 'closed') continue;
      if (c.state === 'conflict' || c.state === 'failed') {
        blockedRequests.add(c.requestId);
        continue;
      }
      if (blockedRequests.has(c.requestId)) continue;
      let version = c.expectedVersion;
      if (c.dependsOn) {
        const dep = items.find((x) => x.id === c.dependsOn);
        if (!dep || dep.state !== 'done' || !dep.result) {
          blockedRequests.add(c.requestId);
          continue;
        }
        version = dep.result.version; // версия из подтверждения выдачи
      }
      c.state = 'sending';
      c.attempts++;
      await this.store.put(c);
      try {
        const result = await send(c, version);
        c.state = 'done';
        c.result = result;
        await this.store.put(c);
        sent++;
      } catch (e) {
        if (e instanceof ApiFailure) {
          if (e.status === 401) {
            c.state = 'pending';
            await this.store.put(c);
            return { sent, stopped: 'auth' };
          }
          if (e.status === 412 && e.body?.error.current) {
            c.state = 'conflict';
            c.conflict = { current: e.body.error.current };
            await this.store.put(c);
            blockedRequests.add(c.requestId);
            continue;
          }
          if (e.retryable) {
            c.state = 'pending';
            await this.store.put(c);
            return { sent, stopped: 'network' };
          }
          c.state = 'failed';
          await this.store.put(c);
          blockedRequests.add(c.requestId);
          continue;
        }
        c.state = 'pending';
        await this.store.put(c);
        return { sent, stopped: 'network' };
      }
    }
    return { sent, stopped: blockedRequests.size ? 'conflict' : null };
  }

  /** Решение пользователя после 412: отправить заново с новой версией и новым ключом. */
  async resolveResend(conflictId: string): Promise<QueuedCommand> {
    const all = await this.list();
    const old = all.find((c) => c.id === conflictId);
    if (!old || old.state !== 'conflict' || !old.conflict) throw new Error('Нет конфликта');
    old.state = 'closed'; // старая команда закрыта решением пользователя
    await this.store.put(old);
    const fresh: QueuedCommand = {
      ...old,
      id: this.newId(),
      expectedVersion: old.conflict.current.version,
      state: 'pending',
      conflict: undefined,
      attempts: 0,
      createdAt: old.createdAt, // сохраняет место в очереди: зависимые идут после неё
    };
    await this.store.put(fresh);
    // зависимые от старой команды переключаем на новую
    for (const c of all) if (c.dependsOn === old.id) await this.store.put({ ...c, dependsOn: fresh.id });
    return fresh;
  }

  async resolveCancel(conflictId: string): Promise<void> {
    const all = await this.list();
    const old = all.find((c) => c.id === conflictId);
    if (!old) return;
    old.state = 'closed';
    await this.store.put(old);
    for (const c of all) if (c.dependsOn === old.id) await this.store.put({ ...c, state: 'closed' });
  }

  hasUnsynced(items: QueuedCommand[]): boolean {
    return items.some((c) => c.state !== 'done' && c.state !== 'closed');
  }
}
