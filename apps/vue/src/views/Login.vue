<script setup lang="ts">
import { ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useStore } from 'vuex';
import { ApiFailure } from '../../../../packages/shared/src/index.ts';
const store = useStore(), router = useRouter(), route = useRoute();
const email = ref('staff1@demo.local'), password = ref('demo1234'), error = ref(''), busy = ref(false);
async function submit() {
  busy.value = true; error.value = '';
  try { await store.dispatch('auth/signIn', { email: email.value, password: password.value }); router.push((route.query.next as string) || '/tasks'); }
  catch (e) { error.value = e instanceof ApiFailure ? e.message : 'Нет связи'; }
  finally { busy.value = false; }
}
</script>
<template>
  <main>
    <h1>Вход сотрудника</h1>
    <form class="card" @submit.prevent="submit">
      <p><label>Email <input v-model="email" type="email" required></label></p>
      <p><label>Пароль <input v-model="password" type="password" required></label></p>
      <p v-if="error" role="alert" class="err">{{ error }}</p>
      <button :disabled="busy">Войти</button>
    </form>
  </main>
</template>
