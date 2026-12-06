<script setup lang="ts">
// Форма выдачи/возврата: код (QR или вручную), состояние каждой позиции, комментарий при повреждении,
// лимиты количества, ошибки по полям. Выдача и возврат — только комплектом целиком, с проверкой всех позиций.
import { computed, reactive, ref, watch } from 'vue';
import { validateIssueItems, type ItemCondition } from '../../../../packages/shared/src/index.ts';
import { vFocusCode } from '../directives/focus-code.ts';
import { useScanner } from '../composables/useScanner.ts';

const props = defineProps<{ code: string; lines: { equipmentTypeId: string; quantity: number }[]; kind: 'issue' | 'return'; busy?: boolean }>();
const emit = defineEmits<{ (e: 'submit', p: { code: string; items: ItemCondition[] }): void }>();

const code = ref('');
const errors = ref<{ field: string; message: string }[]>([]);
const rows = reactive(props.lines.map((l) => ({ ...l, checked: false, qty: l.quantity, condition: 'ok' as 'ok' | 'damaged', comment: '' })));
const codeInvalid = computed(() => errors.value.some((e) => e.field === 'code'));
const { state: scan, video, start } = useScanner((v) => { code.value = v; });

watch(() => props.lines, (l) => { rows.splice(0, rows.length, ...l.map((x) => ({ ...x, checked: false, qty: x.quantity, condition: 'ok' as const, comment: '' }))); });

function err(field: string) { return errors.value.filter((e) => e.field === field || e.field.startsWith(field + '.')).map((e) => e.message); }

function submit() {
  const items: ItemCondition[] = rows.map((r) => ({ equipmentTypeId: r.equipmentTypeId, quantity: r.qty, condition: r.condition, comment: r.comment.trim() || undefined }));
  const found = validateIssueItems(items, props.lines);
  if (code.value.trim().toUpperCase() !== props.code) found.push({ field: 'code', message: 'Код комплекта не совпадает с заявкой' });
  rows.forEach((r, i) => {
    if (!r.checked) found.push({ field: `items.${i}.checked`, message: 'Подтвердите проверку позиции' });
    if (r.qty > r.quantity) found.push({ field: `items.${i}.quantity`, message: `Не больше ${r.quantity}` });
  });
  errors.value = found;
  if (!found.length) emit('submit', { code: code.value.trim(), items });
}
</script>

<template>
  <form class="card" @submit.prevent="submit" :aria-label="kind === 'issue' ? 'Выдача комплекта' : 'Возврат комплекта'">
    <p>
      <label>Код комплекта
        <input v-focus-code="codeInvalid" v-model="code" autocomplete="off" aria-label="Код комплекта" :aria-invalid="codeInvalid">
      </label>
      <button type="button" @click="start">Сканировать QR</button>
    </p>
    <p v-if="scan === 'denied'" role="alert">Нет доступа к камере. Введите код вручную.</p>
    <p v-else-if="scan === 'unsupported'" role="status">Сканирование недоступно на этом устройстве. Введите код вручную.</p>
    <video v-show="scan === 'scanning'" ref="video" playsinline muted style="max-width:100%"></video>
    <p v-for="m in err('code')" :key="m" role="alert" class="err">{{ m }}</p>

    <fieldset v-for="(r, i) in rows" :key="r.equipmentTypeId">
      <legend>{{ r.equipmentTypeId }} (по заявке {{ r.quantity }})</legend>
      <label><input type="checkbox" v-model="r.checked"> Проверено</label>
      <label> Кол-во <input type="number" min="0" :max="r.quantity" v-model.number="r.qty"></label>
      <select v-model="r.condition" :aria-label="'Состояние ' + r.equipmentTypeId">
        <option value="ok">исправно</option><option value="damaged">повреждено</option>
      </select>
      <input v-if="r.condition === 'damaged'" v-model="r.comment" placeholder="Комментарий (обязателен)">
      <p v-for="m in err('items.' + i)" :key="m" role="alert" class="err">{{ m }}</p>
    </fieldset>
    <p v-for="m in errors.filter((e) => e.field === 'items').map((e) => e.message)" :key="m" role="alert" class="err">{{ m }}</p>
    <button :disabled="busy">{{ kind === 'issue' ? 'Выдать комплект' : 'Принять возврат' }}</button>
  </form>
</template>
