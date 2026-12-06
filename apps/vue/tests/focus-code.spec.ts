import { mount } from '@vue/test-utils';
import { defineComponent, nextTick, ref } from 'vue';
import { vFocusCode } from '../src/directives/focus-code.ts';

test('v-focus-code: фокус при монтировании и повторный фокус с выделением при ошибке', async () => {
  const err = ref(false);
  const C = defineComponent({ directives: { focusCode: vFocusCode }, setup: () => ({ err }), template: '<input v-focus-code="err" value="KIT-1">' });
  const w = mount(C, { attachTo: document.body });
  const input = w.find('input').element as HTMLInputElement;
  expect(document.activeElement).toBe(input);
  input.blur();
  expect(document.activeElement).not.toBe(input);
  err.value = true; await nextTick();
  expect(document.activeElement).toBe(input);
  expect(input.selectionEnd! - input.selectionStart!).toBe(5);
  w.unmount();
});
