import type { Directive } from 'vue';

/**
 * v-focus-code: фокус на поле ввода кода комплекта при появлении, выделение при ошибке.
 *   <input v-focus-code>              — фокус при монтировании
 *   <input v-focus-code="hasError">   — при переходе значения в true поле снова получает фокус и выделяется
 */
export const vFocusCode: Directive<HTMLInputElement, boolean | undefined> = {
  mounted(el) { el.focus(); },
  updated(el, binding) {
    if (binding.value && !binding.oldValue) { el.focus(); el.select(); }
  },
};
