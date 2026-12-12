// views/startup.js — «Puesta en marcha»: (1) los trámites OFICIALES para empezar la actividad en el país (del pack, con enlace a la
// web oficial y marca «verificar» cuando la norma puede cambiar) y (2) lo que falta para dejar lista la Gestoría (identificador,
// dirección, IBAN, avisos, primera factura, banco). Se usa como tarjeta en Inicio y como hoja desde el Calendario.
import { el, icon, esc, t } from '../app.js?v=255';
import { enablePush, pushState } from '../push.js?v=255';
export const hiddenKey = (app) => 'ge_su_hide_' + (app.entity ? app.entity.id : '');
export const isHidden = (app) => { try { return localStorage.getItem(hiddenKey(app)) === '1'; } catch { return false; } };
export const setHidden = (app, on) => { try { if (on) localStorage.setItem(hiddenKey(app), '1'); else localStorage.removeItem(hiddenKey(app)); } catch {} };
/** pasos de configuración de la app, deducidos del estado real */
export async function appSteps(app, counts = null) { const e = app.entity || {}; const a = e.address || {}; const dev = await pushState(); const steps = [
  { id: 'taxid', title: t('su_app_taxid'), done: !!e.tax_id, go: () => app.go('settings', 'entity') },
  { id: 'address', title: t('su_app_address'), done: !!(a.street && a.city), go: () => app.go('settings', 'entity') },
  { id: 'iban', title: t('su_app_iban'), done: !!e.iban, go: () => app.go('settings', 'entity') },
  { id: 'push', title: t('su_app_push'), done: dev === 'on', hide: dev === 'unsupported', run: () => enablePush(app) }];
  if (counts) { steps.push({ id: 'invoice', title: t('su_app_invoice'), done: (counts.invoices || 0) + (counts.drafts || 0) > 0, go: () => app.go('invoices', 'new') }); steps.push({ id: 'bank', title: t('su_app_bank'), done: (counts.bank_accounts || 0) > 0 || (counts.bank_new || 0) > 0, go: () => app.go('bank') }); }
  return steps.filter((s) => !s.hide); }
/** construye la lista; onChange se llama tras marcar un paso para que quien la aloja se repinte */
export async function startupBody(app, { counts = null, onChange = null, compact = false } = {}) {
  const r = await app.apiQuiet('startup_list', {}); const official = r.ok ? r.steps : []; const cfg = await appSteps(app, counts);
  const total = official.length + cfg.length; const done = official.filter((s) => s.done).length + cfg.filter((s) => s.done).length;
  const wrap = el(`<div class="ge-su ${compact && done > 0 && done < total ? 'compact' : ''}"></div>`);
  const bar = el(`<div><div class="row between" style="font-size:12px;color:var(--muted)"><span>${esc(t('su_progress', { done, total }))}</span>${r.ok && r.days_to_start > 0 ? `<span class="sk-pill blue">${esc(t('su_days_left', { n: r.days_to_start }))}</span>` : ''}</div><div class="ge-su-bar"><i style="width:${total ? Math.round((100 * done) / total) : 0}%"></i></div></div>`); wrap.append(bar);
  if (official.length) { wrap.append(el(`<h4 class="${official.every((x) => x.done) ? 'alldone' : ''}">${esc(t('su_official'))}</h4>`)); for (const s of official) { const row = el(`<div class="st ${s.done ? 'done' : ''}"><button class="ck" type="button" role="checkbox" aria-checked="${s.done}" aria-label="${esc(s.title)}">${icon('check')}</button><div style="min-width:0"><div class="tt"></div><div class="wh"></div><div class="nt"></div></div><div class="acts"></div></div>`); row.querySelector('.tt').textContent = s.title; row.querySelector('.wh').innerHTML = `${icon('clock')} ${esc(s.when || '')}${s.verify ? ` <span class="sk-pill warn" title="${esc(t('tax_verify'))}">${esc(t('su_verify'))}</span>` : ''}`; row.querySelector('.nt').textContent = s.notes || ''; if (!s.notes) row.querySelector('.nt').remove(); if (!s.when) row.querySelector('.wh').remove(); const acts = row.querySelector('.acts'); if (s.link) acts.append(app.btn(t('su_open'), { icon: 'external-link', sm: true, ghost: true, onClick: () => window.open(s.link, '_blank', 'noopener') })); if (s.internal) acts.append(app.btn(t('su_go'), { icon: 'chevron-right', sm: true, ghost: true, onClick: () => { location.hash = s.internal; } })); row.querySelector('.ck').onclick = async () => { const x = await app.apiQuiet('startup_set', { id: s.id, done: !s.done }); if (x.ok && onChange) onChange(); }; wrap.append(row); }
    if (r.generic) wrap.append(app.hint(t('su_generic'), { icon: 'info' })); }
  wrap.append(el(`<h4 class="${cfg.every((x) => x.done) ? 'alldone' : ''}">${esc(t('su_app'))}</h4>`)); for (const s of cfg) { const row = el(`<div class="st ${s.done ? 'done' : ''}"><span class="ck" aria-hidden="true">${icon('check')}</span><div style="min-width:0"><div class="tt"></div></div><div class="acts"></div></div>`); row.querySelector('.tt').textContent = s.title; if (!s.done) row.querySelector('.acts').append(app.btn(t('su_go'), { icon: 'chevron-right', sm: true, onClick: async () => { if (s.run) { const ok = await s.run(); if (ok && onChange) onChange(); } else s.go(); } })); wrap.append(row); }
  if (wrap.classList.contains('compact')) { const more = app.btn(t('su_show_done', { n: done }), { sm: true, ghost: true, icon: 'chevron-down', cls: 'more', onClick: () => { const on = wrap.classList.toggle('show-done'); more.querySelector('span').textContent = on ? t('su_hide_done') : t('su_show_done', { n: done }); } }); wrap.append(more); }
  return { node: wrap, done, total, pending: total - done, ok: r.ok };
}
/** tarjeta para Inicio (null si está oculta) */
export async function startupCard(app, { counts = null } = {}) {
  if (isHidden(app)) return null; const holder = el('<div></div>');
  const draw = async () => { const b = await startupBody(app, { counts, onChange: draw, compact: true }); holder.innerHTML = ''; const hide = app.btn(t('su_hide'), { sm: true, ghost: true, icon: 'eye-off', onClick: () => { setHidden(app, true); holder.remove(); app.toast(t('su_show') + ': ' + t('nav_calendar')); } }); const card = app.card({ title: t('su_title'), icon: 'rocket', tools: [hide], body: [b.node, ...(b.pending === 0 ? [app.hint(t('su_all_done'), { kind: 'good', icon: 'check' })] : [])] }); holder.append(card); };
  await draw(); return holder;
}
/** hoja desde el Calendario */
export async function startupSheet(app) { let api = null; const holder = el('<div></div>'); const draw = async () => { const b = await startupBody(app, { onChange: draw }); holder.innerHTML = ''; holder.append(b.node); }; await draw(); setHidden(app, false); return app.sheet({ title: t('su_title'), sub: app.entity ? app.entity.name : '', body: holder, width: 640, buttons: [{ label: t('close'), value: null }], onOpen: (a) => { api = a; } }); }
export default { startupCard, startupSheet, startupBody, appSteps, isHidden, setHidden };
