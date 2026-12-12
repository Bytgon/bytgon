// assets/nexus/core.js — Bytgon Nexus · Proveedores 3 (v209) · estado, servidor, puente con el panel y utilidades comunes.
// Todo lo que se pinta sale del servidor (/api/nexus?action=state): aquí no hay listas de proveedores escritas a mano ni claves.
import { $, el, esc, icon, toast, store, copyText } from '/assets/studio-kit/kit.js?v=2550';

export const BUILD = '209.0';
export const VIEWS = [
  { id: 'inicio', l: 'Inicio', ic: 'home' },
  { id: 'cuentas', l: 'Cuentas', ic: 'user-round' },
  { id: 'proveedores', l: 'Proveedores', s: 'Claves', ic: 'key-round' },
  { id: 'modelos', l: 'Modelos', ic: 'cpu' },
  { id: 'medios', l: 'Medios', ic: 'clapperboard' },   /* v209 · por dónde sale cada cosa y de qué bolsillo */
  { id: 'enrutado', l: 'Enrutado', s: 'Rutas', ic: 'route' },   /* v209 · con ocho pestañas, en el teléfono el rótulo corto */
  { id: 'uso', l: 'Uso', s: 'Gasto', ic: 'chart-column' },
  { id: 'salud', l: 'Salud', ic: 'stethoscope' },
];
export const app = {
  build: BUILD, api: null, call: null, fetch: null, user: null, data: null, loadError: null, stale: false,
  view: 'inicio', sub: '', embed: false, host: null,
  pf: { q: '', show: 'all', open: null }, mf: { provider: '', q: '', cap: '' }, models: {}, modelsErr: {},
  usage: { days: store.get('pv_usage_days', 30), stats: null, plan: null, loading: false }, health: { running: false, deep: false }, grid: null,
  routing: null, routingDirty: false, council: null, failover: null, failoverDirty: false, router: null,
  hooks: { render: () => {}, go: () => {} },
};
export const render = () => app.hooks.render();
export const go = (view, sub = '') => app.hooks.go(view, sub);

/* ───── formato ───── */
export const money = (n) => (n == null || !isFinite(n) ? '—' : n === 0 ? '0 $' : n < 0.01 ? '<0,01 $' : Number(n).toFixed(n < 1 ? 3 : 2).replace('.', ',') + ' $');
export const tok = (n) => { n = Number(n) || 0; return n >= 1e9 ? (n / 1e9).toFixed(1).replace('.', ',') + ' B' : n >= 1e6 ? (n / 1e6).toFixed(n >= 1e7 ? 0 : 1).replace('.', ',') + ' M' : n >= 1e3 ? Math.round(n / 1e3) + ' K' : String(Math.round(n)); };
export const dur = (ms) => { if (ms == null || !isFinite(ms)) return '—'; if (ms < 1000) return Math.round(ms) + ' ms'; const s = ms / 1000; return s < 10 ? s.toFixed(1).replace('.', ',') + ' s' : Math.round(s) + ' s'; };
export function ago(v) { const t = typeof v === 'number' ? v : Date.parse(v); if (!isFinite(t)) return ''; const d = Date.now() - t, a = Math.abs(d); const txt = a < 45e3 ? 'ahora' : a < 90 * 60e3 ? Math.round(a / 60e3) + ' min' : a < 36 * 3600e3 ? Math.round(a / 3600e3) + ' h' : Math.round(a / 86400e3) + ' d'; return txt === 'ahora' ? txt : (d >= 0 ? 'hace ' + txt : 'en ' + txt); }
export const when = (v) => { const t = typeof v === 'number' ? v : Date.parse(v); if (!isFinite(t)) return '—'; try { return new Date(t).toLocaleString('es', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); } catch { return new Date(t).toISOString().slice(0, 16).replace('T', ' '); } };
export const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many);

/* ───── marcas ───── */
export function brand(id, size = 22) { const B = window.BytgonBrands; if (!B) return `<span class="bb bb-x" style="width:${size}px;height:${size}px"></span>`; return B.icon(B.of(id) || { label: String(id || '?'), color: '#64748b', icon: '' }, size); }
export function brandOfModel(model, provider, size = 18) { const B = window.BytgonBrands; if (!B) return ''; const b = B.ofModel(model, provider); return b ? B.icon(b, size) : brand(provider, size); }

