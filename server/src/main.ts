import { openDb } from './db.ts';
import { makeCtx } from './service.ts';
import { seed } from './seed.ts';
import { createApp } from './http.ts';

const dbPath = process.env.DATABASE_PATH ?? 'data/rental.db';
if (dbPath !== ':memory:') (await import('node:fs')).mkdirSync('data', { recursive: true });
const db = openDb(dbPath);
const hasUsers = (db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n > 0;
if (!hasUsers || process.env.RESEED === '1') seed(db);

const app = createApp(makeCtx(db, { retention: Number(process.env.EVENT_RETENTION ?? 10_000) }), {
  distDir: process.env.DIST_DIR ?? 'dist',
  publicDir: process.env.PUBLIC_DIR ?? 'public',
});
const port = Number(process.env.PORT ?? 3000);
app.server.listen(port, () => console.log(`city-rental: http://localhost:${port}  (build ${process.env.COMMIT_SHA ?? 'dev'})`));
