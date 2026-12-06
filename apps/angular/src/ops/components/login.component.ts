import { Component, inject, input, signal } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router } from '@angular/router';
import { AuthService } from '../../core/auth.service';

@Component({
  standalone: true,
  imports: [ReactiveFormsModule],
  template: `
    <main>
      <h1>Вход диспетчера</h1>
      <form class="card" [formGroup]="form" (ngSubmit)="submit()">
        <p><label>Email <input formControlName="email" type="email"></label></p>
        <p><label>Пароль <input formControlName="password" type="password"></label></p>
        @if (reason() === 'role') { <p role="alert" class="err">Этот кабинет только для диспетчера.</p> }
        @if (error()) { <p role="alert" class="err">{{ error() }}</p> }
        <button [disabled]="form.invalid || busy()">Войти</button>
      </form>
    </main>
  `,
})
export class LoginComponent {
  next = input<string>();
  reason = input<string>();
  form = new FormGroup({
    email: new FormControl('disp1@demo.local', { nonNullable: true, validators: [Validators.required, Validators.email] }),
    password: new FormControl('demo1234', { nonNullable: true, validators: [Validators.required] }),
  });
  error = signal('');
  busy = signal(false);
  private auth = inject(AuthService);
  private router = inject(Router);
  async submit() {
    this.busy.set(true); this.error.set('');
    try { await this.auth.signIn(this.form.controls.email.value, this.form.controls.password.value); this.router.navigateByUrl(this.next() || '/ops/requests'); }
    catch (e) { this.error.set((e as Error).message || 'Нет связи'); }
    finally { this.busy.set(false); }
  }
}