/* ───── datos ───── */
export const prov = (id) => (app.data ? app.data.providers.find((p) => p.id === id) : null) || null;
export const provLabel = (id) => (prov(id) || {}).label || (window.BytgonBrands && window.BytgonBrands.label(id)) || String(id || '—');
export const connected = () => (app.data ? app.data.providers.filter((p) => p.configured && !p.url_in_model) : []);
export async function load({ quiet = false } = {}) {
  const r = await app.api('state');
  if (!r.ok) { if (!quiet || !app.data) { app.loadError = r.error || 'No se pudo cargar'; app.stale = !!r.stale; } return false; }
  app.data = r; app.loadError = null; app.stale = false;
  if (!app.routingDirty) { app.routing = structuredClone(r.routing || { agents: {}, council: { members: [], chair: null, mode: 'synthesis', enabled: false } }); }
  if (!app.failoverDirty) app.failover = structuredClone(r.failover || { enabled: false, chain: [], on: { limit: true, auth: true, down: true } });
  return true;
}
/** Ejecuta una orden de /api/nexus y avisa del resultado. Devuelve la respuesta o null si falló. */
export async function act(action, body, okMsg) {
  const r = await app.api(action, body || {});
  if (!r.ok) { toast(r.error || 'No se pudo', { kind: 'bad', ms: 7000 }); return null; }
  if (okMsg) toast(okMsg, { kind: 'ok' });
  return r;
}
/** Modelos vivos de un proveedor (con la credencial del servidor). Cachea por sesión; `fresh` fuerza. */
export async function loadModels(id, { fresh = false } = {}) {
  if (!id) return [];
  if (!fresh && app.models[id]) return app.models[id];
  const r = await app.api('models&provider=' + encodeURIComponent(id) + (fresh ? '&fresh=1' : ''));
  if (r.ok) { app.models[id] = r.models || []; app.modelsErr[id] = r.note || null; }
  else { app.models[id] = app.models[id] || []; app.modelsErr[id] = r.error || 'No se pudo leer la lista'; }
  return app.models[id];
}

/* ───── puente con el panel (cuando la suite va dentro de la ventana «Proveedores» de admin.html) ───── */
app.embed = window.parent !== window && /[?&]embed=1/.test(location.search);
if (app.embed) document.documentElement.classList.add('pv-hostclose');
/* v209 · la suite también vive en su PROPIA ventana (/nexus.html, como las demás suites). Ahí no hay panel alrededor, pero si hay un
   panel de Bytgon abierto en otra pestaña se hablan por un canal del mismo origen: poner un modelo en el chat, favoritos, avisos. */
let chan = null; try { if (!app.embed && 'BroadcastChannel' in window) chan = new BroadcastChannel('bytgon-nexus'); } catch {}
app.panelSeen = 0;
/** Enviar al panel. Devuelve true si hay un panel que lo va a recibir (el marco que nos contiene, o uno visto hace poco por el canal). */
export function post(msg) {
  if (app.embed) { try { window.parent.postMessage({ source: 'bytgon-nexus', ...msg }, location.origin); return true; } catch { return false; } }
  if (!chan) return false;
  try { chan.postMessage({ source: 'bytgon-nexus', ...msg }); } catch { return false; }
  return msg.type === 'hello' || Date.now() - app.panelSeen < 90000;
}
function fromPanel(d) {
  if (!d || d.source !== 'bytgon-panel') return;
  if (d.type === 'host') { app.host = d; if (!app.embed) app.panelSeen = Date.now(); document.documentElement.classList.toggle('pv-hostclose', app.embed && d.ownClose !== false); render(); }
  else if (d.type === 'goto' && d.tab && app.embed) go(String(d.tab), String(d.sub || ''));
}
window.addEventListener('message', (e) => { if (e.origin === location.origin) fromPanel(e.data); });
if (chan) { chan.onmessage = (e) => fromPanel(e.data); setInterval(() => { if (!document.hidden) post({ type: 'hello' }); }, 45000); }
/** Poner un proveedor y un modelo en el chat del panel. Fuera del panel, se copia el identificador. */
export async function useInChat(provider, model) {
  if (post({ type: 'use', provider, model: model || '' })) { toast(`El chat usará ${provLabel(provider)}${model ? ' · ' + model : ''}`, { kind: 'ok' }); if (app.host) { app.host.provider = provider; if (model) app.host.model = model; } render(); return true; }
  await copyText(model || provider); toast('No veo ningún panel de Bytgon abierto en otra pestaña. Ábrelo y elige ' + provLabel(provider) + (model ? ' · ' + model : '') + ' en el selector del chat (identificador copiado).', { ms: 7000 }); return false;
}
/** Enviar una petición al agente por el chat del panel (cierra la ventana de Proveedores). */
export async function askAgent(text) { if (post({ type: 'chat', text })) { if (!app.embed) toast('Enviado al chat del panel de Bytgon que tienes abierto.', { kind: 'ok' }); return true; } await copyText(text); toast('Petición copiada: pégala en el chat de Bytgon.', { ms: 6000 }); return false; }
export const changed = (what) => post({ type: 'changed', what });
export const isFav = (provider, id) => !!(app.host && app.host.favs && (app.host.favs[provider] || []).includes(id));
export function toggleFav(provider, id) { if (!post({ type: 'fav', provider, id }) || !app.host) { toast('Los favoritos del selector se guardan desde el panel de Bytgon: ábrelo en otra pestaña.'); return; } const f = (app.host.favs = app.host.favs || {}); const cur = f[provider] || []; f[provider] = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]; render(); }

