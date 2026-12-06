// IndexedDB через Dexie: очередь команд и снимок назначенной смены. Токены здесь не хранятся.
import Dexie, { type Table } from 'dexie';
import type { OutboxStore, QueuedCommand } from '../../../packages/shared/src/index.ts';

export type ShiftRow = {
  id: string; version: number; status: string; code: string; locationId: string;
  interval: { start: string; end: string }; lines: { equipmentTypeId: string; quantity: number }[];
};
export type ShiftSnapshot = { ownerId: string; items: ShiftRow[]; cursor: number; savedAt: string };

export class FieldDb extends Dexie {
  outbox!: Table<QueuedCommand, string>;
  shift!: Table<ShiftSnapshot, string>;
  constructor(name = 'rental-field') {
    super(name);
    this.version(1).stores({ outbox: 'id, ownerId, requestId' });
    // v2: индекс по состоянию и таблица снимка смены. Записанные команды сохраняются;
    // «sending» (приложение закрыли посреди отправки) возвращается в «pending» и уходит повторно с тем же ключом — дублей нет.
    this.version(2)
      .stores({ outbox: 'id, ownerId, requestId, state', shift: 'ownerId' })
      .upgrade((tx) => tx.table('outbox').toCollection().modify((c: QueuedCommand) => { if (c.state === 'sending') c.state = 'pending'; }));
  }
}

export const db = new FieldDb();

export class DexieOutboxStore implements OutboxStore {
  constructor(private d: FieldDb = db) {}
  all() { return this.d.outbox.toArray(); }
  async put(c: QueuedCommand) { await this.d.outbox.put(c); }
  async clear(ownerId: string) { await this.d.outbox.where('ownerId').equals(ownerId).delete(); }
}

/** Снимок смены: только рабочие поля, привязан к аккаунту; у другого владельца не читается. */
export const shiftSnapshot = {
  async save(ownerId: string, items: ShiftRow[], cursor: number) {
    const minimal = items.map(({ id, version, status, code, locationId, interval, lines }) => ({ id, version, status, code, locationId, interval, lines }));
    await db.shift.put({ ownerId, items: minimal, cursor, savedAt: new Date().toISOString() });
  },
  load: (ownerId: string) => db.shift.get(ownerId),
  clear: (ownerId: string) => db.shift.delete(ownerId),
};
