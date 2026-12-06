// API-клиент без привязки к фреймворку: fetch + отмена + ключи идемпотентности + ограниченный повтор.
import type { ApiError, CommandDto, CreateRequestDto, RequestDto } from './dto';

export class ApiFailure extends Error {
  constructor(
    public status: number,
    public body: ApiError | null,
  ) {
    super(body?.error.message ?? `HTTP ${status}`);
  }
  get retryable(): boolean {
    return this.status === 0 || this.status === 408 || this.status === 429 || this.status >= 500;
  }
}

export type ClientOptions = {
  baseUrl?: string;
  getToken: () => string | null;
  fetchImpl?: typeof fetch;
  newId?: () => string;
};

export function createApiClient(opts: ClientOptions) {
  const f = opts.fetchImpl ?? fetch;
  const base = opts.baseUrl ?? '/api/v1';
  const newId = opts.newId ?? (() => crypto.randomUUID());

  async function call<T>(path: string, init: RequestInit & { signal?: AbortSignal } = {}, extra: Record<string, string> = {}): Promise<{ data: T; etag: string | null }> {
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      'x-request-id': newId(),
      ...extra,
    };
    const token = opts.getToken();
    if (token) headers['authorization'] = `Bearer ${token}`;
    let res: Response;
    try {
      res = await f(base + path, { ...init, headers });
    } catch (e) {
      if ((e as Error).name === 'AbortError') throw e;
      throw new ApiFailure(0, null);
    }
    const text = await res.text();
    const json = text ? JSON.parse(text) : null;
    if (!res.ok) throw new ApiFailure(res.status, json as ApiError);
    return { data: json as T, etag: res.headers.get('etag') };
  }

  return {
    login: (email: string, password: string) =>
      call<{ token: string; user: { id: string; role: string; name: string; locationIds: string[] } }>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      }).then((r) => r.data),
    catalog: (q: { locationId: string; start: string; end: string; limit?: number; after?: string; signal?: AbortSignal }) =>
      call<{ items: { equipmentTypeId: string; name: string; total: number; available: number }[]; next: string | null; cursor: number }>(
        `/catalog?locationId=${encodeURIComponent(q.locationId)}&start=${encodeURIComponent(q.start)}&end=${encodeURIComponent(q.end)}${q.limit ? `&limit=${q.limit}` : ''}${q.after ? `&after=${encodeURIComponent(q.after)}` : ''}`,
        { signal: q.signal },
      ).then((r) => r.data),
    locations: () => call<{ items: { id: string; name: string; timeZone: string }[] }>('/locations').then((r) => r.data),
    listRequests: (q: { status?: string; limit?: number; after?: string } = {}) => {
      const p = new URLSearchParams();
      if (q.status) p.set('status', q.status);
      if (q.limit) p.set('limit', String(q.limit));
      if (q.after) p.set('after', q.after);
      return call<{ items: RequestDto[]; next: string | null; cursor: number }>(`/requests?${p}`).then((r) => r.data);
    },
    getRequest: (id: string, signal?: AbortSignal) =>
      call<RequestDto>(`/requests/${id}`, { signal }).then((r) => r.data),
    createRequest: (dto: CreateRequestDto, idempotencyKey: string) =>
      call<RequestDto>('/requests', { method: 'POST', body: JSON.stringify(dto) }, { 'idempotency-key': idempotencyKey }).then((r) => r.data),
    command: (id: string, cmd: CommandDto, version: number, idempotencyKey: string) =>
      call<RequestDto>(`/requests/${id}/commands`, { method: 'POST', body: JSON.stringify(cmd) }, {
        'if-match': `"${version}"`,
        'idempotency-key': idempotencyKey,
      }).then((r) => r.data),
    fieldTasks: () => call<{ items: RequestDto[]; cursor: number }>('/field/tasks').then((r) => r.data),
    snapshot: () => call<{ items: RequestDto[]; cursor: number }>('/requests?limit=1000').then((r) => r.data),
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;

/** Ограниченный повтор с экспоненциальной задержкой; sleep подменяем в тестах. */
export async function withRetry<T>(
  fn: () => Promise<T>,
  { attempts = 4, baseMs = 200, sleep = (ms: number) => new Promise((r) => setTimeout(r, ms)) } = {},
): Promise<T> {
  let last: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (e) {
      last = e;
      if (!(e instanceof ApiFailure) || !e.retryable) throw e;
      await sleep(baseMs * 2 ** i);
    }
  }
  throw last;
}
