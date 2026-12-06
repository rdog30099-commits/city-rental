import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { ApiFailure, writeSession } from '../../../../packages/shared/src/index';
import { RequestsApi } from './api.service';
import { AuthService } from './auth.service';
import { dispatcherGuard } from './guards';
import { errorInterceptor, requestIdInterceptor } from './interceptors';

const sess = (role: string) => writeSession({ token: 'tok', user: { id: 'u', name: 'N', role, locationIds: [] } });

describe('HTTP: interceptors и сервис API', () => {
  beforeEach(() => {
    localStorage.clear(); sess('dispatcher');
    TestBed.configureTestingModule({ providers: [provideHttpClient(withInterceptors([requestIdInterceptor, errorInterceptor])), provideHttpClientTesting()] });
  });

  it('добавляет X-Request-Id и токен; команда несёт If-Match и Idempotency-Key', () => {
    const api = TestBed.inject(RequestsApi), http = TestBed.inject(HttpTestingController);
    api.command('r1', { type: 'confirm' }, 3, 'key-1').subscribe();
    const req = http.expectOne('/api/v1/requests/r1/commands');
    expect(req.request.headers.get('If-Match')).toBe('"3"');
    expect(req.request.headers.get('Idempotency-Key')).toBe('key-1');
    expect(req.request.headers.get('X-Request-Id')).toBeTruthy();
    expect(req.request.headers.get('Authorization')).toBe('Bearer tok');
    req.flush({});
    http.verify();
  });

  it('ошибка 412 превращается в ApiFailure с текущим состоянием заявки', (done) => {
    const api = TestBed.inject(RequestsApi), http = TestBed.inject(HttpTestingController);
    api.command('r1', { type: 'confirm' }, 1, 'k').subscribe({ error: (e) => {
      expect(e instanceof ApiFailure).toBeTrue();
      expect(e.status).toBe(412);
      expect(e.body.error.current.version).toBe(3);
      done();
    } });
    http.expectOne('/api/v1/requests/r1/commands').flush({ error: { code: 'precondition_failed', message: 'x', current: { version: 3 } } }, { status: 412, statusText: 'Precondition Failed' });
  });

  it('сетевая ошибка даёт статус 0', (done) => {
    TestBed.inject(HttpClient).get('/api/v1/x').subscribe({ error: (e) => { expect(e.status).toBe(0); done(); } });
    TestBed.inject(HttpTestingController).expectOne('/api/v1/x').error(new ProgressEvent('error'));
  });
});

describe('guard диспетчера', () => {
  beforeEach(() => { localStorage.clear(); TestBed.configureTestingModule({ providers: [provideRouter([])] }); });
  const run = () => TestBed.runInInjectionContext(() => dispatcherGuard({} as never, { url: '/ops/requests' } as never));

  it('без сессии — на вход', () => { expect(String(run())).toContain('/ops/login'); });
  it('чужая роль — на вход с причиной', () => { sess('staff'); TestBed.inject(AuthService); expect(String(run())).toContain('reason=role'); });
  it('диспетчер проходит', () => { sess('dispatcher'); expect(TestBed.runInInjectionContext(() => dispatcherGuard({} as never, { url: '/x' } as never))).toBeTrue(); void TestBed.inject(Router); });
});
