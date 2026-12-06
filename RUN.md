# Как запустить

Все команды выполняются из корня проекта `city-rental/`, если не сказано иное.

## 0. Что нужно установить

| Что | Версия | Зачем |
|---|---|---|
| Node.js | **22.13 или новее** (проверено на 22.23) | сервер использует встроенный `node:sqlite`; предупреждение «SQLite is an experimental feature» — норма |
| npm | 10+ | установка пакетов |
| Chromium для Playwright | ставится командой ниже | браузерные тесты и замеры |
| Docker + Compose | по желанию | запуск контейнером с HTTPS |
| Android Studio | по желанию | только для Android-сборки |

## 1. Самый короткий путь: сервер и кабинет организатора (React)

```bash
npm install
npm run build:react
npm start
```

Откройте <http://localhost:3000>. Вход: `org1@demo.local` / `demo1234`.
База создаётся сама в `data/rental.db` с демонстрационными данными (3 площадки, 15 типов оборудования, 30 заявок).

> В этом режиме работают API, публичные SSR-страницы, кабинет организатора, события и PWA-оболочка.
> Кабинеты диспетчера (`/ops`) и сотрудника (`/field`) откроются как пустая оболочка, пока их не соберёте (п. 2).

## 2. Полный запуск: все три кабинета

```bash
npm install
npm run build:all
npm start
```

`build:all` собирает React (esbuild), Angular (`ng build`) и Vue (Webpack). Перед этим установите зависимости обоих приложений:

```bash
npm --prefix apps/angular install
npm --prefix apps/vue install
```

Адреса и аккаунты (пароль у всех `demo1234`):

| Кабинет | Адрес | Аккаунт |
|---|---|---|
| Организатор (React) | <http://localhost:3000/catalog>, `/requests` | `org1@demo.local`, `org2@demo.local` |
| Диспетчер (Angular) | <http://localhost:3000/ops> | `disp1@demo.local`, `disp2@demo.local` |
| Сотрудник смены (Vue, PWA) | <http://localhost:3000/field> | `staff1@demo.local`, `staff2@demo.local` |

Вход общий: войдя в одном кабинете, вы остаётесь войденным в других (если роль подходит). Кнопка «Выйти (все кабинеты)» в верхней панели.

Публичные страницы (серверный HTML, без входа):

- <http://localhost:3000/catalog/eq-01?location=loc-1>
- <http://localhost:3000/ops/locations/centr>
- <http://localhost:3000/field/guide/centr>

## 3. Проверка

```bash
npm test                       # 48 тестов: домен, API (сценарии 01–08), очередь, SSE, виджет, React-компонент
npx playwright install chromium   # один раз
npm run e2e                    # браузер: React-кабинет и PWA офлайн/обновление
npm run typecheck              # типы (после npm install)
npm run lint                   # ESLint
npm --prefix apps/angular test # Angular: reducer, селекторы, валидаторы, interceptor, guard (Karma + Chrome)
npm --prefix apps/vue test     # Vue: директива, форма, Vuex, очередь, миграция Dexie (Vitest)
```

Дымовая проверка работающего сервера:

```bash
BASE_URL=http://localhost:3000 npm run smoke
```

Замер публичной страницы (размер JS gzip, LCP, CLS; три холодных запуска, медиана):

```bash
npm run measure
```

## 4. Данные и нагрузка

```bash
npm run seed          # пересоздать демо-данные (стирает базу!)
npm run seed:load     # то же + 1000 дополнительных заявок (профиль нагрузки)
RESEED=1 npm start    # пересоздать данные при старте
```

Настройки — переменные окружения, пример в `.env.example` (`PORT`, `DATABASE_PATH`, `EVENT_RETENTION`, `COMMIT_SHA`).

## 5. Docker и HTTPS

```bash
docker compose up --build
```

- <http://localhost:3000> — напрямую в приложение
- <https://localhost:8443> — через Caddy с локальным сертификатом (браузер предупредит о сертификате, это нормально для разработки). HTTPS нужен для камеры (QR) и service worker вне `localhost`.

## 6. Выкладка и откат (локальный «staging»)

```bash
export DEPLOY_ROOT=/tmp/rental-staging PORT=4100
scripts/deploy.sh v1-abc123          # копия релиза → миграции → переключение → запуск → smoke
scripts/deploy.sh v2-def456          # новая версия; данные сохраняются (общая БД)
scripts/deploy.sh --rollback         # вернуться на предыдущую версию
curl localhost:4100/healthz          # покажет commit активной версии
```

Если smoke после выкладки не прошёл, скрипт сам возвращает предыдущую версию.
Порядок и правила совместимости миграций — в `docs/ARCHITECTURE.md`.

## 7. Android (необязательно)

См. `docs/ANDROID.md`. Кратко: поднять сервер по HTTPS (п. 5), затем `npx cap add android && npx cap sync && npx cap open android` в `apps/vue`.

## 8. Если что-то не работает

| Симптом | Причина и решение |
|---|---|
| `ERR_UNKNOWN_BUILTIN_MODULE: node:sqlite` | Node старше 22.5. Обновите до 22.13+ |
| `/ops` или `/field` — пустая страница | не собраны Angular/Vue: `npm run build:all` |
| `Cannot find module 'playwright'` или нет браузера | `npm install`, затем `npx playwright install chromium` |
| Порт 3000 занят | `PORT=3100 npm start` |
| Хочу чистую базу | удалите `data/` или `RESEED=1 npm start` |
| Angular: ошибка про расширение `.ts` в импортах общего пакета | замените `from './x.ts'` на `from './x'` в `packages/shared/src/*.ts` (Angular-сборка строже) |
| Service worker «залип» на старой версии | DevTools → Application → Service Workers → Unregister, либо нажмите «Обновить» в жёлтой полосе |
