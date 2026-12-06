import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiFailure } from '../../../packages/shared/src/index.ts';

export type Remote<T> =
  | { state: 'loading'; stale?: T }
  | { state: 'empty' }
  | { state: 'error'; message: string; stale?: T }
  | { state: 'ready'; data: T };

/**
 * Загрузка с отменой устаревшей операции (AbortController), состояниями «загрузка / пусто / ошибка / повтор»
 * и последним сохранённым значением, пока идёт перезагрузка.
 */
export function useRemote<T>(load: (signal: AbortSignal) => Promise<T>, deps: unknown[], isEmpty: (d: T) => boolean = () => false) {
  const [r, setR] = useState<Remote<T>>({ state: 'loading' });
  const last = useRef<T | undefined>(undefined);
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    const ac = new AbortController();
    setR({ state: 'loading', stale: last.current });
    load(ac.signal).then(
      (d) => {
        if (ac.signal.aborted) return; // медленный ответ на предыдущий фильтр отбрасывается
        last.current = d;
        setR(isEmpty(d) ? { state: 'empty' } : { state: 'ready', data: d });
      },
      (e: Error) => {
        if (e.name === 'AbortError') return;
        setR({ state: 'error', message: e instanceof ApiFailure ? e.message : 'Нет связи с сервером', stale: last.current });
      },
    );
    return () => ac.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, nonce]);
  const retry = useCallback(() => setNonce((n) => n + 1), []);
  return { r, retry };
}
