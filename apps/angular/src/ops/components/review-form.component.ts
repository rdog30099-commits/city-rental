import { Component, EventEmitter, Input, OnChanges, Output, inject } from '@angular/core';
import { FormArray, FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import type { RequestDto } from '../../../../../packages/shared/src/index';
import { RequestsApi } from '../../core/api.service';
import { intervalValidator, quantityValidator, stockValidator } from '../validators';

type LineGroup = FormGroup<{ equipmentTypeId: FormControl<string>; quantity: FormControl<number> }>;
export type ReviewForm = FormGroup<{
  start: FormControl<string>; end: FormControl<string>; note: FormControl<string>; lines: FormArray<LineGroup>;
}>;

/**
 * Типизированная Reactive Form согласования: FormArray по позициям, межполевая проверка интервала,
 * асинхронная проверка остатка по каждой строке, ошибки по строкам от API. При конфликте данные формы сохраняются.
 */
@Component({
  selector: 'ops-review-form',
  standalone: true,
  imports: [ReactiveFormsModule],
  template: `
    <form [formGroup]="form" (ngSubmit)="submit()" aria-label="Согласование заявки">
      <p><label>Начало <input type="datetime-local" formControlName="start"></label>
         <label>Конец <input type="datetime-local" formControlName="end"></label></p>
      @if (form.errors?.['intervalOrder']) { <p role="alert" class="err">Начало должно быть раньше конца</p> }
      <div formArrayName="lines">
        @for (g of form.controls.lines.controls; track g.controls.equipmentTypeId.value; let i = $index) {
          <div [formGroupName]="i">
            {{ g.controls.equipmentTypeId.value }}
            <input type="number" formControlName="quantity" [attr.aria-label]="'Количество ' + g.controls.equipmentTypeId.value">
            @if (g.controls.quantity.pending) { <span role="status">проверка остатка…</span> }
            @if (g.controls.quantity.errors?.['stock']; as s) { <span role="alert" class="err">Доступно только {{ s.available }}</span> }
            @if (lineErrors[g.controls.equipmentTypeId.value]; as m) { <span role="alert" class="err">{{ m }}</span> }
          </div>
        }
      </div>
      <p><label>Примечание <input formControlName="note" maxlength="500"></label></p>
      <button type="submit" [disabled]="form.invalid || form.pending || disabled">Подтвердить</button>
    </form>
  `,
})
export class ReviewFormComponent implements OnChanges {
  private api = inject(RequestsApi);
  @Input({ required: true }) request!: RequestDto;
  @Input() disabled = false;
  @Input() lineErrors: Record<string, string> = {};
  @Output() confirm = new EventEmitter<{ note: string }>();

  form: ReviewForm = new FormGroup({
    start: new FormControl('', { nonNullable: true }), end: new FormControl('', { nonNullable: true }), note: new FormControl('', { nonNullable: true }),
    lines: new FormArray<LineGroup>([]),
  }, { validators: intervalValidator });

  hasUnsavedChanges() { return this.form.dirty; }

  ngOnChanges() {
    // новая версия заявки с сервера: поля формы обновляются, но уже введённое пользователем примечание не затирается
    const keepNote = this.form.controls.note.dirty ? this.form.controls.note.value : (this.request.note ?? '');
    this.form.controls.start.setValue(this.request.interval.start.slice(0, 16));
    this.form.controls.end.setValue(this.request.interval.end.slice(0, 16));
    this.form.controls.note.setValue(keepNote, { emitEvent: false });
    this.form.controls.lines.clear();
    for (const l of this.request.lines)
      this.form.controls.lines.push(new FormGroup({
        equipmentTypeId: new FormControl(l.equipmentTypeId, { nonNullable: true }),
        quantity: new FormControl(l.quantity, {
          nonNullable: true, validators: [quantityValidator(1000)],
          asyncValidators: [stockValidator(this.api, () => this.request.locationId, () => this.request.interval)],
        }),
      }) as LineGroup);
    this.form.controls.lines.controls.forEach((c) => c.controls.quantity.updateValueAndValidity());
  }

  submit() { if (this.form.valid) { this.confirm.emit({ note: this.form.controls.note.value }); this.form.markAsPristine(); } }
}
void Validators;
