// Замеры публичной SSR-страницы /catalog/:id в Chromium: размер JS (gzip), LCP, CLS — три холодных запуска, медиана.
// Это не Lighthouse: метрики снимаются PerformanceObserver при эмуляции сети (1,6 Мбит/с, RTT 150 мс) и CPU ×4.
// Запуск: DIST_DIR=dist npm run measure
import { chromium } from 'playwright';
import { gzipSync } from 'node:zlib';
import { openDb } from '../server/src/db.ts';
import { makeCtx } from '../server/src/service.ts';
import { seed } from '../server/src/seed.ts';
import { createApp } from '../server/src/http.ts';

const dist = process.env.DIST_DIR ?? 'dist';
const RUNS = Number(process.env.RUNS ?? 3);
const BUDGET_KIB = 450;
const db = openDb(':memory:'); seed(db);
const app = createApp(makeCtx(db), { distDir: dist, publicDir: 'public' });
await new Promise<void>((r) => app.server.listen(0, r));
const base = `http://127.0.0.1:${(app.server.address() as any).port}`;
const ROUTES = [
  { name: 'React  /catalog/:id', path: '/catalog/eq-01?location=loc-1&start=2028-01-01T08:00:00.000Z&end=2028-01-01T10:00:00.000Z', interact: 'input[type=number]' },
  { name: 'Angular /ops/locations/:slug', path: '/ops/locations/centr', interact: '#toggle-rules' },
  { name: 'Vue    /field/guide/:slug', path: '/field/guide/centr', interact: '#mark-read' },
];
const TRACE = process.env.TRACE_FILE; // путь для сохранения трассировки Chromium (первый маршрут, первый запуск)

const median = (a: number[]) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)]!;
const browser = await chromium.launch();
type Run = { lcp: number; cls: number; jsGzip: number; jsRaw: number; requests: number; scriptMs: number; taskMs: number };
const results: Record<string, Run[]> = {};
for (const route of ROUTES) {
  results[route.name] = [];
  for (let i = 0; i < RUNS; i++) {
    const ctx = await browser.newContext({ serviceWorkers: 'block' }); // холодный запуск: новый контекст, без кеша и worker
    const page = await ctx.newPage();
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('Network.enable');
    await cdp.send('Performance.enable');
    await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: (1.6 * 1024 * 1024) / 8, uploadThroughput: (750 * 1024) / 8 });
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    let jsGzip = 0, jsRaw = 0, requests = 0;
    const pending: Promise<void>[] = [];
    page.on('response', (r) => {
      requests++;
      if (/\.js(\?|$)/.test(r.url()) || /javascript/.test(r.headers()['content-type'] ?? '')) pending.push(r.body().then((b) => { jsRaw += b.length; jsGzip += gzipSync(b).length; }).catch(() => {}));
    });
    await page.addInitScript(() => {
      (window as any).__m = { lcp: 0, cls: 0 };
      new PerformanceObserver((l) => { for (const e of l.getEntries()) (window as any).__m.lcp = e.startTime; }).observe({ type: 'largest-contentful-paint', buffered: true });
      new PerformanceObserver((l) => { for (const e of l.getEntries() as any[]) if (!e.hadRecentInput) (window as any).__m.cls += e.value; }).observe({ type: 'layout-shift', buffered: true });
    });
    const tracing = TRACE && route === ROUTES[0] && i === 0;
    if (tracing) await browser.startTracing(page, { path: TRACE!, categories: ['devtools.timeline', 'v8.execute', 'loading'] });
    await page.goto(base + route.path, { waitUntil: 'networkidle' });
    await page.locator(route.interact).first().click(); // интерактивность после загрузки
    await page.waitForTimeout(500);
    if (tracing) await browser.stopTracing();
    await Promise.all(pending);
    const m = await page.evaluate(() => (window as any).__m);
    const pm = Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((x: any) => [x.name, x.value]));
    results[route.name]!.push({ lcp: m.lcp, cls: m.cls, jsGzip, jsRaw, requests, scriptMs: (pm.ScriptDuration ?? 0) * 1000, taskMs: (pm.TaskDuration ?? 0) * 1000 });
    await ctx.close();
  }
}
const versions = { node: process.version, chromium: browser.version(), playwright: (await import('playwright/package.json', { with: { type: 'json' } })).default.version };
await browser.close(); app.server.closeAllConnections(); app.server.close();

const out = {
  dist, runs: RUNS, versions,
  conditions: 'Chromium headless, новый контекст на каждый запуск (холодный кеш), сеть 1,6 Мбит/с RTT 150 мс, CPU ×4; метрики через PerformanceObserver (не Lighthouse)',
  routes: Object.fromEntries(Object.entries(results).map(([name, rs]) => [name, {
    lcpMs: Math.round(median(rs.map((r) => r.lcp))),
    cls: Number(median(rs.map((r) => r.cls)).toFixed(4)),
    jsGzipKiB: Number((median(rs.map((r) => r.jsGzip)) / 1024).toFixed(1)),
    jsRawKiB: Number((median(rs.map((r) => r.jsRaw)) / 1024).toFixed(1)),
    scriptMs: Math.round(median(rs.map((r) => r.scriptMs))),
    requests: median(rs.map((r) => r.requests)),
  }])),
  budgets: { jsGzipKiB: BUDGET_KIB, lcpMs: 3500, cls: 0.1 },
};
console.log(JSON.stringify(out, null, 2));
const bad = Object.entries(out.routes).filter(([, r]) => r.jsGzipKiB > BUDGET_KIB || r.lcpMs > 3500 || r.cls > 0.1);
if (bad.length) { console.error('Бюджеты нарушены: ' + bad.map(([n]) => n).join('; ')); process.exit(1); }
