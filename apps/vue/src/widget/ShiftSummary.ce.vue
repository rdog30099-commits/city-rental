<script setup lang="ts">
// Виджет «сводка смены»: Web Component, который Angular загружает как удалённый модуль.
// Вход: атрибут location-id (идентификатор площадки) и агрегаты items. Выход: событие field:shift-selected.
import { computed } from 'vue';
import { SCHEMA_VERSION, SHIFT_EVENT, summarize } from '../../../../packages/shared/src/index.ts';

const props = defineProps<{ locationId: string; items: { locationId: string; status: string; interval: { end: string } }[] }>();
const sum = computed(() => summarize(props.items ?? [], props.locationId, new Date()));

function select(host: Element | null) {
  host?.dispatchEvent(new CustomEvent(SHIFT_EVENT, { bubbles: true, composed: true, detail: { schema: SCHEMA_VERSION, locationId: props.locationId } }));
}
</script>

<template>
  <section ref="root" class="shift-summary" @click="select(($event.currentTarget as HTMLElement).getRootNode() instanceof ShadowRoot ? (($event.currentTarget as HTMLElement).getRootNode() as ShadowRoot).host : $event.currentTarget as Element)">
    <h3>Выданные комплекты · {{ sum.locationId }}</h3>
    <p>К выдаче: {{ sum.confirmed }} · Выдано: {{ sum.issued }} · Просрочено: {{ sum.overdue }}</p>
    <button type="button">Показать в очереди</button>
  </section>
</template>
