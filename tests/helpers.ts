import type { AddressInfo } from 'node:net';
import { openDb } from '../server/src/db.ts';
import { makeCtx } from '../server/src/service.ts';
import { seed, PASSWORD } from '../server/src/seed.ts';
import { createApp } from '../server/src/http.ts';
import { createApiClient, type ApiClient } from '../packages/shared/src/index.ts';

export async function boot(opts: { clean?: boolean; retention?: number; now?: string } = {}) {
  const db = openDb(':memory:');
  seed(db);
  if (opts.clean) {
    db.exec('DELETE FROM request_lines; DELETE FROM requests; DELETE FROM events; DELETE FROM audit;');
  }
  let clock = Date.parse(opts.now ?? '2026-12-01T00:00:00.000Z');
  let n = 0;
  const ctx = makeCtx(db, { now: () => new Date(clock), newId: () => `id-${++n}`, retention: opts.retention ?? 10_000 });
  const app = createApp(ctx, { distDir: '/nonexistent', publicDir: '/nonexistent' });
  await new Promise<void>((r) => app.server.listen(0, r));
  const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;

  async function raw(token: string | null, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
    const h: Record<string, string> = { 'content-type': 'application/json', ...headers };
    if (token) h.authorization = `Bearer ${token}`;
    const res = await fetch(base + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    let json: any = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* html */ }
    return { status: res.status, json, text, headers: res.headers };
  }

  async function as(email: string) {
    const r = await raw(null, 'POST', '/api/v1/auth/login', { email, password: PASSWORD });
    if (r.status !== 200) throw new Error('login failed ' + r.status);
    const token = r.json.token as string;
    const api: ApiClient = createApiClient({ baseUrl: `${base}/api/v1`, getToken: () => token });
    return {
      token, user: r.json.user as { id: string; role: string; locationIds: string[] }, api,
      req: (method: string, path: string, body?: unknown, headers?: Record<string, string>) => raw(token, method, '/api/v1' + path, body, headers),
    };
  }

  return {
    base, ctx, db, raw, as,
    setNow: (iso: string) => { clock = Date.parse(iso); },
    close: () => new Promise<void>((r) => { app.server.closeAllConnections(); app.server.close(() => r()); }),
  };
}

export type Booted = Awaited<ReturnType<typeof boot>>;

export const issueItems = (lines: { equipmentTypeId: string; quantity: number }[]) =>
  lines.map((l) => ({ equipmentTypeId: l.equipmentTypeId, quantity: l.quantity, condition: 'ok' as const }));
