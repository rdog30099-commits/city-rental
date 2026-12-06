// Дымовая проверка развёрнутого экземпляра. Запуск: BASE_URL=http://localhost:3000 npm run smoke
// Проверяет три публичные SSR-страницы, вход, API каталога, реальный 404 и версию сборки.
const base = (process.env.BASE_URL ?? 'http://localhost:3000').replace(/\/$/, '');
const expectCommit = process.env.EXPECT_COMMIT;
const fails: string[] = [];
const check = (name: string, ok: boolean, extra = '') => { console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`); if (!ok) fails.push(name); };

async function get(path: string, init?: RequestInit) {
  try { const r = await fetch(base + path, init); return { status: r.status, text: await r.text(), headers: r.headers }; }
  catch (e) { return { status: 0, text: String(e), headers: new Headers() }; }
}

const h = await get('/healthz');
let commit = '';
try { commit = JSON.parse(h.text).commit; } catch { /* не JSON */ }
check('healthz', h.status === 200, `commit=${commit}`);
if (expectCommit) check('версия сборки совпадает', commit === expectCommit, `ожидалась ${expectCommit}`);

const a = await get('/catalog/eq-01?location=loc-1');
check('SSR /catalog/:id', a.status === 200 && /Доступно:/.test(a.text) && /<title>[^<]+<\/title>/.test(a.text));
const b = await get('/ops/locations/centr');
check('SSR /ops/locations/:slug', b.status === 200 && /Часы работы/.test(b.text));
const c = await get('/field/guide/centr');
check('SSR /field/guide/:slug', c.status === 200 && /Правила возврата/.test(c.text));
check('реальный 404 для неизвестного ID', (await get('/catalog/no-such')).status === 404);

const login = await get('/api/v1/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'org1@demo.local', password: 'demo1234' }) });
let token = ''; try { token = JSON.parse(login.text).token; } catch { /* нет */ }
check('вход организатора', login.status === 200 && !!token);
const list = await get('/api/v1/requests?limit=5', { headers: { authorization: `Bearer ${token}` } });
check('список заявок', list.status === 200 && Array.isArray(JSON.parse(list.text || '{}').items));
check('API без токена даёт 401', (await get('/api/v1/requests')).status === 401);
check('закрытые страницы не кешируются', /no-store/.test((await get('/ops/requests')).headers.get('cache-control') ?? ''));

if (fails.length) { console.error(`\nСмоук-проверка НЕ пройдена: ${fails.join('; ')}`); process.exit(1); }
console.log('\nСмоук-проверка пройдена');
