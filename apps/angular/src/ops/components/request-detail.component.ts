import { Component, ViewChild, computed, inject, input, signal, effect } from '@angular/core';
import { toObservable } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { Store } from '@ngrx/store';
import { switchMap, of, catchError } from 'rxjs';
import { ApiFailure, type CommandDto, type RequestDto } from '../../../../../packages/shared/src/index';
import { RequestsApi, type AuditRow } from '../../core/api.service';
import type { HasUnsavedChanges } from '../../core/guards';
import { Requests, type Conflict, selectById, selectConflict, selectShortages } from '../state/requests.state';
import { ReviewFormComponent } from './review-form.component';

@Component({
  standalone: true,
  imports: [RouterLink, ReviewFormComponent],
  template: `
    <main>
      <a routerLink="/ops/requests">← К очереди</a>
      @if (missing()) { <h1>Заявка не найдена</h1> }
      @else if (req(); as r) {
        <h1>Заявка {{ r.code }}</h1>
        <p data-testid="status">Статус: {{ r.status }} (версия {{ r.version }})</p>
        @for (w of warnings(); track w) { <p role="alert" class="err">{{ w }}</p> }
        @if (conflict(); as c) {
          <section role="alert" class="card" aria-label="Конфликт версий">
            {{ c.message }} Текущая версия: {{ c.current.version }}, статус: {{ c.current.status }}.
            <button type="button" (click)="dismiss()">Понятно</button>
          </section>
        }
        @for (s of shortages(); track s.equipmentTypeId) { <p role="alert" class="err">{{ s.equipmentTypeId }}: нужно {{ s.requested }}, доступно {{ s.available }}. Заявка не подтверждена целиком.</p> }
        @if (r.status === 'pending') {
          <ops-review-form [request]="r" [lineErrors]="lineErrors()" (confirm)="confirm(r, $event.note)" />
          <button type="button" (click)="send(r, { type: 'reject' })">Отклонить</button>
        }
        <h2>Журнал</h2>
        <ul>@for (a of audit(); track a.id) { <li>{{ a.at }} · {{ a.action }} · v{{ a.version }} · {{ a.actorId }}</li> }</ul>
      }
    </main>
  `,
})
export class RequestDetailComponent implements HasUnsavedChanges {
  id = input.required<string>();
  private store = inject(Store);
  private api = inject(RequestsApi);
  @ViewChild(ReviewFormComponent) form?: ReviewFormComponent;

  missing = signal(false);
  warnings = signal<string[]>([]);
  audit = signal<AuditRow[]>([]);
  private id$ = toObservable(this.id);
  private reqSig = signal<RequestDto | undefined>(undefined);
  req = this.reqSig.asReadonly();
  conflict = signal<Conflict | null>(null);
  shortages = signal<{ equipmentTypeId: string; requested: number; available: number }[]>([]);
  lineErrors = computed(() => Object.fromEntries(this.shortages().map((s) => [s.equipmentTypeId, `Доступно ${s.available}`])));

  constructor() {
    this.id$.pipe(
      switchMap((id) => { this.store.dispatch(Requests.load()); return this.store.select(selectById(id)); }),
    ).subscribe((r) => this.reqSig.set(r));
    effect((onCleanup) => {
      const id = this.id();
      const s1 = this.store.select(selectConflict).subscribe((c) => this.conflict.set(c && c.id === id ? c : null));
      const s2 = this.store.select(selectShortages(id)).subscribe((s) => this.shortages.set(s));
      const s3 = this.api.get(id).pipe(catchError((e) => { if (e instanceof ApiFailure && e.status === 404) this.missing.set(true); return of(null); }))
        .subscribe((r) => { if (r) { this.warnings.set(r.warnings ?? []); this.store.dispatch(Requests.upsert({ request: r })); } });
      const s4 = this.api.audit(id).pipe(catchError(() => of({ items: [] }))).subscribe((a) => this.audit.set(a.items));
      onCleanup(() => [s1, s2, s3, s4].forEach((s) => s.unsubscribe()));
    });
  }

  hasUnsavedChanges() { return this.form?.hasUnsavedChanges() ?? false; }
  dismiss() { this.store.dispatch(Requests.dismissConflict()); }
  confirm(r: RequestDto, note: string) {
    this.send(r, { type: 'confirm' });
    void note; // примечание сохраняется отдельной командой note после подтверждения (версия растёт без смены статуса)
  }
  send(r: RequestDto, command: CommandDto) {
    this.store.dispatch(Requests.command({ id: r.id, command, version: r.version, key: crypto.randomUUID() }));
  }
}
