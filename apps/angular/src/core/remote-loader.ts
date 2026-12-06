// Загрузка удалённого модуля Webpack Module Federation во время выполнения (без федерации в сборке Angular).
type Container = { init(shared: unknown): Promise<void> | void; get(module: string): Promise<() => unknown> };
declare const __webpack_init_sharing__: ((scope: string) => Promise<void>) | undefined;
declare const __webpack_share_scopes__: { default: unknown } | undefined;

const loaded = new Map<string, Promise<Container>>();
// Контейнер Module Federation можно инициализировать только один раз и только с одним и тем же общим пространством:
// повторный init с новым объектом падает («already been initialized with a different share scope»).
const ownScope: Record<string, unknown> = {};
const initialized = new Map<string, Promise<void>>();

function loadScript(url: string, scope: string): Promise<Container> {
  let p = loaded.get(url);
  if (!p) {
    p = new Promise<Container>((resolve, reject) => {
      const s = document.createElement('script');
      s.src = url; s.async = true;
      s.onload = () => { const c = (window as unknown as Record<string, Container | undefined>)[scope]; c ? resolve(c) : reject(new Error('container not found')); };
      s.onerror = () => { loaded.delete(url); reject(new Error('remote unavailable')); }; // повторная попытка возможна
      document.head.appendChild(s);
    });
    loaded.set(url, p);
  }
  return p;
}

export async function loadRemoteModule<T>(url: string, scope: string, module: string): Promise<T> {
  const container = await loadScript(url, scope);
  const shared = typeof __webpack_share_scopes__ !== 'undefined' ? __webpack_share_scopes__.default : ownScope;
  if (typeof __webpack_init_sharing__ === 'function') await __webpack_init_sharing__('default');
  let ready = initialized.get(url);
  if (!ready) {
    ready = Promise.resolve(container.init(shared));
    initialized.set(url, ready);
    ready.catch(() => initialized.delete(url)); // неудачную инициализацию можно повторить
  }
  await ready;
  const factory = await container.get(module);
  const m = factory() as { default?: T } & T;
  return (m.default ?? m) as T;
}
