import { APP_BASE_HREF } from '@angular/common';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { provideZoneChangeDetection } from '@angular/core';
import { bootstrapApplication } from '@angular/platform-browser';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { provideEffects } from '@ngrx/effects';
import { provideStore } from '@ngrx/store';
import { AppComponent } from './app.component';
import { errorInterceptor, requestIdInterceptor } from './core/interceptors';
import { routes } from './routes';

// оболочка сервера отдаёт <div id="root">: создаём в ней корневой элемент приложения
const host = document.getElementById('root');
if (host && !document.querySelector('app-root')) host.appendChild(document.createElement('app-root'));

bootstrapApplication(AppComponent, {
  providers: [
    { provide: APP_BASE_HREF, useValue: '/' }, // в оболочке сервера нет <base href>
    provideZoneChangeDetection({ eventCoalescing: true }),
    provideRouter(routes, withComponentInputBinding()),
    provideHttpClient(withInterceptors([requestIdInterceptor, errorInterceptor])),
    provideStore(), // корневой store пуст: feature-store подключает ленивый OpsModule
    provideEffects(),
  ],
}).catch((e) => { console.error(e); window.dispatchEvent(new ErrorEvent('error', { error: e, message: String(e?.message ?? e) })); });
