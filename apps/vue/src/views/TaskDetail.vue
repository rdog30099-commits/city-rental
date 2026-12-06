<script setup lang="ts">
import { computed, ref } from 'vue';
import { useStore } from 'vuex';
import IssueForm from '../components/IssueForm.vue';
import { useShift } from '../composables/useShift.ts';
import type { ItemCondition } from '../../../../packages/shared/src/index.ts';

const props = defineProps<{ id: string }>();
const store = useStore();
useShift();
const task = computed(() => store.getters['shift/byId'](props.id));
const pending = computed(() => store.getters['sync/pendingFor'](props.id) as { id: string; command: { type: string } }[]);
const busy = ref(false);
const notice = ref('');

const issuePending = computed(() => pending.value.find((p) => p.command.type === 'issue'));
// Возврат можно оформить уже после выдачи, даже если выдача ещё в очереди (зависимая команда).
const canIssue = computed(() => task.value?.status === 'confirmed' && !issuePending.value);
const canReturn = computed(() => task.value?.status === 'issued' || !!issuePending.value);

async function act(kind: 'issue' | 'return', p: { code: string; items: ItemCondition[] }) {
  if (busy.value) return; // защита от двойного нажатия
  busy.value = true;
  try {
    await store.dispatch('sync/enqueue', {
      request: task.value,
      command: { type: kind, code: p.code, items: p.items },
      dependsOn: kind === 'return' ? issuePending.value?.id : undefined,
    });
    notice.value = store.state.sync.online ? 'Команда сохранена, отправляется…' : 'Ожидает отправки: сохранено на устройстве.';
  } finally { busy.value = false; }
}
</script>

<template>
  <main v-if="task">
    <h1>Комплект {{ task.code }}</h1>
    <p>Статус: {{ task.status }} · версия {{ task.version }}
      <strong v-if="pending.length"> · ожидает отправки ({{ pending.length }})</strong></p>
    <IssueForm v-if="canIssue" kind="issue" :code="task.code" :lines="task.lines" :busy="busy" @submit="(p) => act('issue', p)" />
    <IssueForm v-else-if="canReturn" kind="return" :code="task.code" :lines="task.lines" :busy="busy" @submit="(p) => act('return', p)" />
    <p v-else>Действий нет.</p>
    <p v-if="notice" role="status">{{ notice }}</p>
  </main>
  <main v-else><h1>Задание не найдено</h1><router-link to="/tasks">К заданиям</router-link></main>
</template>
