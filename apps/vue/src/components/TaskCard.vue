<script setup lang="ts">
// Карточка задания. props — вход, emits — выход, именованный слот "actions" — кнопки действий от родителя.
import { computed } from 'vue';
import type { ShiftRow } from '../db.ts';

const props = defineProps<{ task: ShiftRow; pending: number }>();
const emit = defineEmits<{ (e: 'open', id: string): void }>();

const label = computed(() => ({ confirmed: 'К выдаче', issued: 'Выдано' } as Record<string, string>)[props.task.status] ?? props.task.status);
</script>

<template>
  <article class="card">
    <header>
      <a href="#" @click.prevent="emit('open', task.id)">{{ task.code }}</a>
      — {{ label }}
      <strong v-if="pending > 0" class="warn"> · ожидает отправки ({{ pending }})</strong>
    </header>
    <ul>
      <li v-for="l in task.lines" :key="l.equipmentTypeId">{{ l.equipmentTypeId }} × {{ l.quantity }}</li>
    </ul>
    <footer><slot name="actions" :task="task" /></footer>
  </article>
</template>
