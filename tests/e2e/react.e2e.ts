// E2E в Chromium (Playwright): React-кабинет организатора + SSR-страница. Запуск: npm run e2e
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { openDb } from '../../server/src/db.ts';
import { makeCtx } from '../../server/src/service.ts';
import { seed } from '../../server/src/seed.ts';
import { createApp } from '../../server/src/http.ts';

const db = openDb(':memory:');
seed(db);
const app = createApp(makeCtx(db), { distDir: 'dist', publicDir: 'public' });
await new Promise<void>((r) => app.server.listen(0, r));
const base = `http://127.0.0.1:${(app.server.address() as any).port}`;

const browser = await chromium.launch();
const page = await browser.newPage();
const problems: string[] = [];
const requested: string[] = [];
page.on('request', (r) => requested.push(new URL(r.url()).pathname));
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(`${m.type()}: ${m.text()}`); });
page.on('pageerror', (e) => problems.push('pageerror: ' + e.message));

try {
  // ---- SSR: разметка есть до выполнения JS ----
  const raw = await (await fetch(`${base}/catalog/eq-15?location=loc-1&start=2027-03-10T05:00:00.000Z&end=2027-03-10T13:00:00.000Z`)).text();
  assert.match(raw, /Доступно:/);

  // ---- SSR + гидратация: интерактив работает, предупреждений гидратации нет ----
  await page.goto(`${base}/catalog/eq-15?location=loc-1&start=2027-03-10T05:00:00.000Z&end=2027-03-10T13:00:00.000Z`);
  await page.waitForSelector('[data-testid="availability"]');
  const input = page.locator('input[type=number]');
  await input.fill('2');
  assert.match(await page.locator('button:has-text("Забронировать")').innerText(), /2 шт/);
  assert.deepEqual(problems.filter((p) => /hydrat/i.test(p)), [], 'гидратация без ошибок');

  // ---- вход и каталог ----
  await page.goto(`${base}/catalog`);
  await page.fill('input[type=email]', 'org1@demo.local');
  await page.fill('input[type=password]', 'demo1234');
  await page.click('button:has-text("Войти")');
  await page.waitForSelector('h1:has-text("Каталог оборудования")');
  await page.fill('input[type=datetime-local] >> nth=0', '2029-05-01T10:00');
  await page.fill('input[type=datetime-local] >> nth=1', '2029-05-01T14:00');
  await page.waitForSelector('li.card');
  assert.ok(page.url().includes('start=2029-05-01T10%3A00'), 'фильтр в адресе');
  await page.reload();
  await page.waitForSelector('li.card');
  assert.equal(await page.locator('input[type=datetime-local] >> nth=0').inputValue(), '2029-05-01T10:00', 'фильтр пережил обновление');

  // ---- R2: медленный ответ на предыдущий фильтр отбрасывается ----
  let n = 0;
  await page.route('**/api/v1/catalog?*', async (route) => {
    n++;
    if (n === 1) {
      await new Promise((r) => setTimeout(r, 1500));
      await route.fulfill({ json: { items: [{ equipmentTypeId: 'eq-x', name: 'УСТАРЕВШИЙ-ОТВЕТ', total: 1, available: 1 }], next: null, cursor: 0 } });
    } else await route.continue();
  });
  await page.fill('input[type=datetime-local] >> nth=1', '2029-05-01T15:00'); // запрос №1: ответ придёт через 1,5 с
  await page.waitForTimeout(150);
  await page.fill('input[type=datetime-local] >> nth=1', '2029-05-01T16:00'); // запрос №2: быстрый, он актуальный
  await page.waitForSelector('li.card');
  await page.waitForTimeout(2000);
  assert.ok(!(await page.locator('body').innerText()).includes('УСТАРЕВШИЙ-ОТВЕТ'), 'устаревший ответ не перезаписал новый');
  assert.ok(n >= 2, 'было два запроса');
  await page.unroute('**/api/v1/catalog?*');

  // ---- R2: подписка на события одна, снимается при выходе и не дублируется при повторном входе ----
  assert.equal(app.clientCount(), 1, 'ровно одна подписка после входа');
  await page.click('a:has-text("Мои заявки") >> nth=0');
  await page.waitForSelector('h1:has-text("Мои заявки")');
  for (let i = 0; i < 20 && app.clientCount() !== 1; i++) await page.waitForTimeout(100); // закрытие старого соединения асинхронно
  await page.waitForTimeout(500);
  assert.equal(app.clientCount(), 1, 'переходы между экранами не плодят подписки');
  assert.match(await page.locator('#nav-user').innerText(), /Организатор Айдос/, 'общая навигация показывает пользователя');
  await page.click('#root button:has-text("Выйти")');
  await page.waitForSelector('h1:has-text("Вход")');
  await page.waitForFunction(() => true);
  for (let i = 0; i < 20 && app.clientCount() !== 0; i++) await page.waitForTimeout(100);
  assert.equal(app.clientCount(), 0, 'подписка закрыта после выхода');
  assert.equal(await page.evaluate(() => localStorage.getItem('rental.session.v1')), null, 'сессия очищена');
  await page.fill('input[type=email]', 'org1@demo.local');
  await page.fill('input[type=password]', 'demo1234');
  await page.click('button:has-text("Войти")');
  await page.waitForSelector('h1:has-text("Мои заявки")');
  for (let i = 0; i < 20 && app.clientCount() !== 1; i++) await page.waitForTimeout(100);
  assert.equal(app.clientCount(), 1, 'после повторного входа снова одна подписка');
  await page.goto(`${base}/catalog`);
  await page.waitForSelector('h1:has-text("Каталог оборудования")');
  await page.fill('input[type=datetime-local] >> nth=0', '2029-05-01T10:00');
  await page.fill('input[type=datetime-local] >> nth=1', '2029-05-01T14:00');
  await page.waitForSelector('li.card');

  // ---- мастер заявки ----
  await page.fill('input[aria-label^="Количество: Сцена-мини"]', '1');
  await page.click('button:has-text("Оформить заявку")');
  await page.waitForSelector('h1:has-text("Новая заявка")');
  await page.click('button:has-text("Далее")'); // шаг 2 → 3
  await page.waitForSelector('button:has-text("Создать заявку")');
  await page.reload(); // черновик переживает обновление
  await page.waitForSelector('h1:has-text("Новая заявка")');
  assert.match(await page.locator('body').innerText(), /eq-01 × 1|Выбрано позиций: 1/);
  // шаг после перезагрузки сохранён в черновике (step 3)
  await page.click('button:has-text("Создать заявку")');
  await page.waitForSelector('[data-testid="status"]');
  assert.match(await page.locator('[data-testid="status"]').innerText(), /Ожидает \(версия 1\)/);
  const before = (db.prepare('SELECT COUNT(*) n FROM requests').get() as any).n;
  assert.equal(before, 31);

  // ---- изменение из другого кабинета приходит в открытую страницу по потоку событий ----
  const id = page.url().split('/').pop()!;
  const dl = await (await fetch(`${base}/api/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'disp1@demo.local', password: 'demo1234' }) })).json() as any;
  await fetch(`${base}/api/v1/requests/${id}/commands`, { method: 'POST', headers: { authorization: `Bearer ${dl.token}`, 'content-type': 'application/json', 'if-match': '"1"' }, body: JSON.stringify({ type: 'confirm' }) });
  await page.waitForFunction(() => /Подтверждена \(версия 2\)/.test(document.querySelector('[data-testid="status"]')?.textContent ?? ''), null, { timeout: 5000 });

  // ---- прямые ссылки и 404 ----
  const r404 = await page.goto(`${base}/requests/unknown-id`);
  assert.equal(r404!.status(), 200); // оболочка приложения; экран покажет «не найдена»
  await page.waitForSelector('h1:has-text("Заявка не найдена")');

  // стартовые экраны React не загружают пакеты Angular и Vue
  assert.ok(requested.some((u) => u.startsWith('/assets/react/')), 'бандл React загружался');
  assert.deepEqual(requested.filter((u) => u.startsWith('/assets/angular/') || u.startsWith('/assets/vue/')), [], 'чужие бандлы не загружались');
  console.log('E2E React: OK');
} finally {
  await browser.close();
  app.server.closeAllConnections();
  app.server.close();
  if (problems.length) console.log('Сообщения консоли:\n' + problems.join('\n'));
}
