import { HttpClient } from '@angular/common/http';
import { Injectable, inject, InjectionToken } from '@angular/core';
import type { Observable } from 'rxjs';
import type { CommandDto, RequestDto } from '../../../../packages/shared/src/index';

export const API_BASE = new InjectionToken<string>('API_BASE', { providedIn: 'root', factory: () => '/api/v1' });

export type RequestWithWarnings = RequestDto & { warnings?: string[] };
export type AuditRow = { id: number; action: string; actorId: string; at: string; requestId: string | null; version: number };

/** Сервис API: в тестах подменяется через провайдер или HttpTestingController. */
@Injectable({ providedIn: 'root' })
export class RequestsApi {
  private http = inject(HttpClient);
  private base = inject(API_BASE);

  snapshot(): Observable<{ items: RequestDto[]; cursor: number }> { return this.http.get<{ items: RequestDto[]; cursor: number }>(`${this.base}/requests?limit=1000`); }
  get(id: string): Observable<RequestWithWarnings> { return this.http.get<RequestWithWarnings>(`${this.base}/requests/${id}`); }
  audit(id: string): Observable<{ items: AuditRow[] }> { return this.http.get<{ items: AuditRow[] }>(`${this.base}/requests/${id}/audit`); }
  catalog(locationId: string, start: string, end: string) {
    return this.http.get<{ items: { equipmentTypeId: string; name: string; total: number; available: number }[]; next: string | null; cursor: number }>(
      `${this.base}/catalog`, { params: { locationId, start, end } });
  }
  command(id: string, cmd: CommandDto, version: number, key: string): Observable<RequestDto> {
    return this.http.post<RequestDto>(`${this.base}/requests/${id}/commands`, cmd, { headers: { 'If-Match': `"${version}"`, 'Idempotency-Key': key } });
  }
}
