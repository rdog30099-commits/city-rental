<script setup lang="ts">
import { computed } from 'vue';
import { useStore } from 'vuex';
const store = useStore();
const status = computed<string>(() => store.getters['sync/statusText']);
const message = computed<string>(() => store.state.sync.message);
const online = computed<boolean>(() => store.state.sync.online);
</script>

<template>
  <section class="card" role="status" aria-live="polite" aria-label="Синхронизация">
    <span :class="online ? 'ok' : 'err'">{{ online ? 'На связи' : 'Нет сети' }}</span> · {{ status }}
    <span v-if="message"> · {{ message }}</span>
    <button type="button" :disabled="store.state.sync.syncing" @click="store.dispatch('sync/manualRetry')">Повторить</button>
    <router-link to="/outbox">Очередь</router-link>
  </section>
</template>
