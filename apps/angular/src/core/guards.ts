import { inject } from '@angular/core';
import type { CanActivateFn, CanDeactivateFn } from '@angular/router';
import { Router } from '@angular/router';
import { AuthService } from './auth.service';

/** Пускает только диспетчера; без сессии — на вход, с чужой ролью — на страницу отказа. */
export const dispatcherGuard: CanActivateFn = (_r, state) => {
  const auth = inject(AuthService), router = inject(Router);
  const u = auth.user();
  if (!u) return router.createUrlTree(['/ops/login'], { queryParams: { next: state.url } });
  if (u.role !== 'dispatcher') return router.createUrlTree(['/ops/login'], { queryParams: { next: state.url, reason: 'role' } });
  return true;
};

export interface HasUnsavedChanges { hasUnsavedChanges(): boolean }

/** Незавершённое редактирование формой: спрашиваем подтверждение при уходе. */
export const unsavedChangesGuard: CanDeactivateFn<HasUnsavedChanges> = (c) =>
  !c.hasUnsavedChanges() || confirm('Есть несохранённые изменения. Уйти без сохранения?');
