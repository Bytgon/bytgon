// assets/gestoria/main.js — arranque de Bytgon Gestoría: crea la app, registra las vistas, carga el estado, pinta la concha y enruta
// por hash; atajos (Ctrl+K paleta, N nueva factura, G+letra ir a sección), service worker de avisos, instalación PWA, estado de red.
import Kit, { Shortcuts, inInput, toast, topDialog } from '../studio-kit/kit.js?v=2550';
import App, { t } from './app.js?v=255';
import { registerSW } from './push.js?v=255';
import onboarding from './views/onboarding.js?v=255';
import dashboard from './views/dashboard.js?v=255';
import invoices from './views/invoices.js?v=255';
import expenses from './views/expenses.js?v=255';
import bank from './views/bank.js?v=255';
import ledger from './views/ledger.js?v=255';
import taxes from './views/taxes.js?v=255';
import calendar from './views/calendar.js?v=255';
import legal from './views/legal.js?v=255';
import docs from './views/docs.js?v=255';
import contacts from './views/contacts.js?v=255';
import settings from './views/settings.js?v=255';
window.BytgonGestoriaBoot = async function (apiFn) {
  const app = new App(apiFn); app.registerViews([onboarding, dashboard, invoices, expenses, bank, ledger, taxes, calendar, legal, docs, contacts, settings]);
  try { if (window.BytgonI18n) await Promise.race([window.BytgonI18n.ready, new Promise((r) => setTimeout(r, 4000))]); } catch { /* v255 · sin capa de idiomas: como siempre */ }
  try { await app.bootstrap(); } catch (e) { document.getElementById('geView').innerHTML = `<div class="ge-page"><div class="ge-empty">${Kit.icon('triangle-alert')}<h3>${Kit.esc(t('error'))}</h3><p>${Kit.esc(String(e.message || e))}</p></div></div>`; return; }
  app.renderShell(); window.addEventListener('hashchange', () => app.render()); app.render();
  try { if (window.BytgonI18n) window.BytgonI18n.on(async () => { try { await app.bootstrap(); } catch { /* se queda como estaba */ } app.renderShell(); app.render(); }); } catch { /* v255 · sin capa */ }
  /* paleta de comandos y atajos */
  const views = app.NAV(); for (const v of views) app.commands.add({ id: 'go:' + v.id, title: v.l, icon: v.ic, group: t('app'), run: () => app.go(v.id) });
  app.commands.add([{ id: 'new:invoice', title: t('inv_new'), icon: 'receipt-text', key: 'n', group: t('new'), run: () => app.go('invoices', 'new') }, { id: 'new:quote', title: t('quote_new'), icon: 'file-text', group: t('new'), run: () => app.go('invoices', 'new', null, { kind: 'quote' }) }, { id: 'new:expense', title: t('exp_new'), icon: 'wallet', group: t('new'), run: () => app.go('expenses', 'new') }, { id: 'new:contact', title: t('contact_new'), icon: 'user-plus', group: t('new'), run: () => app.go('contacts', 'new') }, { id: 'bank:import', title: t('bank_import'), icon: 'upload', group: t('new'), run: () => app.go('bank', 'import') }, { id: 'docs:new', title: t('docs_new'), icon: 'file-signature', group: t('new'), run: () => app.go('docs') }, { id: 'cal:custom', title: t('cal_custom_new'), icon: 'calendar-plus', group: t('new'), run: () => app.go('calendar', 'new') }, { id: 'agent', title: t('ask_agent'), icon: 'bot', group: t('help'), run: () => app.askAgent() }, { id: 'theme', title: 'Tema claro / oscuro', icon: 'sun-moon', group: t('help'), run: () => Kit.theme.toggle() }, { id: 'legal:search', title: t('legal_title') + ' · ' + t('search'), icon: 'scale', group: t('app'), run: () => app.go('legal') }]);
  const sc = new Shortcuts({ when: () => !topDialog() }); sc.bind('mod+k', () => app.commands.palette(), { desc: 'Paleta de comandos' }); sc.bind('n', () => { if (!inInput()) app.go('invoices', 'new'); }, { desc: t('inv_new') }); sc.bind('/', () => { if (inInput()) return; const s = document.querySelector('#geTop .ge-search input'); if (s) { s.closest('.ge-search').classList.add('on'); s.focus(); } }, { desc: t('search') }); sc.bind('?', () => { if (!inInput()) sc.sheet(); });
  let gPending = 0; window.addEventListener('keydown', (e) => { if (inInput() || topDialog()) return; if (e.key === 'g') { gPending = Date.now(); return; } if (gPending && Date.now() - gPending < 900) { const map = { h: 'dashboard', i: 'invoices', e: 'expenses', b: 'bank', l: 'ledger', t: 'taxes', c: 'calendar', j: 'legal', d: 'docs', p: 'contacts', s: 'settings' }; if (map[e.key]) { e.preventDefault(); app.go(map[e.key]); } gPending = 0; } });
  /* service worker (push) y PWA */
  if ('serviceWorker' in navigator) { registerSW().catch(() => {}); }
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); window.__gePwaPrompt = e; });
  window.addEventListener('online', () => toast(t('done'), { kind: 'ok', ms: 1500 })); window.addEventListener('offline', () => toast(t('offline'), { kind: 'warn', sticky: false, ms: 4000 }));
  /* refresco suave al volver a la pestaña tras un rato (vencimientos, bandeja) */
  let hidden = 0; document.addEventListener('visibilitychange', async () => { if (document.hidden) hidden = Date.now(); else if (hidden && Date.now() - hidden > 10 * 60 * 1000) { try { await app.bootstrap(); app.renderShell(); app.render(); } catch {} } });
  Kit.installTooltips(document);
};
