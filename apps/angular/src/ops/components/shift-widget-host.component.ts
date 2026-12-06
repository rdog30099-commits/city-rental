import { Component, ElementRef, OnDestroy, OnInit, inject, signal, CUSTOM_ELEMENTS_SCHEMA } from '@angular/core';
import { Store } from '@ngrx/store';
import { mountWidget } from '../../../../../packages/shared/src/index';
import { Requests } from '../state/requests.state';
import { loadRemoteModule } from '../../core/remote-loader';

/**
 * Встраивает сводку смены Vue как Web Component из удалённого модуля Webpack Module Federation.
 * Событие field:shift-selected с версией схемы меняет фильтр очереди. Если модуль недоступен — запасное представление.
 */
@Component({
  selector: 'ops-shift-widget',
  standalone: true,
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  template: `
    @if (fallback()) {
      <section class="card" role="status" data-testid="widget-fallback">Сводка смены временно недоступна. Очередь заявок работает как обычно ({{ fallback() }}).</section>
    } @else {
      <field-shift-summary [attr.location-id]="locationId" />
    }
  `,
})
export class ShiftWidgetHostComponent implements OnInit, OnDestroy {
  private store = inject(Store);
  private host = inject<ElementRef<HTMLElement>>(ElementRef);
  fallback = signal('');
  locationId = 'loc-1';
  private off: () => void = () => {};

  async ngOnInit() {
    this.off = await mountWidget({
      load: async () => { const m = await loadRemoteModule<{ register(): void }>('/assets/vue/remoteEntry.js', 'fieldWidgets', './ShiftSummary'); m.register(); },
      target: this.host.nativeElement as unknown as Parameters<typeof mountWidget>[0]['target'],
      onFilter: (locationId) => this.store.dispatch(Requests.setFilter({ locationId })),
      onFallback: (reason) => this.fallback.set(reason),
    });
  }
  ngOnDestroy() { this.off(); } // подписка на событие снимается
}
