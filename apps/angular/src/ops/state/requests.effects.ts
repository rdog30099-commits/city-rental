import { Injectable, inject } from '@angular/core';
import { Actions, createEffect, ofType } from '@ngrx/effects';
import { Store } from '@ngrx/store';
import { Observable, catchError, concatMap, exhaustMap, filter, map, of, switchMap, takeUntil, withLatestFrom } from 'rxjs';
import { ApiFailure, applyVersioned, runEventStream, type ServerEvent } from '../../../../../packages/shared/src/index';
import { RequestsApi } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { uiMessage } from '../../core/interceptors';
import { Requests, selectFeature } from './requests.state';

@Injectable()
export class RequestsEffects {
  private actions$ = inject(Actions);
  private api = inject(RequestsApi);
  private auth = inject(AuthService);
  private store = inject(Store);

  load$ = createEffect(() => this.actions$.pipe(
    ofType(Requests.load),
    switchMap(() => this.api.snapshot().pipe(
      map((r) => Requests.loadSuccess(r)),
      catchError((e) => of(Requests.loadFailure({ message: uiMessage(e) }))),
    )),
  ));

  /** Поток событий SSE: подписка закрывается по stopStream или уходу со страницы. Курсор берётся из снимка. */
  stream$ = createEffect(() => this.actions$.pipe(
    ofType(Requests.startStream),
    switchMap(() => new Observable<ReturnType<typeof Requests.eventReceived> | ReturnType<typeof Requests.streamStatus> | ReturnType<typeof Requests.load>>((sub) => {
      const ac = new AbortController();
      let cursor = 0;
      this.store.select(selectFeature).subscribe((s) => (cursor = s.cursor)).unsubscribe();
      void runEventStream({
        getToken: () => this.auth.token(), getCursor: () => cursor, signal: ac.signal,
        onEvent: (event: ServerEvent) => { cursor = event.eventId; sub.next(Requests.eventReceived({ event })); },
        onReset: async () => { sub.next(Requests.load()); }, // курсор просрочен — согласованный снимок
        onStatus: (s) => sub.next(Requests.streamStatus({ online: s === 'open' })),
      });
      return () => ac.abort(); // очистка подписки
    }).pipe(takeUntil(this.actions$.pipe(ofType(Requests.stopStream))))),
  ));

  /** Событие с более новой версией — подгружаем заявку и обновляем очередь, счётчики и журнал. */
  onEvent$ = createEffect(() => this.actions$.pipe(
    ofType(Requests.eventReceived),
    withLatestFrom(this.store.select(selectFeature)),
    filter(([{ event }, s]) => applyVersioned(s.entities as Record<string, { id: string; version: number }>, event).needsFetch),
    concatMap(([{ event }]) => this.api.get(event.entityId).pipe(
      map((request) => Requests.upsert({ request })),
      catchError(() => of(Requests.loadFailure({ message: 'Не удалось обновить заявку по событию' }))),
    )),
  ));

  command$ = createEffect(() => this.actions$.pipe(
    ofType(Requests.command),
    exhaustMap(({ id, command, version, key }) => this.api.command(id, command, version, key).pipe(
      map((request) => Requests.commandSuccess({ request })),
      catchError((e: unknown) => {
        if (e instanceof ApiFailure && e.status === 412 && e.body?.error.current)
          return of(Requests.commandConflict({ id, current: e.body.error.current, message: 'Заявка изменилась: данные обновлены. Проверьте и повторите действие.' }));
        if (e instanceof ApiFailure && e.status === 409 && e.body?.error.shortages)
          return of(Requests.commandShortage({ id, shortages: e.body.error.shortages }));
        return of(Requests.commandFailure({ id, message: uiMessage(e) }));
      }),
    )),
  ));
}
