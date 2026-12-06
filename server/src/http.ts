import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { existsSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { baseCss } from '../../packages/shared/src/index.ts';
import * as svc from './service.ts';
import type { Ctx, Principal, Result } from './service.ts';
import { renderKitPage, renderLocationPage, renderGuidePage, shell } from './ssr.tsx';

const MIME: Record<string, string> = {
  '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.html': 'text/html; charset=utf-8', '.map': 'application/json',
};

export type AppOptions = { distDir: string; publicDir: string };

const LANDING = `<main><div class="hero"><h1>Оборудование для городских мероприятий — в один клик</h1><p>Сцены, звук, свет и шатры: заявка, подтверждение, выдача и возврат в одном месте. Выберите свой кабинет.</p></div>
<div class="cabinets">
<a class="cabinet" href="/catalog" style="--tint:#fbe9df"><em>Организатор</em><b>Каталог и заявки</b><span>Подберите комплект на нужное время и отслеживайте статус заявки.</span></a>
<a class="cabinet" href="/ops" style="--tint:#e3ecfb"><em>Диспетчер</em><b>Очередь и согласование</b><span>Подтверждайте и отклоняйте заявки, следите за остатками и журналом.</span></a>
<a class="cabinet" href="/field" style="--tint:#e2f5ea"><em>Сотрудник смены</em><b>Выдача и возврат</b><span>Работает офлайн: команды сохраняются на устройстве и уходят при появлении сети.</span></a>
</div></main>`;

const gzipCache = new Map<string, Buffer>();
/** Сжимаем текст (HTML/JS/CSS/JSON/SVG), если клиент принимает gzip; остальное отдаём как есть. */
function packBody(res: ServerResponse, headers: Record<string, string>, body: Buffer | string, cacheKey?: string): Buffer | string {
  const type = headers['content-type'] ?? '';
  const wants = (res as unknown as { acceptsGzip?: boolean }).acceptsGzip === true;
  const buf = typeof body === 'string' ? Buffer.from(body) : body;
  if (!wants || buf.length < 1024 || !/text\/|javascript|json|svg|xml/.test(type)) return body;
  headers['content-encoding'] = 'gzip';
  headers['vary'] = 'Accept-Encoding';
  if (cacheKey && gzipCache.has(cacheKey)) return gzipCache.get(cacheKey)!;
  const z = gzipSync(buf, { level: 6 });
  if (cacheKey) gzipCache.set(cacheKey, z);
  return z;
}

export function createApp(ctx: Ctx, opts: AppOptions = { distDir: 'dist', publicDir: 'public' }) {
  const clients = new Set<{ res: ServerResponse; p: Principal; cursor: number }>();

  function send(res: ServerResponse, r: Result, extra: Record<string, string> = {}) {
    const headers: Record<string, string> = { 'cache-control': 'private, no-store', ...r.headers, ...extra };
    if (r.body === null) { res.writeHead(r.status, headers); res.end(); return; }
    headers['content-type'] = 'application/json; charset=utf-8';
    const out = packBody(res, headers, JSON.stringify(r.body));
    res.writeHead(r.status, headers);
    res.end(out);
  }

  function html(res: ServerResponse, status: number, body: string, cache: string) {
    const headers: Record<string, string> = { 'content-type': 'text/html; charset=utf-8', 'cache-control': cache };
    const out = packBody(res, headers, body);
    res.writeHead(status, headers);
    res.end(out);
  }

  async function readJson(req: IncomingMessage): Promise<unknown> {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const c of req) {
      size += (c as Buffer).length;
      if (size > 1_000_000) throw Object.assign(new Error('too large'), { status: 413 });
      chunks.push(c as Buffer);
    }
    if (!chunks.length) return {};
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  }

  function token(req: IncomingMessage): string | null {
    const h = req.headers.authorization;
    return h?.startsWith('Bearer ') ? h.slice(7) : null;
  }
  const hdr = (req: IncomingMessage, n: string) => (typeof req.headers[n] === 'string' ? (req.headers[n] as string) : null);

  function broadcast() {
    for (const c of clients) pushEvents(c);
  }
  function pushEvents(c: { res: ServerResponse; p: Principal; cursor: number }) {
    const r = svc.eventsSince(ctx, c.p, c.cursor);
    if (r.reset) {
      c.res.write(`event: reset\ndata: ${JSON.stringify({ cursor: r.cursor })}\n\n`);
      c.cursor = r.cursor;
      return;
    }
    for (const e of r.events) c.res.write(`id: ${e.eventId}\nevent: change\ndata: ${JSON.stringify(e)}\n\n`);
    c.cursor = r.cursor;
  }

  async function serveFile(res: ServerResponse, root: string, rel: string): Promise<boolean> {
    const safe = normalize(rel).replace(/^(\.\.[/\\])+/, '');
    const file = join(root, safe);
    if (!file.startsWith(join(root)) || !existsSync(file)) return false;
    const body = await readFile(file);
    const hashed = /\.[0-9a-f]{8,}\./i.test(file);
    const headers: Record<string, string> = {
      'content-type': MIME[extname(file)] ?? 'application/octet-stream',
      'cache-control': hashed ? 'public, max-age=31536000, immutable' : 'no-cache',
      ...(file.endsWith('sw.js') ? { 'service-worker-allowed': '/' } : {}),
    };
    const out = packBody(res, headers, body, `${file}:${body.length}`);
    res.writeHead(200, headers);
    res.end(out);
    return true;
  }

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? '/', 'http://x');
    const path = url.pathname.replace(/\/+$/, '') || '/';
    const method = req.method ?? 'GET';
    const reqUid = hdr(req, 'x-request-id');

    if (path === '/healthz') return send(res, { status: 200, body: { ok: true, commit: process.env.COMMIT_SHA ?? 'dev' } });

    // ---------- API ----------
    if (path.startsWith('/api/v1')) {
      const route = path.slice('/api/v1'.length) || '/';
      try {
        if (route === '/auth/login' && method === 'POST') {
          const b = (await readJson(req)) as { email?: string; password?: string };
          return send(res, svc.login(ctx, String(b.email ?? ''), String(b.password ?? '')));
        }
        if (route === '/locations' && method === 'GET') return send(res, svc.listLocations(ctx));
        if (route === '/catalog' && method === 'GET')
          return send(res, svc.getCatalog(ctx, { locationId: url.searchParams.get('locationId'), start: url.searchParams.get('start'), end: url.searchParams.get('end'), limit: url.searchParams.has('limit') ? Number(url.searchParams.get('limit')) : undefined, after: url.searchParams.get('after') }));

        const tk = token(req);
        const p = svc.authenticate(ctx, tk);
        if (!p) return send(res, { status: 401, body: { error: { code: 'unauthorized', message: 'Требуется вход' } } });

        if (route === '/auth/logout' && method === 'POST') return send(res, svc.logout(ctx, tk!));
        if (route === '/requests' && method === 'GET')
          return send(res, svc.listRequests(ctx, p, { status: url.searchParams.get('status'), limit: url.searchParams.has('limit') ? Number(url.searchParams.get('limit')) : undefined, after: url.searchParams.get('after') }));
        if (route === '/requests' && method === 'POST') {
          const r = svc.createRequest(ctx, p, await readJson(req), hdr(req, 'idempotency-key'), reqUid);
          if (r.status < 300 && !r.headers?.['idempotent-replay']) broadcast();
          return send(res, r);
        }
        const m = /^\/requests\/([^/]+)(\/commands|\/audit)?$/.exec(route);
        if (m) {
          const id = decodeURIComponent(m[1]!);
          if (!m[2] && method === 'GET') return send(res, svc.getRequest(ctx, p, id));
          if (m[2] === '/audit' && method === 'GET') return send(res, svc.getAudit(ctx, p, id));
          if (m[2] === '/commands' && method === 'POST') {
            const r = svc.runCommand(ctx, p, id, await readJson(req), hdr(req, 'if-match'), hdr(req, 'idempotency-key'), reqUid);
            if (r.status < 300 && !r.headers?.['idempotent-replay']) broadcast();
            return send(res, r);
          }
        }
        if (route === '/field/tasks' && method === 'GET') return send(res, svc.fieldTasks(ctx, p));
        if (route === '/events/poll' && method === 'GET') {
          const r = svc.eventsSince(ctx, p, Number(url.searchParams.get('cursor') ?? 0));
          return send(res, r.reset ? { status: 410, body: { reset: true, cursor: r.cursor } } : { status: 200, body: r });
        }
        if (route === '/events' && method === 'GET') {
          const cursor = Number(hdr(req, 'last-event-id') ?? url.searchParams.get('cursor') ?? 0);
          res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive', 'x-accel-buffering': 'no' });
          res.write(': open\n\n');
          const c = { res, p, cursor };
          clients.add(c);
          pushEvents(c);
          const ka = setInterval(() => res.write(': ping\n\n'), 15_000);
          req.on('close', () => { clearInterval(ka); clients.delete(c); });
          return;
        }
        return send(res, { status: 404, body: { error: { code: 'not_found', message: 'Маршрут не найден' } } });
      } catch (e) {
        const status = (e as { status?: number }).status;
        if (e instanceof SyntaxError) return send(res, { status: 422, body: { error: { code: 'validation', message: 'Некорректный JSON' } } });
        if (status === 413) return send(res, { status: 413, body: { error: { code: 'validation', message: 'Тело слишком большое' } } });
        console.error(e);
        return send(res, { status: 500, body: { error: { code: 'validation', message: 'Внутренняя ошибка' } } });
      }
    }

    if (method !== 'GET' && method !== 'HEAD') return html(res, 405, '<h1>405</h1>', 'no-store');

    // ---------- статика ----------
    if (path.startsWith('/assets/')) {
      if (await serveFile(res, opts.distDir, path.slice(1))) return;
      return html(res, 404, '<h1>404</h1>', 'no-store');
    }
    if (['/manifest.webmanifest', '/sw.js', '/offline.html', '/icon.svg'].includes(path)) {
      if (await serveFile(res, opts.publicDir, path.slice(1))) return;
      if (await serveFile(res, opts.distDir, path.slice(1))) return;
      return html(res, 404, '<h1>404</h1>', 'no-store');
    }

    // ---------- публичные SSR-страницы ----------
    const PUB = 'public, max-age=30, stale-while-revalidate=60';
    let m = /^\/catalog\/([^/]+)$/.exec(path);
    if (m) {
      const r = renderKitPage(ctx, decodeURIComponent(m[1]!), url.searchParams);
      return html(res, r.status, r.html, r.status === 200 ? PUB : 'no-store');
    }
    m = /^\/ops\/locations\/([^/]+)$/.exec(path);
    if (m) {
      const r = renderLocationPage(ctx, decodeURIComponent(m[1]!));
      return html(res, r.status, r.html, r.status === 200 ? PUB : 'no-store');
    }
    m = /^\/field\/guide\/([^/]+)$/.exec(path);
    if (m) {
      const r = renderGuidePage(ctx, decodeURIComponent(m[1]!));
      return html(res, r.status, r.html, r.status === 200 ? PUB : 'no-store');
    }

    // ---------- оболочки приложений (deep links сохраняются при прямом открытии) ----------
    const apps: [RegExp, 'react' | 'angular' | 'vue'][] = [
      [/^\/(catalog|requests)(\/.*)?$/, 'react'],
      [/^\/ops(\/.*)?$/, 'angular'],
      [/^\/field(\/.*)?$/, 'vue'],
    ];
    for (const [re, app] of apps) {
      if (!re.test(path)) continue;
      // известные маршруты каждого приложения; остальное — настоящий 404
      const known: Record<string, RegExp> = {
        react: /^\/(catalog|requests(\/new|\/[^/]+)?)$/,
        angular: /^\/ops(\/(requests(\/[^/]+)?|journal|locations))?$/,
        vue: /^\/field(\/(tasks(\/[^/]+)?|outbox|guide))?$/,
      };
      if (!known[app]!.test(path)) return html(res, 404, shell({ title: 'Не найдено', app: 'none', body: '<h1>404</h1><p>Страница не найдена.</p>' }), 'no-store');
      return html(res, 200, shell({ title: 'Городской прокат', app, body: '<div id="root"></div>' }), 'private, no-store');
    }
    if (path === '/') return html(res, 200, shell({ title: 'Городской прокат', app: 'none', body: LANDING }), 'public, max-age=60');
    return html(res, 404, shell({ title: 'Не найдено', app: 'none', body: '<h1>404</h1><p>Страница не найдена.</p>' }), 'no-store');
  }

  const server: Server = createServer((req, res) => {
    (res as unknown as { acceptsGzip: boolean }).acceptsGzip = /\bgzip\b/.test(String(req.headers['accept-encoding'] ?? ''));
    handle(req, res).catch((e) => {
      console.error(e);
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
  });
  return { server, broadcast, ctx, css: baseCss, clientCount: () => clients.size };
}
