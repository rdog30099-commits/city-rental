// Vuex 4: модули auth, shift, sync. Состояние — представление данных, восстанавливаемое из IndexedDB после запуска.
import { createStore, type Module } from 'vuex';
import {
  ApiFailure, Outbox, clearSession, createApiClient, readSession, writeSession, summarize,
  type QueuedCommand, type RequestDto, type StoredUser,
} from '../../../../packages/shared/src/index.ts';
import { DexieOutboxStore, shiftSnapshot, db, type ShiftRow } from '../db.ts';

export const api = createApiClient({ getToken: () => readSession()?.token ?? null });
export const REQUEST_TIMEOUT_MS = 8000;

/** Тайм-аут запроса: превращается в сетевую ошибку (ApiFailure 0) — очередь остановится и повторит. */
export function withTimeout<T>(p: Promise<T>, ms = REQUEST_TIMEOUT_MS): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new ApiFailure(0, null)), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}

type Root = { auth: AuthState; shift: ShiftState; sync: SyncState };
type AuthState = { user: StoredUser | null; token: string | null };
type ShiftState = { items: ShiftRow[]; fromCache: boolean; savedAt: string | null; locationFilter: string };
type SyncState = { queue: QueuedCommand[]; online: boolean; syncing: boolean; message: string; retryAttempt: number };

const outbox = (owner: string) => new Outbox(new DexieOutboxStore(), owner);

const auth: Module<AuthState, Root> = {
  namespaced: true,
  state: () => { const s = readSession(); return { user: s?.user ?? null, token: s?.token ?? null }; },
  getters: { isStaff: (s) => s.user?.role === 'staff' },
  mutations: {
    SET(s, v: { user: StoredUser; token: string } | null) { s.user = v?.user ?? null; s.token = v?.token ?? null; },
  },
  actions: {
    async signIn({ commit }, p: { email: string; password: string }) {
      const r = await api.login(p.email, p.password);
      const v = { token: r.token, user: r.user as StoredUser };
      writeSession(v);
      commit('SET', v);
    },
    /** wipeLocal: удалить очередь и снимок. Спрашивается у пользователя, если очередь не пуста. */
    async signOut({ commit, state }, wipeLocal: boolean) {
      const id = state.user?.id;
      try { await fetch('/api/v1/auth/logout', { method: 'POST', headers: { authorization: `Bearer ${state.token}` } }); } catch { /* офлайн */ }
      if (wipeLocal && id) { await new DexieOutboxStore().clear(id); await shiftSnapshot.clear(id); }
      clearSession();
      commit('SET', null);
      commit('shift/SET', { items: [], fromCache: false, savedAt: null }, { root: true });
      commit('sync/SET_QUEUE', [], { root: true });
    },
  },
};

const shift: Module<ShiftState, Root> = {
  namespaced: true,
  state: () => ({ items: [], fromCache: false, savedAt: null, locationFilter: '' }),
  getters: {
    visible: (s) => s.items.filter((r) => !s.locationFilter || r.locationId === s.locationFilter),
    byId: (s) => (id: string) => s.items.find((r) => r.id === id),
    // счётчики вычисляются из состояния, шаблон обновляется реактивно
    counts: (s) => summarize(s.items.map((r) => ({ ...r })), s.locationFilter || s.items[0]?.locationId || '', new Date()),
  },
  mutations: {
    SET(s, p: { items: ShiftRow[]; fromCache: boolean; savedAt: string | null }) { Object.assign(s, p); },
    FILTER(s, id: string) { s.locationFilter = id; },
  },
  actions: {
    /** Восстановление представления из IndexedDB сразу после запуска — до ответа сети. */
    async restore({ commit, rootState }) {
      const uid = rootState.auth.user?.id;
      if (!uid) return;
      const snap = await shiftSnapshot.load(uid);
      if (snap && snap.ownerId === uid) commit('SET', { items: snap.items, fromCache: true, savedAt: snap.savedAt });
    },
    async load({ commit, rootState, dispatch }) {
      const uid = rootState.auth.user?.id;
      if (!uid) return;
      try {
        const r = await withTimeout(api.fieldTasks());
        commit('SET', { items: r.items as ShiftRow[], fromCache: false, savedAt: new Date().toISOString() });
        await shiftSnapshot.save(uid, r.items as ShiftRow[], r.cursor);
      } catch (e) {
        if (e instanceof ApiFailure && e.status === 401) commit('sync/MESSAGE', 'Сессия истекла — войдите снова. Очередь сохранена.', { root: true });
        else await dispatch('restore');
      }
      await dispatch('sync/refresh', null, { root: true });
    },
  },
};

