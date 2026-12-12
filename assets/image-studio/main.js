// assets/image-studio/main.js — Bytgon Image Studio 2 · arranque: crea la aplicación, registra los módulos y expone el
// punto de entrada que llama la página tras el login (Firebase o Pase de Casa local).
import { App } from './app.js?v=255';
import { toolsModule } from './tools.js?v=255';
import { panelsModule } from './panels.js?v=255';
import { ioModule } from './io.js?v=255';
import { aiModule } from './ai.js?v=255';
import { clipboardModule } from './clipboard.js?v=255';
import { toast } from '../studio-kit/kit.js?v=2550';

window.BytgonImageStudioBoot = async function (apiFn) {
  const app = new App({ apiFn });
  app.use(toolsModule).use(panelsModule).use(ioModule).use(aiModule).use(clipboardModule);
  window.addEventListener('error', (e) => { if (e && e.message && !/ResizeObserver/.test(e.message)) console.error('[ims]', e.message); });
  window.addEventListener('unhandledrejection', (e) => { const m = e && e.reason && (e.reason.message || String(e.reason)); if (m && !/aborted|AbortError/i.test(m)) { console.error('[ims] promesa', m); } });
  try { await app.boot(); } catch (e) { console.error('[ims] arranque', e); toast('El estudio no pudo arrancar: ' + (e.message || e), { kind: 'bad', sticky: true }); }
  return app;
};
