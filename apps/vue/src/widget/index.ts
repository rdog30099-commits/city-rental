import { defineCustomElement } from 'vue';
import ShiftSummary from './ShiftSummary.ce.vue';

export const ELEMENT_NAME = 'field-shift-summary';
/** Регистрация custom element. Вызывается Angular после загрузки удалённого модуля. */
export function register() {
  if (!customElements.get(ELEMENT_NAME)) customElements.define(ELEMENT_NAME, defineCustomElement(ShiftSummary));
}
export default { register, ELEMENT_NAME };
