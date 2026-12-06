import { DatabaseSync } from 'node:sqlite';

export type Db = DatabaseSync;

export const SCHEMA_VERSION = 2;

/** Миграции применяются по порядку и идемпотентны: повторный запуск ничего не ломает. */
const MIGRATIONS: string[] = [
  // v1: базовая схема
  `
  CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL, role TEXT NOT NULL, pass_salt TEXT NOT NULL, pass_hash TEXT NOT NULL);
  CREATE TABLE user_locations (user_id TEXT NOT NULL, location_id TEXT NOT NULL, PRIMARY KEY (user_id, location_id));
  CREATE TABLE sessions (token TEXT PRIMARY KEY, user_id TEXT NOT NULL, created_at TEXT NOT NULL);
  CREATE TABLE locations (id TEXT PRIMARY KEY, slug TEXT UNIQUE NOT NULL, name TEXT NOT NULL, time_zone TEXT NOT NULL, hours TEXT NOT NULL, rules TEXT NOT NULL);
  CREATE TABLE equipment_types (id TEXT PRIMARY KEY, name TEXT NOT NULL);
  CREATE TABLE stock (location_id TEXT NOT NULL, equipment_type_id TEXT NOT NULL, total INTEGER NOT NULL CHECK (total >= 0), PRIMARY KEY (location_id, equipment_type_id));
  CREATE TABLE requests (
    id TEXT PRIMARY KEY, version INTEGER NOT NULL, status TEXT NOT NULL,
    owner_id TEXT NOT NULL, location_id TEXT NOT NULL,
    start TEXT NOT NULL, end TEXT NOT NULL, note TEXT, code TEXT NOT NULL,
    issued_version INTEGER, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE INDEX idx_requests_loc_status ON requests (location_id, status);
  CREATE INDEX idx_requests_owner ON requests (owner_id);
  CREATE TABLE request_lines (request_id TEXT NOT NULL, equipment_type_id TEXT NOT NULL, quantity INTEGER NOT NULL CHECK (quantity > 0), PRIMARY KEY (request_id, equipment_type_id));
  CREATE TABLE acts (id TEXT PRIMARY KEY, request_id TEXT NOT NULL, kind TEXT NOT NULL, items_json TEXT NOT NULL, staff_id TEXT NOT NULL, at TEXT NOT NULL);
  CREATE TABLE audit (id INTEGER PRIMARY KEY AUTOINCREMENT, request_id TEXT NOT NULL, action TEXT NOT NULL, actor_id TEXT NOT NULL, at TEXT NOT NULL, request_uid TEXT, version INTEGER NOT NULL);
  CREATE TABLE events (event_id INTEGER PRIMARY KEY AUTOINCREMENT, entity_id TEXT NOT NULL, version INTEGER NOT NULL, type TEXT NOT NULL, location_id TEXT NOT NULL, owner_id TEXT NOT NULL, status TEXT NOT NULL, at TEXT NOT NULL);
  CREATE TABLE idempotency (owner_id TEXT NOT NULL, key TEXT NOT NULL, operation TEXT NOT NULL, body_hash TEXT NOT NULL, status_code INTEGER NOT NULL, response_json TEXT NOT NULL, PRIMARY KEY (owner_id, key));
  `,
  // v2: счётчик для сохранения монотонного курсора после очистки событий
  `
  CREATE TABLE meta (k TEXT PRIMARY KEY, v TEXT NOT NULL);
  INSERT INTO meta (k, v) VALUES ('events_floor', '0');
  `,
];

export function openDb(path = ':memory:'): Db {
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  migrate(db);
  return db;
}

export function migrate(db: Db): void {
  db.exec('PRAGMA user_version');
  const row = db.prepare('PRAGMA user_version').get() as { user_version: number };
  for (let v = row.user_version; v < MIGRATIONS.length; v++) {
    db.exec('BEGIN');
    try {
      db.exec(MIGRATIONS[v]!);
      db.exec(`PRAGMA user_version = ${v + 1}`);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
}

export function tx<T>(db: Db, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

export function all<T>(db: Db, sql: string, ...p: (string | number | null)[]): T[] {
  return db.prepare(sql).all(...p) as unknown as T[];
}
export function one<T>(db: Db, sql: string, ...p: (string | number | null)[]): T | undefined {
  return db.prepare(sql).get(...p) as unknown as T | undefined;
}
export function run(db: Db, sql: string, ...p: (string | number | null)[]) {
  return db.prepare(sql).run(...p);
}
