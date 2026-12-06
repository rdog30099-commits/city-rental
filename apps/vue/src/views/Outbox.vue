<script setup lang="ts">
// Очередь и экран разрешения конфликтов: показываем обе версии — локальную команду и текущее состояние сервера.
import { computed, onMounted } from 'vue';
import { useStore } from 'vuex';
import type { QueuedCommand } from '../../../../packages/shared/src/index.ts';
const store = useStore();
onMounted(() => store.dispatch('sync/refresh'));
const queue = computed<QueuedCommand[]>(() => store.state.sync.queue);
const STATE: Record<string, string> = { pending: 'ожидает отправки', sending: 'отправляется', done: 'подтверждено сервером', conflict: 'конфликт версий', failed: 'ошибка', closed: 'закрыто' };
const resolve = (id: string, action: 'resend' | 'cancel') => store.dispatch('sync/resolve', { id, action });
</script>

<template>
  <main>
    <h1>Очередь команд</h1>
    <p v-if="!queue.length">Очередь пуста.</p>
    <article v-for="q in queue" :key="q.id" class="card">
      <strong>{{ q.command.type }}</strong> · заявка {{ q.requestId }} · {{ STATE[q.state] }}
      <section v-if="q.state === 'conflict' && q.conflict" role="alert" aria-label="Конфликт версий">
        <h2>Заявка изменилась на сервере</h2>
        <table>
          <thead><tr><th></th><th>Ваша команда</th><th>Сервер сейчас</th></tr></thead>
          <tbody>
          <tr><td>Версия</td><td>{{ q.expectedVersion }}</td><td>{{ q.conflict.current.version }}</td></tr>
          <tr><td>Статус</td><td>{{ q.command.type }}</td><td>{{ q.conflict.current.status }}</td></tr>
          <tr><td>Примечание</td><td>—</td><td>{{ q.conflict.current.note ?? '—' }}</td></tr>
          </tbody>
        </table>
        <button @click="resolve(q.id, 'resend')">Проверил — отправить заново</button>
        <button @click="resolve(q.id, 'cancel')">Отменить команду</button>
      </section>
    </article>
  </main>
</template>
