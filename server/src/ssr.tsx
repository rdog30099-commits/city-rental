import { renderToString } from 'react-dom/server';
import { baseCss, formatInZone } from '../../packages/shared/src/index.ts';
import { KitPage, type KitInitial } from '../../apps/react/src/KitPage.tsx';
import { all, one } from './db.ts';
import { getCatalog, getLocationPublic, type Ctx } from './service.ts';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
/** Безопасная сериализация начального состояния внутрь <script>. */
const jsonForScript = (v: unknown) =>
  JSON.stringify(v).split('<').join('\\u003c').split('\u2028').join('\\u2028').split('\u2029').join('\\u2029');

type ShellOpts = { title: string; description?: string; app: 'react' | 'angular' | 'vue' | 'none' | 'ssr-react' | 'ssr-plain'; body: string; initial?: unknown; script?: string };

export function shell(o: ShellOpts): string {
  const nav = `<nav class="global" aria-label="Основная навигация"><a class="brand" href="/">Городской прокат</a><a href="/catalog">Каталог</a><a href="/requests">Мои заявки</a><a href="/ops">Диспетчерская</a><a href="/field">Смена</a><span id="nav-user"></span></nav><div id="update-banner" role="status" hidden>Доступна новая версия. <button id="update-apply" type="button">Обновить</button></div>`;
  const appScript = o.app === 'react' || o.app === 'angular' || o.app === 'vue' ? `${o.app === 'angular' ? '<script type="module" src="/assets/angular/polyfills.js"></script>' : ''}<script type="module" src="/assets/${o.app}/main.js"></script>` : '';
  const ssrScript = o.app === 'ssr-react' ? `<script type="module" src="/assets/react/ssr-hydrate.js"></script>` : '';
  return `<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(o.title)}</title>
<meta name="description" content="${esc(o.description ?? 'Городской прокат оборудования для мероприятий')}">
<link rel="manifest" href="/manifest.webmanifest"><meta name="theme-color" content="#14213d"><link rel="icon" href="/icon.svg">
<style>${baseCss}</style></head><body>${nav}
<div id="app-root">${o.body}</div>
${o.initial !== undefined ? `<script>window.__INITIAL__=${jsonForScript(o.initial)}</script>` : ''}
${o.script ? `<script>${o.script}</script>` : ''}
${appScript ? `<script>${DIAG_SCRIPT}</script>` : ''}
${appScript}${ssrScript}
<noscript></noscript>
<script>${NAV_SCRIPT}</script>
</body></html>`;
}

/** Показывает ошибку запуска кабинета прямо на странице: иначе при сбое остаётся пустой экран. */
const DIAG_SCRIPT = `(function(){function show(t){var h=document.getElementById('root');if(!h)return;var b=document.getElementById('fatal');if(!b){b=document.createElement('pre');b.id='fatal';b.className='fatal';h.parentNode.insertBefore(b,h)}b.textContent+=t+'\\n'}
window.addEventListener('error',function(e){var t=e.target;if(t&&t.tagName==='SCRIPT')show('Не загрузился скрипт: '+t.src);else show('Ошибка: '+(e.message||e.error))},true);
window.addEventListener('unhandledrejection',function(e){show('Ошибка: '+((e.reason&&e.reason.message)||e.reason))});
if(location.search.indexOf('diag')>=0){var ce=console.error,n=0;console.error=function(){try{if(n++<8)show('console.error: '+[].slice.call(arguments).map(function(a){return a&&a.stack?a.stack.split('\\n').slice(0,4).join(' | '):String(a)}).join(' '))}catch(x){}ce.apply(console,arguments)}}})();`;

const NAV_SCRIPT = `(function(){
var K='rental.session.v1',M='rental.sessions.v2',u=document.getElementById('nav-user');
var p=location.pathname,best=null;document.querySelectorAll('nav.global a:not(.brand)').forEach(function(a){var h=a.getAttribute('href');if(h!=='/'&&(p===h||p.indexOf(h+'/')===0)&&(!best||h.length>best.getAttribute('href').length))best=a});if(best)best.setAttribute('aria-current','page');
function has(x){return p===x||p.indexOf(x+'/')===0}
var R=has('/catalog')||has('/requests')?'organizer':has('/ops')?'dispatcher':has('/field')?'staff':null;
function js(k){try{return JSON.parse(localStorage.getItem(k)||'null')}catch(e){return null}}
function cur(){var last=js(K),m=js(M)||{};if(!R)return last;return m[R]||(last&&last.user&&last.user.role===R?last:null)}
function render(){if(!u)return;u.textContent='';try{var s=cur();if(!s)return;u.appendChild(document.createTextNode(s.user.name+' '));var b=document.createElement('button');b.type='button';b.textContent='Выйти (все кабинеты)';b.onclick=function(){
var m=js(M)||{},toks=[s.token];Object.keys(m).forEach(function(r){if(m[r]&&m[r].token&&toks.indexOf(m[r].token)<0)toks.push(m[r].token)});
Promise.all(toks.map(function(t){return fetch('/api/v1/auth/logout',{method:'POST',headers:{authorization:'Bearer '+t}}).catch(function(){})})).then(function(){localStorage.removeItem(K);localStorage.removeItem(M);try{sessionStorage.removeItem('rental.draft.v1')}catch(e){}location.href='/'})};u.appendChild(b)}catch(e){}}
render();window.addEventListener('rental:session',render);window.addEventListener('storage',function(e){if(e.key===K||e.key===M)render()});
if('serviceWorker' in navigator){navigator.serviceWorker.register('/sw.js',{scope:'/'}).then(function(reg){
var banner=document.getElementById('update-banner');
function offer(w){banner.hidden=false;document.getElementById('update-apply').onclick=function(){w.postMessage('SKIP_WAITING')}}
if(reg.waiting&&navigator.serviceWorker.controller)offer(reg.waiting);
reg.addEventListener('updatefound',function(){var w=reg.installing;w&&w.addEventListener('statechange',function(){if(w.state==='installed'&&navigator.serviceWorker.controller)offer(w)})});
var reloaded=false;navigator.serviceWorker.addEventListener('controllerchange',function(){if(reloaded)return;reloaded=true;location.reload()});
}).catch(function(){})}
})();`;