/* ───── piezas de interfaz ───── */
export const chip = (text, kind = '', ic = '') => `<span class="pv-chip ${kind}">${ic ? icon(ic) : ''}${esc(text)}</span>`;
export const empty = (ic, text, extra = '') => `<div class="pv-empty">${icon(ic)}<div>${text}</div>${extra}</div>`;
export const skeleton = (n = 3) => Array.from({ length: n }, () => '<div class="pv-skel"></div>').join('');
export const ext = (href, text, ic = 'external-link') => `<a class="pv-link" href="${esc(href)}" target="_blank" rel="noopener noreferrer">${esc(text)} ${icon(ic)}</a>`;
/** Opciones <option> de proveedores con credencial (primero) y sin ella. `only` filtra por id. */
export function providerOptions(sel = '', { blank = '— proveedor —', extra = [], onlyReady = false } = {}) {
  const ps = (app.data ? app.data.providers : []).filter((p) => !p.url_in_model);
  const on = ps.filter((p) => p.configured), off = onlyReady ? [] : ps.filter((p) => !p.configured);
  const opt = (id, label, dis = '') => `<option value="${esc(id)}" ${id === sel ? 'selected' : ''}>${esc(label)}${dis}</option>`;
  let known = new Set(ps.map((p) => p.id)); let h = blank ? `<option value="">${esc(blank)}</option>` : '';
  h += on.map((p) => opt(p.id, p.label)).join('');
  if (off.length) h += `<optgroup label="Sin conectar">${off.map((p) => opt(p.id, p.label)).join('')}</optgroup>`;
  for (const x of extra) { if (!known.has(x.id)) { h += opt(x.id, x.label); known.add(x.id); } }
  if (sel && !known.has(sel)) h += opt(sel, sel + ' (no disponible)');
  return h;
}
export function statusOf(p) {
  if (!p) return { kind: '', text: '—' };
  if (!p.configured) return { kind: '', text: p.account ? 'Sin conectar' : 'Sin key' };
  const h = p.health;
  if (h && h.ok === false && !h.skipped) return { kind: 'bad', text: 'No responde' };
  const bad = (p.keys || []).length && p.keys.every((k) => k.last_ok === false);
  if (bad) return { kind: 'bad', text: 'Key rechazada' };
  if (h && h.ok) return { kind: 'ok', text: 'Responde · ' + dur(h.ms) };
  return { kind: 'ok', text: p.account ? 'Conectada' : 'Conectado' };
}
/* ───── órdenes (data-act) y refresco: las vistas se registran aquí; app.js las despacha con un único oyente ───── */
export const ACTS = {};
export const on = (name, fn) => { ACTS[name] = fn; };
export async function keysCall(action, body) { const r = await app.call('/api/admin-keys?action=' + action, body); if (!r.ok) { toast(r.error || 'No se pudo', { kind: 'bad', ms: 7000 }); return null; } return r; }
export async function refresh(what) { await load({ quiet: true }); render(); if (what) changed(what); }
export { $, el, esc, icon, toast, store, copyText };
