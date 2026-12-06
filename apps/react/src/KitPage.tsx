import { useState } from 'react';

export type KitInitial = {
  id: string;
  name: string;
  locationId: string;
  locationName: string;
  timeZone: string;
  start: string;
  end: string;
  startLabel: string;
  endLabel: string;
  total: number;
  available: number;
};

/** Один компонент и для сервера, и для клиента (гидратация). Состояния до эффектов совпадают. */
export function KitPage({ kit }: { kit: KitInitial }) {
  const [qty, setQty] = useState(1);
  const max = Math.max(kit.available, 0);
  return (
    <main>
      <h1>{kit.name}</h1>
      <p>
        Площадка: <strong>{kit.locationName}</strong>
      </p>
      <p>
        Интервал ({kit.timeZone}): {kit.startLabel} — {kit.endLabel}
      </p>
      <p data-testid="availability" className={kit.available > 0 ? 'ok' : 'err'}>
        Доступно: {kit.available} из {kit.total}
      </p>
      <div className="card">
        <label>
          Количество{' '}
          <input
            type="number"
            min={1}
            max={max}
            value={qty}
            disabled={max === 0}
            onChange={(e) => setQty(Math.min(Math.max(1, Number(e.target.value) || 1), Math.max(max, 1)))}
          />
        </label>{' '}
        <a href={`/requests/new?locationId=${kit.locationId}&start=${encodeURIComponent(kit.start)}&end=${encodeURIComponent(kit.end)}&type=${kit.id}&qty=${qty}`}>
          <button type="button" disabled={max === 0}>
            Забронировать {qty} шт.
          </button>
        </a>
      </div>
    </main>
  );
}
