// E2E PWA в Chromium: оболочка без сети, offline fallback, уведомление об обновлении по выбору пользователя, очистка старых кешей.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../../server/src/db.ts';
import { makeCtx } from '../../server/src/service.ts';
import { seed } from '../../server/src/seed.ts';
import { createApp } from '../../server/src/http.ts';

const pub = mkdtempSync(join(tmpdir(), 'pub-'));
cpSync('public', pub, { recursive: true });
const db = openDb(':memory:'); seed(db);
const app = createApp(makeCtx(db), { distDir: 'dist', publicDir: pub });
await new Promise<void>((r) => app.server.listen(0, r));
const base = `http://127.0.0.1:${(app.server.address() as any).port}`;

const browser = await chromium.launch();
const ctx = await browser.newContext({ serviceWorkers: 'allow' });
const page = await ctx.newPage();
try {
  await page.goto(`${base}/field/tasks`);
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  // страница должна оказаться под управлением worker; на медленных машинах первая загрузка может перезапуститься сама
  for (let i = 0; i < 5; i++) {
    try { await page.goto(`${base}/field/tasks`, { waitUntil: 'load' }); } catch { /* переход прерван перезапуском — повторяем */ }
    await page.waitForTimeout(500);
    if (await page.evaluate(() => !!navigator.serviceWorker.controller).catch(() => false)) break;
  }
  assert.ok(await page.evaluate(() => !!navigator.serviceWorker.controller), 'worker управляет страницей');
  const keys1 = await page.evaluate(() => caches.keys());
  assert.ok(keys1.includes('precache-v2'), 'версионный precache создан: ' + keys1);

  // манифест и иконка доступны
  const man = await (await fetch(`${base}/manifest.webmanifest`)).json() as any;
  assert.equal(man.display, 'standalone');
  assert.ok(man.icons.length >= 1);

  // сети нет: оболочка смены открывается из кеша, закрытый кабинет диспетчера — offline fallback
  await ctx.setOffline(true);
  const r1 = await page.goto(`${base}/field/tasks`);
  assert.equal(r1!.status(), 200);
  assert.ok((await page.content()).includes('id="app-root"'), 'оболочка смены из кеша');
  await page.goto(`${base}/ops/requests`);
  assert.match(await page.locator('h1').innerText(), /Нет сети/, 'offline fallback');
  // API и закрытые HTML не лежат в Cache Storage
  const cached = await page.evaluate(async () => { const out: string[] = []; for (const k of await caches.keys()) { const c = await caches.open(k); out.push(...(await c.keys()).map((r) => new URL(r.url).pathname)); } return out; });
  assert.ok(!cached.some((p) => p.startsWith('/api/')), 'API не кешируется');
  assert.ok(!cached.includes('/ops/requests') && !cached.includes('/requests'), 'закрытые HTML не кешируются: ' + cached);
  await ctx.setOffline(false);

  // выпуск новой версии: меняем VERSION в sw.js
  writeFileSync(join(pub, 'sw.js'), readFileSync(join(pub, 'sw.js'), 'utf8').replace("const VERSION = 'v2'", "const VERSION = 'v3'"));
  await page.goto(`${base}/field/tasks`);
  await page.evaluate(() => navigator.serviceWorker.getRegistration().then((r) => r!.update()));
  await page.waitForSelector('#update-banner:not([hidden])', { timeout: 8000 });
  const beforeKeys = await page.evaluate(() => caches.keys());
  assert.ok(beforeKeys.includes('precache-v2'), 'старый кеш ещё жив до выбора пользователя');
  assert.ok(await page.evaluate(() => navigator.serviceWorker.getRegistration().then((r) => !!r!.waiting)), 'новая версия ждёт');
  await Promise.all([page.waitForNavigation({ timeout: 8000 }), page.click('#update-apply')]);
  await page.waitForFunction(() => caches.keys().then((k) => k.includes('precache-v3') && !k.includes('precache-v2')), null, { timeout: 8000 });
  console.log('E2E PWA: OK');
} finally {
  await browser.close();
  app.server.closeAllConnections(); app.server.close();
}
