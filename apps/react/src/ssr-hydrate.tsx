import { hydrateRoot } from 'react-dom/client';
import { KitPage, type KitInitial } from './KitPage.tsx';

declare global { interface Window { __INITIAL__: KitInitial } }
// Те же данные, что использовал сервер: разметка совпадает, гидратация проходит без предупреждений.
hydrateRoot(document.getElementById('kit-root')!, <KitPage kit={window.__INITIAL__} />);
