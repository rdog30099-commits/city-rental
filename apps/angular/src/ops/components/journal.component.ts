import { AsyncPipe } from '@angular/common';
import { Component, OnInit, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Store } from '@ngrx/store';
import { Requests, selectJournal } from '../state/requests.state';

@Component({
  standalone: true,
  imports: [AsyncPipe, RouterLink],
  template: `
    <main>
      <h1>Журнал заявок</h1>
      <p class="muted">Последние изменения. Действия по заявке (автор, время, версия, идентификатор запроса) — в её карточке.</p>
      <ul>@for (r of rows$ | async; track r.id) { <li><a [routerLink]="['/ops/requests', r.id]">{{ r.code }}</a> · {{ r.status }} · v{{ r.version }} · {{ r.updatedAt }}</li> }</ul>
    </main>
  `,
})
export class JournalComponent implements OnInit {
  private store = inject(Store);
  rows$ = this.store.select(selectJournal);
  ngOnInit() { this.store.dispatch(Requests.load()); }
}
