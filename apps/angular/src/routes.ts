import type { Routes } from '@angular/router';

export const routes: Routes = [
  // весь кабинет диспетчера — отдельный ленивый чанк
  { path: 'ops', loadChildren: () => import('./ops/ops.module').then((m) => m.OpsModule) },
  { path: '**', loadComponent: () => import('./ops/components/not-found.component').then((m) => m.NotFoundComponent) },
];