const sync: Module<SyncState, Root> = {
  namespaced: true,
  state: () => ({ queue: [], online: typeof navigator === 'undefined' ? true : navigator.onLine, syncing: false, message: '', retryAttempt: 0 }),
  getters: {
    unsynced: (s) => s.queue.filter((q) => q.state !== 'done' && q.state !== 'closed').length,
    conflicts: (s) => s.queue.filter((q) => q.state === 'conflict'),
    pendingFor: (s) => (requestId: string) => s.queue.filter((q) => q.requestId === requestId && q.state !== 'done' && q.state !== 'closed'),
    // понятный статус для сотрудника: что на устройстве, а что подтверждено сервером
    statusText(s, g) {
      if (g.conflicts.length) return `Конфликт версий: ${g.conflicts.length}. Требуется решение.`;
      if (s.syncing) return 'Отправка…';
      if (g.unsynced) return s.online ? `Ожидает отправки: ${g.unsynced}` : `Нет сети. Сохранено на устройстве: ${g.unsynced}`;
      return 'Всё подтверждено сервером';
    },
  },
  mutations: {
    SET_QUEUE(s, q: QueuedCommand[]) { s.queue = q; },
    ONLINE(s, v: boolean) { s.online = v; },
    SYNCING(s, v: boolean) { s.syncing = v; },
    MESSAGE(s, m: string) { s.message = m; },
    RETRY(s, n: number) { s.retryAttempt = n; },
  },
  actions: {
    async refresh({ commit, rootState }) {
      const uid = rootState.auth.user?.id;
      commit('SET_QUEUE', uid ? await outbox(uid).list() : []);
    },
    /** Команда сначала записывается в IndexedDB, и только потом показывается «Ожидает отправки». */
    async enqueue({ dispatch, rootState }, p: { request: Pick<RequestDto, 'id' | 'version'>; command: QueuedCommand['command']; dependsOn?: string }) {
      const q = await outbox(rootState.auth.user!.id).enqueue(p.request.id, p.request.version, p.command, p.dependsOn);
      await dispatch('refresh');
      void dispatch('flush');
      return q;
    },
    async flush({ commit, dispatch, state, rootState }) {
      const uid = rootState.auth.user?.id;
      if (!uid || state.syncing) return;
      commit('SYNCING', true);
      try {
        const res = await outbox(uid).flush((c, version) => withTimeout(api.command(c.requestId, c.command, version, c.id)));
        await dispatch('refresh');
        if (res.stopped === 'auth') commit('MESSAGE', 'Нужен повторный вход. Команды сохранены на устройстве.');
        else if (res.stopped === 'network') dispatch('scheduleRetry');
        else { commit('RETRY', 0); commit('MESSAGE', ''); }
        if (res.sent) await dispatch('shift/load', null, { root: true });
      } finally { commit('SYNCING', false); }
    },
    /** Управляемый повтор: растущая задержка, не более 4 попыток, затем ручной «Повторить». */
    scheduleRetry({ commit, dispatch, state }) {
      if (state.retryAttempt >= 4) { commit('MESSAGE', 'Не удалось отправить. Нажмите «Повторить».'); return; }
      const delay = 1000 * 2 ** state.retryAttempt;
      commit('RETRY', state.retryAttempt + 1);
      commit('MESSAGE', `Нет связи. Повтор через ${delay / 1000} с (попытка ${state.retryAttempt + 1} из 4)`);
      setTimeout(() => { if (state.online) void dispatch('flush'); }, delay);
    },
    async manualRetry({ commit, dispatch }) { commit('RETRY', 0); await dispatch('flush'); },
    async resolve({ dispatch, rootState }, p: { id: string; action: 'resend' | 'cancel' }) {
      const ob = outbox(rootState.auth.user!.id);
      if (p.action === 'resend') await ob.resolveResend(p.id); else await ob.resolveCancel(p.id);
      await dispatch('refresh');
      await dispatch('flush');
    },
  },
};

export function makeStore() {
  const store = createStore<Root>({ modules: { auth, shift, sync } });
  if (typeof window !== 'undefined') {
    window.addEventListener('online', () => { store.commit('sync/ONLINE', true); void store.dispatch('sync/flush'); });
    window.addEventListener('offline', () => store.commit('sync/ONLINE', false));
  }
  return store;
}
export { db };
