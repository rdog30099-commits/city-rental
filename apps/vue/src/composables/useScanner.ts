// Ввод кода: QR-сканирование (BarcodeDetector / нативный мост Capacitor) или вручную.
import { onBeforeUnmount, ref } from 'vue';

export type ScanState = 'idle' | 'scanning' | 'denied' | 'unsupported';

export function useScanner(onCode: (code: string) => void) {
  const state = ref<ScanState>('idle');
  let stream: MediaStream | null = null;
  let stop = false;
  const video = ref<HTMLVideoElement | null>(null);

  async function viaNative(): Promise<boolean> {
    const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
    if (!cap?.isNativePlatform?.()) return false;
    try {
      // @capacitor-mlkit/barcode-scanning подключается только в Android-сборке
      // имя в переменной: сборщики (Vite, Webpack) не пытаются разрешить необязательный пакет заранее
      const pkg = '@capacitor-mlkit/barcode-scanning';
      const mod = await import(/* webpackIgnore: true */ /* @vite-ignore */ pkg).catch(() => null) as { BarcodeScanner?: { requestPermissions(): Promise<{ camera: string }>; scan(): Promise<{ barcodes: { rawValue: string }[] }> } } | null;
      if (!mod?.BarcodeScanner) return false;
      const perm = await mod.BarcodeScanner.requestPermissions();
      if (perm.camera !== 'granted' && perm.camera !== 'limited') { state.value = 'denied'; return true; }
      const r = await mod.BarcodeScanner.scan();
      if (r.barcodes[0]) onCode(r.barcodes[0].rawValue);
      return true;
    } catch { state.value = 'denied'; return true; }
  }

  async function start() {
    stop = false;
    if (await viaNative()) return;
    const Detector = (window as unknown as { BarcodeDetector?: new (o: { formats: string[] }) => { detect(v: HTMLVideoElement): Promise<{ rawValue: string }[]> } }).BarcodeDetector;
    if (!Detector || !navigator.mediaDevices?.getUserMedia) { state.value = 'unsupported'; return; }
    try { stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } }); }
    catch { state.value = 'denied'; return; } // отказ в разрешении: остаётся ручной ввод
    state.value = 'scanning';
    const v = video.value; if (!v) return;
    v.srcObject = stream; await v.play();
    const det = new Detector({ formats: ['qr_code'] });
    const tick = async () => {
      if (stop) return;
      try { const r = await det.detect(v); if (r[0]) { onCode(r[0].rawValue); halt(); return; } } catch { /* кадр не распознан */ }
      requestAnimationFrame(tick);
    };
    void tick();
  }
  function halt() { stop = true; stream?.getTracks().forEach((t) => t.stop()); stream = null; if (state.value === 'scanning') state.value = 'idle'; }
  onBeforeUnmount(halt); // освобождаем камеру при уходе с экрана
  return { state, video, start, halt };
}
