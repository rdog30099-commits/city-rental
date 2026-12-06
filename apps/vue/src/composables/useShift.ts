// Работа со сменой: загрузка при монтировании, периодическая синхронизация. Всё асинхронное очищается при размонтировании.
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useStore } from 'vuex';

export function useShift() {
  const store = useStore();
  const loading = ref(true);
  let timer: ReturnType<typeof setInterval> | undefined;

  onMounted(async () => {
    await store.dispatch('shift/restore'); // мгновенно показываем сохранённую смену
    loading.value = false;
    await store.dispatch('shift/load');
    await store.dispatch('sync/flush');
    timer = setInterval(() => { if (store.state.sync.online) void store.dispatch('sync/flush'); }, 15_000);
  });
  onBeforeUnmount(() => timer && clearInterval(timer));

  // когда сеть вернулась — отправляем очередь (watch снимается вместе с компонентом)
  watch(() => store.state.sync.online, (on, was) => { if (on && !was) void store.dispatch('sync/flush'); });

  return {
    loading,
    items: computed(() => store.getters['shift/visible']),
    unsynced: computed<number>(() => store.getters['sync/unsynced']),
    statusText: computed<string>(() => store.getters['sync/statusText']),
    fromCache: computed<boolean>(() => store.state.shift.fromCache),
  };
}
