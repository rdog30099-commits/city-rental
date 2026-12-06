import type { AbstractControl, AsyncValidatorFn, ValidationErrors, ValidatorFn } from '@angular/forms';
import { Observable, catchError, map, of, switchMap, timer } from 'rxjs';
import { RequestsApi } from '../core/api.service';

/** Межполевая проверка интервала: начало раньше конца. Ставится на группу формы. */
export const intervalValidator: ValidatorFn = (g: AbstractControl): ValidationErrors | null => {
  const s = Date.parse(g.get('start')?.value ?? ''), e = Date.parse(g.get('end')?.value ?? '');
  if (Number.isNaN(s) || Number.isNaN(e)) return { intervalMissing: true };
  return s < e ? null : { intervalOrder: true };
};

export const quantityValidator = (max: number): ValidatorFn => (c) => {
  const v = Number(c.value);
  if (!Number.isInteger(v) || v < 1) return { min: true };
  return v > max ? { max: { max } } : null;
};

/** Асинхронная проверка остатка по позиции: debounce, отмена предыдущего запроса через switchMap. */
export function stockValidator(api: RequestsApi, locationId: () => string, interval: () => { start: string; end: string }, debounceMs = 300): AsyncValidatorFn {
  return (c: AbstractControl): Observable<ValidationErrors | null> => {
    const typeId = c.parent?.get('equipmentTypeId')?.value as string | undefined;
    const q = Number(c.value);
    return timer(debounceMs).pipe(
      switchMap(() => api.catalog(locationId(), interval().start, interval().end)),
      map((r) => {
        const it = r.items.find((i) => i.equipmentTypeId === typeId);
        return it && q > it.available ? { stock: { available: it.available, requested: q } } : null;
      }),
      catchError(() => of(null)), // связи нет — проверку оставляем серверу
    );
  };
}
