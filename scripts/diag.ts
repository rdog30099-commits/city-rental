// Диагностика страницы в настоящем браузере: печатает ошибки консоли, неудачные запросы и итоговую разметку.
// Запуск (сервер запускать не нужно): npx tsx scripts/diag.ts /ops
import { chromium } from 'playwright';
import { openDb } from '../server/src/db.ts';
import { makeCtx } from '../server/src/service.ts';
import { seed } from '../server/src/seed.ts';
import { createApp } from '../server/src/http.ts';

const path = process.argv[2] ?? '/ops';
const db = openDb(':memory:'); seed(db);
const app = createApp(makeCtx(db), { distDir: 'dist', publicDir: 'public' });
await new Promise<void>((r) => app.server.listen(0, r));
const base = `http://127.0.0.1:${(app.server.address() as any).port}`;
const browser = await chromium.launch();
const page = await (await browser.newContext({ serviceWorkers: 'block' })).newPage();
const log = (k: string, t: string) => console.log(`[${k}] ${t.slice(0, 600)}`);
page.on('console', (m) => log('console.' + m.type(), m.text()));
page.on('pageerror', (e) => log('pageerror', e.stack ?? e.message));
page.on('requestfailed', (r) => log('requestfailed', r.url() + ' ' + r.failure()?.errorText));
page.on('response', (r) => { if (r.status() >= 400) log('http ' + r.status(), r.url()); });
console.log('Открываю', base + path);
await page.goto(base + path, { waitUntil: 'networkidle' }).catch((e) => log('goto', String(e)));
await page.waitForTimeout(1500);
console.log('--- адрес после загрузки:', page.url());
console.log('--- текст на странице:\n' + (await page.locator('body').innerText()).slice(0, 800));
console.log('--- разметка #root:\n' + ((await page.locator('#root').innerHTML().catch(() => '(нет #root)')) as string).slice(0, 1200));
await browser.close(); app.server.closeAllConnections(); app.server.close();
