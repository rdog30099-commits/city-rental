import { Injectable, signal } from '@angular/core';
import { clearSession, createApiClient, readSession, writeSession, type StoredSession } from '../../../../packages/shared/src/index';

/** Сессия общая для всех трёх кабинетов (rental.session.v1). */
@Injectable({ providedIn: 'root' })
export class AuthService {
  private s = signal<StoredSession | null>(readSession());
  readonly token = () => this.s()?.token ?? null;
  readonly user = () => this.s()?.user ?? null;
  private readonly client = createApiClient({ getToken: () => this.token() });

  async signIn(email: string, password: string) {
    const r = await this.client.login(email, password);
    const v = { token: r.token, user: r.user as StoredSession['user'] };
    writeSession(v);
    this.s.set(v);
  }
  async signOut() {
    try { await fetch('/api/v1/auth/logout', { method: 'POST', headers: { authorization: `Bearer ${this.token()}` } }); } catch { /* офлайн */ }
    clearSession();
    this.s.set(null);
  }
}
