// Android-оболочка кабинета смены (Capacitor). Сборка и запуск — см. docs/ANDROID.md. Не собиралась в среде разработки.
import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'kz.rental.field',
  appName: 'Прокат: смена',
  webDir: '../../dist/assets/vue',
  server: {
    // WebView открывает развёрнутый сервер: тот же origin, что и в браузере (cookie/service worker/API без CORS)
    url: process.env.CAP_SERVER_URL ?? 'https://10.0.2.2:8443/field/tasks', // 10.0.2.2 — хост-машина из эмулятора Android
    cleartext: false,
    allowNavigation: ['10.0.2.2'],
  },
  android: { allowMixedContent: false },
  plugins: { BarcodeScanning: {} },
};
export default config;
