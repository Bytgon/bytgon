// assets/files/core.js — v218 · FILES LAB 2: estado, API y utilidades que comparten todas las vistas
// =====================================================================================================================
// Rutas de la página (por `#`, así los enlaces se pueden guardar y abrir en otra pestaña):
//   #/                          el escritorio
//   #/c/<ubicación>/<ruta…>     una carpeta           (#/c/home · #/c/project/assets/generated)
//   #/ver/<ubicación>/<ruta…>   un archivo en la vista previa (encima de su carpeta)
//   #/buscar/<ubicación>/<texto>
//   #/papelera
// =====================================================================================================================
import { icon, esc, fmtBytes, toast } from '/assets/studio-kit/kit.js?v=2550';

export const V = '218';
export const API = '/api/files';

/** El estado de la página. */
export const S = {
  token: null,            // función que da el token del dueño
  roots: [], desk: { pins: null, prefs: {} }, recents: [], used: [], disk: {}, tk: '', caps: {}, trashN: 0, factory: [],
  route: { name: 'desk' },
  cur: null,              // la carpeta abierta: { root, path, entries, more, hidden }
  sel: new Set(),         // nombres seleccionados en la carpeta abierta
  focus: '',              // nombre con el cursor del teclado
  clip: null,             // { kind: 'copy'|'move', items: [{ root, path }] }
  hidden: false,          // enseñar lo que empieza por punto
};
export const bus = new EventTarget();
export const emit = (name, detail) => bus.dispatchEvent(new CustomEvent(name, { detail }));

/* ── API ── */
async function headers(json) { const t = await S.token(); const h = { Authorization: 'Bearer ' + t }; if (json) h['Content-Type'] = 'application/json'; return h; }
export class ApiError extends Error { constructor(j, status) { super((j && j.error) || ('Error ' + status)); this.code = (j && j.code) || 'error'; this.status = status; this.data = j || {}; } }
async function read(r) { let j = null; try { j = await r.json(); } catch { /* no es JSON */ } if (!r.ok || !j || j.ok === false && r.status >= 400) throw new ApiError(j, r.status); return j; }
export async function get(action, params = {}) {
  const q = new URLSearchParams({ action }); for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== false) q.set(k, v === true ? '1' : String(v));
  return read(await fetch(API + '?' + q.toString(), { headers: await headers(false), cache: 'no-store' }));
}
export async function post(action, body = {}) {
  return read(await fetch(API + '?action=' + encodeURIComponent(action), { method: 'POST', headers: await headers(true), body: JSON.stringify({ action, ...body }) }));
}
/** Lo que piden <img>, <video> y las descargas: con el pase de lectura que dio el servidor. */
export function rawUrl(root, path, { dl = false, img = false, see = false } = {}) {
  const q = new URLSearchParams({ action: 'raw', root, path, tk: S.tk }); if (dl) q.set('dl', '1'); if (img) q.set('img', '1'); if (see) q.set('see', '1'); return API + '?' + q.toString();
}
export function thumbUrl(root, path, w = 320, m = 0) { const q = new URLSearchParams({ action: 'thumb', root, path, w: String(w), m: String(m || 0), tk: S.tk }); return API + '?' + q.toString(); }