const notFound = (what: string) => ({ status: 404, html: shell({ title: 'Не найдено', app: 'none', body: `<main><h1>404</h1><p>${esc(what)} не найден(а).</p></main>` }) });

/** /catalog/:id — SSR на React: название комплекта, площадка, доступность на интервал. */
export function renderKitPage(ctx: Ctx, id: string, q: URLSearchParams): { status: number; html: string } {
  const type = one<{ id: string; name: string }>(ctx.db, 'SELECT id, name FROM equipment_types WHERE id = ?', id);
  if (!type) return notFound('Комплект');
  const locs = all<{ id: string; name: string; time_zone: string }>(ctx.db, 'SELECT l.id, l.name, l.time_zone FROM locations l JOIN stock s ON s.location_id = l.id WHERE s.equipment_type_id = ? ORDER BY l.id', id);
  const wanted = q.get('location');
  const loc = locs.find((l) => l.id === wanted) ?? (wanted ? undefined : locs[0]);
  if (!loc) return notFound('Площадка');
  // интервал по умолчанию — завтра на 8 часов, по времени сервера
  const startD = new Date(ctx.now().getTime() + 86_400_000);
  startD.setUTCMinutes(0, 0, 0);
  const start = q.get('start') ?? startD.toISOString();
  const end = q.get('end') ?? new Date(Date.parse(start) + 8 * 3_600_000).toISOString();
  const cat = getCatalog(ctx, { locationId: loc.id, start, end });
  if (cat.status !== 200) return { status: 422, html: shell({ title: 'Некорректный интервал', app: 'none', body: '<main><h1>Некорректный интервал</h1></main>' }) };
  const item = (cat.body as { items: { equipmentTypeId: string; total: number; available: number }[] }).items.find((i) => i.equipmentTypeId === id)!;
  const kit: KitInitial = {
    id, name: type.name, locationId: loc.id, locationName: loc.name, timeZone: loc.time_zone, start, end,
    startLabel: formatInZone(start, loc.time_zone), endLabel: formatInZone(end, loc.time_zone), total: item.total, available: item.available,
  };
  const body = `<div id="kit-root">${renderToString(<KitPage kit={kit} />)}</div>`;
  return {
    status: 200,
    html: shell({ title: `${kit.name} — ${kit.locationName}`, description: `${kit.name} на площадке «${kit.locationName}»: доступно ${kit.available} из ${kit.total} на выбранный интервал.`, app: 'ssr-react', body, initial: kit }),
  };
}

/** /ops/locations/:slug — публичная карточка пункта (серверный HTML, часы работы). */
export function renderLocationPage(ctx: Ctx, slug: string): { status: number; html: string } {
  const l = getLocationPublic(ctx, slug);
  if (!l) return notFound('Пункт');
  const body = `<main><h1>${esc(l.name)}</h1><p>Часы работы: <strong>${esc(l.hours)}</strong></p><p>Часовой пояс: ${esc(l.time_zone)}</p>
<button id="toggle-rules" type="button" aria-expanded="false">Показать правила</button><p id="rules" hidden>${esc(l.rules)}</p></main>`;
  const script = `document.getElementById('toggle-rules').addEventListener('click',function(){var r=document.getElementById('rules');r.hidden=!r.hidden;this.setAttribute('aria-expanded',String(!r.hidden));this.textContent=r.hidden?'Показать правила':'Скрыть правила'})`;
  return { status: 200, html: shell({ title: `Пункт выдачи «${l.name}»`, description: `Часы работы и правила пункта «${l.name}».`, app: 'none', body, script }) };
}

/** /field/guide/:slug — публичная инструкция пункта и правила возврата. */
export function renderGuidePage(ctx: Ctx, slug: string): { status: number; html: string } {
  const l = getLocationPublic(ctx, slug);
  if (!l) return notFound('Инструкция');
  const body = `<main><h1>Инструкция: ${esc(l.name)}</h1><ol><li>Откройте задание смены и отсканируйте QR-код заявки.</li><li>Проверьте каждую позицию и её состояние.</li><li>Подтвердите выдачу — без сети операция сохранится в очереди.</li></ol>
<h2>Правила возврата</h2><p id="return-rules">${esc(l.rules)}</p><button id="mark-read" type="button">Прочитано</button><p id="read-state" aria-live="polite"></p></main>`;
  const script = `document.getElementById('mark-read').addEventListener('click',function(){document.getElementById('read-state').textContent='Отмечено как прочитанное'})`;
  return { status: 200, html: shell({ title: `Инструкция пункта «${l.name}»`, description: `Как выдавать комплекты и правила возврата на пункте «${l.name}».`, app: 'none', body, script }) };
}
