import { NgModule } from '@angular/core';
import { RouterModule, type Routes } from '@angular/router';
import { provideEffects } from '@ngrx/effects';
import { provideState } from '@ngrx/store';
import { dispatcherGuard, unsavedChangesGuard } from '../core/guards';
import { RequestsEffects } from './state/requests.effects';
import { requestsReducer } from './state/requests.state';

/**
 * Лениво загружаемый функциональный NgModule кабинета диспетчера.
 * Он владеет своим состоянием (feature-store NgRx), эффектами и дочерними маршрутами;
 * листовые экраны — standalone-компоненты (подгружаются отдельными чанками через loadComponent).
 * Для самостоятельных экранов без собственного состояния достаточно standalone; модуль нужен там,
 * где несколько экранов делят store и провайдеры.
 */
export const opsRoutes: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'requests' },
  { path: 'login', loadComponent: () => import('./components/login.component').then((m) => m.LoginComponent) },
  { path: 'requests', canActivate: [dispatcherGuard], loadComponent: () => import('./components/queue.component').then((m) => m.QueueComponent) },
  { path: 'requests/:id', canActivate: [dispatcherGuard], canDeactivate: [unsavedChangesGuard], loadComponent: () => import('./components/request-detail.component').then((m) => m.RequestDetailComponent) },
  { path: 'journal', canActivate: [dispatcherGuard], loadComponent: () => import('./components/journal.component').then((m) => m.JournalComponent) },
  { path: 'locations', redirectTo: 'requests' },
  { path: '**', loadComponent: () => import('./components/not-found.component').then((m) => m.NotFoundComponent) },
];

// Состояние и эффекты подключаются функциями provideState/provideEffects: они работают с корневым provideStore() из main.ts.
// Модульные StoreModule.forFeature/EffectsModule.forFeature требуют корневых NgModule и падали с NG0201 («нет провайдера»).
@NgModule({
  imports: [RouterModule.forChild(opsRoutes)],
  providers: [provideState('requests', requestsReducer), provideEffects(RequestsEffects)],
})
export class OpsModule {}
