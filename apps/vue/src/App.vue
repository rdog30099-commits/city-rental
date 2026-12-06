<script setup lang="ts">
import { computed } from 'vue';
import { useRouter } from 'vue-router';
import { useStore } from 'vuex';
import SyncPanel from './components/SyncPanel.vue';

const store = useStore(), router = useRouter();
const user = computed(() => store.state.auth.user);
const unsynced = computed<number>(() => store.getters['sync/unsynced']);

async function out() {
  // при выходе явно предупреждаем о несинхронизированных командах и спрашиваем про удаление локальных данных
  let wipe = true;
  if (unsynced.value > 0) {
    wipe = window.confirm(`В очереди ${unsynced.value} неотправленных команд. Удалить их вместе с локальными данными этой смены?`);
    if (!wipe) return;
  }
  await store.dispatch('auth/signOut', wipe);
  router.push('/login');
}
</script>

<template>
  <header v-if="user" class="card">
    {{ user.name }} <router-link to="/tasks">Задания</router-link> <router-link to="/outbox">Очередь</router-link>
    <button type="button" @click="out">Выйти</button>
  </header>
  <SyncPanel v-if="user" />
  <router-view />
</template>
