import { Component, inject } from '@angular/core';
import { Router, RouterLink, RouterOutlet } from '@angular/router';
import { AuthService } from './core/auth.service';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [RouterOutlet, RouterLink],
  template: `
    @if (auth.user(); as u) {
      @if (u.role !== 'dispatcher') {
        <main>
          <h1>Нет доступа</h1>
          <p>Этот кабинет для диспетчера, а вы вошли как «{{ u.name }}». Выйдите и войдите как диспетчер (disp1&#64;demo.local).</p>
          <p class="row"><a [href]="u.role === 'staff' ? '/field/tasks' : '/catalog'">Перейти в свой кабинет</a>
            <button type="button" (click)="out()">Выйти</button></p>
        </main>
      } @else {
      <div class="card" role="status">{{ u.name }} · <a routerLink="/ops/requests">Очередь</a> <a routerLink="/ops/journal">Журнал</a>
        <button type="button" (click)="out()">Выйти</button></div>
      }
    }
    @if (!auth.user() || auth.user()?.role === 'dispatcher') { <router-outlet /> }
  `,
})
export class AppComponent {
  auth = inject(AuthService);
  private router = inject(Router);
  async out() { await this.auth.signOut(); this.router.navigateByUrl('/ops/login'); }
}
