import { fakeAsync, tick } from '@angular/core/testing';
import { FormControl, FormGroup } from '@angular/forms';
import { of } from 'rxjs';
import { intervalValidator, quantityValidator, stockValidator } from './validators';

describe('validators', () => {
  it('интервал: начало должно быть раньше конца', () => {
    const g = (s: string, e: string) => new FormGroup({ start: new FormControl(s), end: new FormControl(e) }, { validators: intervalValidator });
    expect(g('2028-01-01T08:00', '2028-01-01T10:00').valid).toBeTrue();
    expect(g('2028-01-01T10:00', '2028-01-01T10:00').errors).toEqual({ intervalOrder: true });
    expect(g('', '').errors).toEqual({ intervalMissing: true });
  });

  it('количество: целое от 1 до лимита', () => {
    const v = quantityValidator(3);
    expect(v(new FormControl(0))).toEqual({ min: true });
    expect(v(new FormControl(4))).toEqual({ max: { max: 3 } });
    expect(v(new FormControl(2))).toBeNull();
  });

  it('остаток: асинхронная проверка с debounce возвращает доступное количество', fakeAsync(() => {
    const api = { catalog: () => of({ items: [{ equipmentTypeId: 'eq-01', name: 'x', total: 4, available: 1 }], next: null, cursor: 0 }) };
    const line = new FormGroup({ equipmentTypeId: new FormControl('eq-01'), quantity: new FormControl(3) });
    const validator = stockValidator(api as never, () => 'loc-1', () => ({ start: 'a', end: 'b' }), 300);
    let result: unknown = 'pending';
    (validator(line.controls.quantity) as import('rxjs').Observable<unknown>).subscribe((r) => (result = r));
    expect(result).toBe('pending');
    tick(300);
    expect(result).toEqual({ stock: { available: 1, requested: 3 } });
  }));
});
