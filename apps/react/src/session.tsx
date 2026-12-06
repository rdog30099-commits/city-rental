import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import { clearSession, createApiClient, readSession, writeSession, type ApiClient, type StoredUser } from '../../../packages/shared/src/index.ts';

type S = { user: StoredUser | null; token: string | null; api: ApiClient; signIn: (email: string, password: string) => Promise<void>; signOut: () => Promise<void> };
const Ctx = createContext<S>(null as never);

/** Сессии по ролям (rental.sessions.v2): вход в один кабинет не выбрасывает из других. */
export function SessionProvider({ children }: { children: ReactNode }) {
  const [s, setS] = useState(() => readSession());
  const api = useMemo(() => createApiClient({ getToken: () => readSession()?.token ?? null }), []);
  const value: S = {
    user: s?.user ?? null, token: s?.token ?? null, api,
    async signIn(email, password) {
      const r = await api.login(email, password);
      const next = { token: r.token, user: r.user as StoredUser };
      writeSession(next);
      setS(next);
    },
    async signOut() {
      try { await fetch('/api/v1/auth/logout', { method: 'POST', headers: { authorization: `Bearer ${s?.token ?? ''}` } }); } catch { /* офлайн */ }
      clearSession();
      try { sessionStorage.removeItem('rental.draft.v1'); } catch { /* ignore */ }
      setS(null);
    },
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
export const useSession = () => useContext(Ctx);