/* ── rutas ── */
export const join = (...p) => p.map((x) => String(x || '').replace(/^\/+|\/+$/g, '')).filter(Boolean).join('/');
export const parent = (p) => String(p || '').split('/').slice(0, -1).join('/');
export const base = (p) => String(p || '').split('/').pop() || '';
const encPath = (p) => String(p || '').split('/').filter(Boolean).map(encodeURIComponent).join('/');
export const hrefDir = (root, path = '') => '#/c/' + root + (path ? '/' + encPath(path) : '');
export const hrefFile = (root, path) => '#/ver/' + root + '/' + encPath(path);
export const hrefSearch = (root, q) => '#/buscar/' + root + '/' + encodeURIComponent(q);
export function parseHash(h = location.hash) {
  const s = String(h || '').replace(/^#\/?/, ''); const parts = s.split('/'); const head = parts.shift() || '';
  const dec = (x) => { try { return decodeURIComponent(x); } catch { return x; } };
  if (head === 'c' || head === 'ver') { const root = parts.shift() || 'home'; const path = parts.filter(Boolean).map(dec).join('/'); return head === 'c' ? { name: 'dir', root, path } : { name: 'file', root, path }; }
  if (head === 'buscar') { const root = parts.shift() || 'home'; return { name: 'search', root, q: dec(parts.join('/')) }; }
  if (head === 'papelera') return { name: 'trash' };
  return { name: 'desk' };
}
export const go = (hash) => { if (location.hash === hash) emit('route'); else location.hash = hash; };
export const rootName = (id) => (S.roots.find((r) => r.id === id) || { name: id }).name;
export const rootIcon = (id) => (S.roots.find((r) => r.id === id) || { icon: 'folder' }).icon;

/* ── cómo se enseña cada cosa ── */
const TYPE_ICON = { image: 'image', video: 'film', audio: 'music', pdf: 'file-text', text: 'file-text', code: 'file-code', archive: 'archive', font: 'type', model: 'box', doc: 'file-spreadsheet', other: 'file' };
export const TYPE_NAME = { image: 'Imagen', video: 'Vídeo', audio: 'Audio', pdf: 'PDF', text: 'Texto', code: 'Código', archive: 'Comprimido', font: 'Tipo de letra', model: 'Modelo 3D', doc: 'Documento', other: 'Archivo' };
export const typeIcon = (e) => e.k === 'd' ? 'folder' : (TYPE_ICON[e.t] || 'file');
export const typeOfName = (name) => { const x = (String(name).split('.').pop() || '').toLowerCase(); if (!String(name).includes('.')) return 'other';
  if (/^(png|jpe?g|webp|gif|avif|svg|bmp|ico|heic|tiff?)$/.test(x)) return 'image'; if (/^(mp4|webm|mov|m4v|mkv|avi|ogv)$/.test(x)) return 'video'; if (/^(mp3|wav|ogg|m4a|flac|aac|opus|midi?)$/.test(x)) return 'audio';
  if (x === 'pdf') return 'pdf'; if (/^(txt|md|markdown|log|rtf|srt|vtt|csv|tsv)$/.test(x)) return 'text'; if (/^(zip|tar|gz|tgz|bz2|xz|7z|rar)$/.test(x)) return 'archive';
  if (/^(js|mjs|cjs|ts|tsx|jsx|json|html?|css|scss|py|sh|bash|bat|ps1|ya?ml|xml|toml|ini|conf|env|sql|php|rb|go|rs|java|kt|c|h|cpp|hpp|cs|swift|lua|vue|svelte|astro|jsonl)$/.test(x)) return 'code'; return 'other'; };
export const isTexty = (e) => e.t === 'text' || e.t === 'code' || /\.svg$/i.test(e.n || '');
export const hasThumb = (e) => e.k === 'f' && !e.x && (e.t === 'image' || e.t === 'video') && !/\.(svg|ico|heic)$/i.test(e.n);
export const ic = icon;
export function fmtDate(ms) {
  if (!ms) return ''; const d = new Date(ms), now = new Date(); const same = d.toDateString() === now.toDateString();
  const y = new Date(now); y.setDate(now.getDate() - 1);
  const hm = d.toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' });
  if (same) return 'hoy, ' + hm; if (d.toDateString() === y.toDateString()) return 'ayer, ' + hm;
  return d.toLocaleDateString('es', d.getFullYear() === now.getFullYear() ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' });
}
export const fmtSize = (n) => fmtBytes(n).replace('.', ',');
export const metaLine = (e) => e.k === 'd' ? fmtDate(e.m) : [fmtSize(e.s || 0), fmtDate(e.m)].filter(Boolean).join(' · ');
export { esc, toast };

/* ── orden ── */
const col = new Intl.Collator('es', { numeric: true, sensitivity: 'base' });
export function sortEntries(list, sort = 'name', dir = 1) {
  const by = { name: (a, b) => col.compare(a.n, b.n), date: (a, b) => (a.m || 0) - (b.m || 0), size: (a, b) => (a.s || 0) - (b.s || 0), type: (a, b) => col.compare((a.t || '') + '.' + (a.n.split('.').pop() || ''), (b.t || '') + '.' + (b.n.split('.').pop() || '')) }[sort] || ((a, b) => col.compare(a.n, b.n));
  return list.slice().sort((a, b) => (a.k === b.k ? 0 : a.k === 'd' ? -1 : 1) || (by(a, b) * dir) || col.compare(a.n, b.n));
}
/** Los elementos de la carpeta abierta, en el orden en que se ven. */
export function visible() { if (!S.cur) return []; const p = S.desk.prefs || {}; return sortEntries(S.cur.entries, p.sort, p.dir); }
export const entry = (name) => (S.cur ? S.cur.entries.find((e) => e.n === name) : null) || null;
export const selItems = () => (S.cur ? [...S.sel].map((n) => ({ root: S.cur.root, path: join(S.cur.path, n) })) : []);

/* ── preferencias y escritorio (se guardan en el servidor; el aviso de error no interrumpe) ── */
let prefTimer = null;
export function setPrefs(p) { S.desk.prefs = { ...S.desk.prefs, ...p }; clearTimeout(prefTimer); prefTimer = setTimeout(() => { post('desk', { prefs: S.desk.prefs }).catch(() => {}); }, 400); }
export async function savePins(pins) { S.desk.pins = pins; try { const j = await post('desk', { pins }); S.desk.pins = j.desk.pins; } catch (e) { toast('No se pudo guardar tu escritorio: ' + e.message, { kind: 'bad' }); } emit('desk'); }
/** Los fijados que se ven: los del usuario o, si nunca los ha tocado, los de fábrica (lo que existe en esta instalación). */
export const pinsShown = () => (S.desk.pins === null || S.desk.pins === undefined) ? S.factory.map((f, i) => ({ id: 'p_fab' + i, root: f.root, path: f.path, k: 'd', t: f.t })) : S.desk.pins;
export const isPinned = (root, path) => { const walk = (l) => l.some((x) => x.items ? walk(x.items) : (x.root === root && x.path === path)); return walk(pinsShown()); };
