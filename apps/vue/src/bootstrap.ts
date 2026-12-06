import { createApp } from 'vue';
import { createRouter, createWebHistory } from 'vue-router';
import App from './App.vue';
import { makeStore } from './store/index.ts';
import { readSession } from '../../../packages/shared/src/index.ts';

const NotFound = { template: '<main><h1>Не найдено</h1><router-link to="/tasks">К заданиям</router-link></main>' };

export const router = createRouter({
  history: createWebHistory('/field'),
  routes: [
    { path: '/', redirect: '/tasks' },
    // ленивая загрузка: стартовый экран не тянет код остальных экранов и других приложений
    { path: '/login', component: () => import('./views/Login.vue') },
    { path: '/tasks', component: () => import('./views/Tasks.vue'), meta: { role: 'staff' } },
    { path: '/tasks/:id', component: () => import('./views/TaskDetail.vue'), props: true, meta: { role: 'staff' } },
    { path: '/outbox', component: () => import('./views/Outbox.vue'), meta: { role: 'staff' } },
    { path: '/guide', redirect: '/tasks' },
    { path: '/:rest(.*)*', component: NotFound },
  ],
});

// проверка роли: нет сессии — на вход; чужая роль — в свой кабинет
router.beforeEach((to) => {
  const need = to.meta.role as string | undefined;
  if (!need) return true;
  const s = readSession();
  if (!s) return { path: '/login', query: { next: to.fullPath } };
  if (s.user.role !== need) return { path: '/login', query: { next: to.fullPath, reason: 'role' } };
  return true;
});

const store = makeStore();
const app = createApp(App);
// ошибки компонентов показываем на странице, а не только в консоли
app.config.errorHandler = (e) => { console.error(e); window.dispatchEvent(new ErrorEvent('error', { error: e, message: String((e as Error)?.message ?? e) })); };
app.use(store).use(router).mount('#root');
