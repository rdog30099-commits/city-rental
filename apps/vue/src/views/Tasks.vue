<script setup lang="ts">
import { computed, ref } from 'vue';
import { useRouter } from 'vue-router';
import { useStore } from 'vuex';
import TaskCard from '../components/TaskCard.vue';
import { useShift } from '../composables/useShift.ts';

const store = useStore(), router = useRouter();
const { loading, items, fromCache } = useShift();
const status = ref<'all' | 'confirmed' | 'issued'>('all');
const rows = computed(() => items.value.filter((t: { status: string }) => status.value === 'all' || t.status === status.value));
const pending = (id: string): number => store.getters['sync/pendingFor'](id).length;
</script>

<template>
  <main>
    <h1>Задания смены</h1>
    <p v-if="fromCache" role="status">Показаны сохранённые на устройстве данные.</p>
    <label>Показать
      <select v-model="status"><option value="all">Все</option><option value="confirmed">К выдаче</option><option value="issued">Выдано</option></select>
    </label>
    <p v-if="loading" role="status">Загрузка…</p>
    <p v-else-if="!rows.length">Заданий нет.</p>
    <TaskCard v-for="t in rows" :key="t.id" :task="t" :pending="pending(t.id)" @open="(id) => router.push(`/tasks/${id}`)">
      <template #actions="{ task }">
        <router-link :to="`/tasks/${task.id}`">{{ task.status === 'confirmed' ? 'Выдать' : 'Принять возврат' }}</router-link>
      </template>
    </TaskCard>
  </main>
</template>
