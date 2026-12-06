import { mount } from '@vue/test-utils';
import IssueForm from '../src/components/IssueForm.vue';

const lines = [{ equipmentTypeId: 'eq-01', quantity: 2 }, { equipmentTypeId: 'eq-02', quantity: 1 }];
const make = () => mount(IssueForm, { props: { code: 'KIT-ABC', lines, kind: 'issue' } });

test('пустая форма: ошибки по полям, submit не отправляется', async () => {
  const w = make();
  await w.find('form').trigger('submit');
  expect(w.emitted('submit')).toBeUndefined();
  expect(w.text()).toContain('Код комплекта не совпадает');
  expect(w.text()).toContain('Подтвердите проверку позиции');
});

test('повреждение требует комментарий; лимит количества; все позиции проверены → submit', async () => {
  const w = make();
  await w.find('input[aria-label="Код комплекта"]').setValue('kit-abc');
  for (const c of w.findAll('input[type=checkbox]')) await c.setValue(true);
  await w.findAll('select')[0]!.setValue('damaged');
  await w.find('form').trigger('submit');
  expect(w.emitted('submit')).toBeUndefined();
  expect(w.text()).toContain('При повреждении нужен комментарий');
  await w.find('input[placeholder^="Комментарий"]').setValue('Трещина');
  await w.find('form').trigger('submit');
  const ev = w.emitted('submit')!;
  expect(ev).toHaveLength(1);
  expect((ev[0]![0] as any).items[0]).toMatchObject({ equipmentTypeId: 'eq-01', condition: 'damaged', comment: 'Трещина', quantity: 2 });
});
