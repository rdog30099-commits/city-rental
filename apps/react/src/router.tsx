// Минимальный клиентский роутер (React Router в этой среде установить нельзя — см. README, раздел «Ограничения»).
import { createContext, useCallback, useContext, useEffect, useState, type MouseEvent, type ReactNode } from 'react';

export type Loc = { path: string; search: URLSearchParams };

const read = (): Loc => ({ path: window.location.pathname.replace(/\/+$/, '') || '/', search: new URLSearchParams(window.location.search) });

const Ctx = createContext<{ loc: Loc; navigate: (to: string, opts?: { replace?: boolean }) => void }>(null as never);

export function Router({ children }: { children: ReactNode }) {
  const [loc, setLoc] = useState<Loc>(read);
  useEffect(() => {
    const on = () => setLoc(read()); // кнопка «назад» браузера
    window.addEventListener('popstate', on);
    return () => window.removeEventListener('popstate', on);
  }, []);
  const navigate = useCallback((to: string, opts: { replace?: boolean } = {}) => {
    if (opts.replace) window.history.replaceState(null, '', to);
    else window.history.pushState(null, '', to);
    setLoc(read());
  }, []);
  return <Ctx.Provider value={{ loc, navigate }}>{children}</Ctx.Provider>;
}

export const useRouter = () => useContext(Ctx);

export function Link({ to, children }: { to: string; children: ReactNode }) {
  const { navigate } = useRouter();
  const onClick = (e: MouseEvent) => {
    if (e.metaKey || e.ctrlKey || e.button !== 0) return;
    e.preventDefault();
    navigate(to);
  };
  return <a href={to} onClick={onClick}>{children}</a>;
}

/** Сопоставление пути с шаблоном '/requests/:id'. */
export function match(pattern: string, path: string): Record<string, string> | null {
  const a = pattern.split('/').filter(Boolean), b = path.split('/').filter(Boolean);
  if (a.length !== b.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < a.length; i++) {
    if (a[i]!.startsWith(':')) params[a[i]!.slice(1)] = decodeURIComponent(b[i]!);
    else if (a[i] !== b[i]) return null;
  }
  return params;
}

/** Фильтры в query string: сохраняются при обновлении страницы. */
export function useQueryState<T extends Record<string, string>>(defaults: T): [T, (patch: Partial<T>) => void] {
  const { loc, navigate } = useRouter();
  const value = { ...defaults } as Record<string, string>;
  for (const k of Object.keys(defaults)) value[k] = loc.search.get(k) ?? defaults[k]!;
  const set = (patch: Partial<T>) => {
    const next = new URLSearchParams(loc.search);
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v as string);
      else next.delete(k);
    }
    navigate(`${loc.path}?${next}`, { replace: true });
  };
  return [value as T, set];
}
