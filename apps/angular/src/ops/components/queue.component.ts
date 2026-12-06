import { CdkVirtualScrollViewport, ScrollingModule } from '@angular/cdk/scrolling';
import { AsyncPipe } from '@angular/common';
import { Component, OnDestroy, OnInit, inject } from '@angular/core';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { Store } from '@ngrx/store';
import { Subject, debounceTime, distinctUntilChanged, map, takeUntil } from 'rxjs';
import { Requests, selectCounters, selectError, selectLoading, selectQueue, selectStreamOnline } from '../state/requests.state';
import { ShiftWidgetHostComponent } from './shift-widget-host.component';

/**
 * Очередь заявок. Таблица — виртуализированный список Angular CDK: в DOM только видимые строки,
 * поэтому 1000+ заявок не замедляют интерфейс. Фильтры идут потоком с debounce; состояние — в NgRx.
 */
@Component({
  selector: 'ops-queue',
  standalone: true,
  imports: [AsyncPipe, RouterLink, ReactiveFormsModule, ScrollingModule, ShiftWidgetHostComponent],
  template: `
    <main>
      <h1>Очередь заявок</h1>
      <div class="card" role="status">
        @let c = counters$ | async;
        К рассмотрению: {{ c?.['pending'] }} · Подтверждено: {{ c?.['confirmed'] }} · Выдано: {{ c?.['issued'] }} · Возвращено: {{ c?.['returned'] }}
        · {{ (online$ | async) ? 'события приходят' : 'нет связи с потоком событий' }}
      </div>
      <ops-shift-widget />
      <label>Статус
        <select [formControl]="status">
          <option value="">Все</option>
          @for (s of statuses; track s) { <option [value]="s">{{ s }}</option> }
        </select>
      </label>
      @if (loading$ | async) { <p role="status">Загрузка…</p> }
      @if (error$ | async; as e) { @if (e) { <p role="alert" class="err">{{ e }} <button type="button" (click)="reload()">Повторить</button></p> } }
      @let rows = (rows$ | async) ?? [];
      @if (!rows.length && !(loading$ | async)) { <p>Заявок нет.</p> }
      <cdk-virtual-scroll-viewport itemSize="48" style="height:420px" class="card">
        <div *cdkVirtualFor="let r of rows; trackBy: trackById" class="row" style="height:48px">
          <a [routerLink]="['/ops/requests', r.id]">{{ r.code }}</a> — {{ r.status }} <span class="muted">v{{ r.version }}</span>
        </div>
      </cdk-virtual-scroll-viewport>
    </main>
  `,
})
export class QueueComponent implements OnInit, OnDestroy {
  private store = inject(Store);
  private destroy$ = new Subject<void>();
  statuses = ['pending', 'confirmed', 'rejected', 'cancelled', 'issued', 'returned'];
  status = new FormControl('', { nonNullable: true });
  rows$ = this.store.select(selectQueue);
  counters$ = this.store.select(selectCounters);
  loading$ = this.store.select(selectLoading);
  error$ = this.store.select(selectError);
  online$ = this.store.select(selectStreamOnline);
  trackById = (_: number, r: { id: string }) => r.id;

  ngOnInit() {
    this.store.dispatch(Requests.load());
    this.store.dispatch(Requests.startStream());
    // изменение фильтра — поток; значения нормализуются, лишние повторы отбрасываются
    this.status.valueChanges.pipe(debounceTime(150), map((v) => v ?? ''), distinctUntilChanged(), takeUntil(this.destroy$))
      .subscribe((status) => this.store.dispatch(Requests.setFilter({ status })));
  }
  reload() { this.store.dispatch(Requests.load()); }
  ngOnDestroy() { this.store.dispatch(Requests.stopStream()); this.destroy$.next(); this.destroy$.complete(); }
}
void CdkVirtualScrollViewport;
