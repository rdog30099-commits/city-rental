// Точка входа Webpack. Module Federation с общим пакетом vue требует асинхронной границы:
// без неё приложение падает с «Shared module is not available for eager consumption», и страница остаётся пустой.
import('./bootstrap').catch((e) => { console.error('Не удалось запустить кабинет смены', e); window.dispatchEvent(new ErrorEvent('error', { error: e, message: String(e?.message ?? e) })); });
