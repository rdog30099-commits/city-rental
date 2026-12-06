import { z } from 'zod';

export const RoleSchema = z.enum(['organizer', 'dispatcher', 'staff']);
export const StatusSchema = z.enum(['pending', 'confirmed', 'rejected', 'cancelled', 'issued', 'returned']);

export const IsoUtc = z
  .string()
  .refine((s) => !Number.isNaN(Date.parse(s)) && /Z$/.test(s), 'Ожидается дата ISO в UTC (Z)');

export const IntervalSchema = z
  .object({ start: IsoUtc, end: IsoUtc })
  .refine((i) => Date.parse(i.start) < Date.parse(i.end), { message: 'Начало должно быть раньше конца', path: ['end'] });

export const LineSchema = z.object({
  equipmentTypeId: z.string().min(1),
  quantity: z.number().int().min(1).max(1000),
});

export const CreateRequestSchema = z.object({
  locationId: z.string().min(1),
  interval: IntervalSchema,
  lines: z.array(LineSchema).min(1, 'Нужна хотя бы одна позиция'),
  note: z.string().max(500).optional(),
});

export const ItemConditionSchema = z.object({
  equipmentTypeId: z.string().min(1),
  quantity: z.number().int().min(0).max(1000),
  condition: z.enum(['ok', 'damaged']),
  comment: z.string().max(500).optional(),
});

export const CommandSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('confirm') }),
  z.object({ type: z.literal('reject'), reason: z.string().max(500).optional() }),
  z.object({ type: z.literal('cancel') }),
  z.object({ type: z.literal('issue'), code: z.string().min(1), items: z.array(ItemConditionSchema).min(1) }),
  z.object({ type: z.literal('return'), code: z.string().min(1), items: z.array(ItemConditionSchema).min(1) }),
  z.object({ type: z.literal('note'), note: z.string().max(500) }),
]);

export type CreateRequestDto = z.infer<typeof CreateRequestSchema>;
export type CommandDto = z.infer<typeof CommandSchema>;

export type RequestDto = {
  id: string;
  version: number;
  status: z.infer<typeof StatusSchema>;
  ownerId: string;
  locationId: string;
  interval: { start: string; end: string };
  lines: { equipmentTypeId: string; quantity: number }[];
  note: string | null;
  code: string;
  issuedVersion: number | null;
  createdAt: string;
  updatedAt: string;
};

export type ApiError = {
  error: {
    code: 'validation' | 'unauthorized' | 'forbidden' | 'not_found' | 'precondition_failed' | 'conflict' | 'idempotency_mismatch' | 'invalid_transition';
    message: string;
    fields?: { field: string; message: string }[];
    current?: RequestDto;
    shortages?: { equipmentTypeId: string; requested: number; available: number }[];
  };
};

export type ServerEvent = {
  eventId: number;
  entityId: string;
  version: number;
  type: 'request.created' | 'request.confirmed' | 'request.rejected' | 'request.cancelled' | 'request.issued' | 'request.returned' | 'request.noted';
  locationId: string;
  ownerId: string;
  status: RequestDto['status'];
  at: string;
};

export function zodFields(err: z.ZodError): { field: string; message: string }[] {
  return err.issues.map((i) => ({ field: i.path.join('.') || '_', message: i.message }));
}
