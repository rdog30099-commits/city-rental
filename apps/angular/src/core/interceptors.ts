import { HttpErrorResponse, type HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { catchError, throwError } from 'rxjs';
import { ApiFailure, type ApiError } from '../../../../packages/shared/src/index';
import { AuthService } from './auth.service';

/** Добавляет идентификатор запроса (попадает в журнал аудита) и токен сессии. */
export const requestIdInterceptor: HttpInterceptorFn = (req, next) => {
  const token = inject(AuthService).token();
  const headers: Record<string, string> = { 'X-Request-Id': req.headers.get('X-Request-Id') ?? crypto.randomUUID() };
  if (token) headers['Authorization'] = `Bearer ${token}`;
  return next(req.clone({ setHeaders: headers }));
};

/** Единообразно превращает ошибки HTTP в ApiFailure, понятный интерфейсу. */
export const errorInterceptor: HttpInterceptorFn = (req, next) =>
  next(req).pipe(catchError((e: unknown) => {
    if (e instanceof HttpErrorResponse) {
      // тело ошибки бывает чужим (ProgressEvent при обрыве сети, HTML от прокси): берём только настоящий ApiError
      const b = e.error as { error?: { message?: string } } | null;
      const body = b && typeof b === 'object' && b.error && typeof b.error === 'object' ? (e.error as ApiError) : null;
      return throwError(() => new ApiFailure(e.status, body));
    }
    return throwError(() => e);
  }));

/** Текст ошибки для пользователя. */
export function uiMessage(e: unknown): string {
  if (e instanceof ApiFailure) {
    if (e.status === 0) return 'Нет связи с сервером';
    if (e.status === 401) return 'Сессия истекла — войдите снова';
    if (e.status === 403) return 'Недостаточно прав';
    return e.message;
  }
  return 'Неизвестная ошибка';
}
