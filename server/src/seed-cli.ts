import { openDb } from './db.ts';
import { seed, seedLoad } from './seed.ts';

const path = process.env.DATABASE_PATH ?? 'data/rental.db';
(await import('node:fs')).mkdirSync('data', { recursive: true });
const db = openDb(path);
seed(db);
if (process.argv.includes('--load')) seedLoad(db, Number(process.env.LOAD_N ?? 1000));
console.log(`seeded ${path}${process.argv.includes('--load') ? ' (+ профиль нагрузки)' : ''}`);
