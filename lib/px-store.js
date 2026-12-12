// lib/px-store.js — v226 · PIXEL LAB 2: dónde viven los dibujos (en el servidor, para que te sigan a cualquier aparato)
// ============================================================================
//   data/pixel/index.json              { v:1, active:'<id>'|null, decided:bool, items:[{ id, name, w, h, frames, p, d, createdAt, updatedAt }] }
//                                      (p y d = la paleta y el primer fotograma: lo justo para pintar la miniatura sin abrir el dibujo;
//                                       decided = el dueño ya eligió mascota alguna vez, aunque fuera «ninguna»)
//   data/pixel/sprites/<id>.json       el dibujo (formato 2 de assets/pixel/core.js)
//   data/pixel/versions/<id>/<ts>.json sus últimas versiones (hasta 12; una cada dos minutos como mucho)
//   data/pixel/trash/<id>.json         lo borrado (se puede devolver; se conservan los 30 últimos)
// Son datos del dueño: no viajan en semillas ni en actualizaciones. Todo se valida con el mismo núcleo que usa la página.
// ============================================================================
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import * as C from '../assets/pixel/core.js';

export const PX_STORE_BUILD = '226.0';
const ROOT = () => process.env.BYTGON_PROJECT_ROOT || process.cwd();
const DIR = () => path.join(ROOT(), 'data', 'pixel');
const ID_RE = /^px_[a-z0-9]{8,14}$/;
export const MAX_SPRITES = 200, MAX_BYTES = 700 * 1024, KEEP_VERSIONS = 12, KEEP_TRASH = 30;
const err = (message, status = 400, code = 'bad') => Object.assign(new Error(message), { status, code });

function readJson(file, fallback) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } }
function writeJson(file, obj) { fs.mkdirSync(path.dirname(file), { recursive: true }); const tmp = file + '.' + process.pid + '.' + Date.now().toString(36) + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(obj)); fs.renameSync(tmp, file); }
const spriteFile = (id) => path.join(DIR(), 'sprites', id + '.json');
const newId = () => 'px_' + crypto.randomBytes(8).toString('hex').slice(0, 11);
function index() { const ix = readJson(path.join(DIR(), 'index.json'), null); return (ix && Array.isArray(ix.items)) ? { v: 1, active: ix.active || null, decided: ix.decided === true, items: ix.items.filter((x) => x && ID_RE.test(x.id)) } : { v: 1, active: null, decided: false, items: [] }; }
function saveIndex(ix) { writeJson(path.join(DIR(), 'index.json'), ix); }
const brief = (j, extra = {}) => ({ id: j.id, name: j.name, w: j.w, h: j.h, frames: j.frames.length, p: j.palette, d: j.frames[0].d, ...extra });
/** Lo que llega → dibujo limpio en formato 2 (o lanza con el motivo). Acepta también el formato del Pixel Lab de antes. */
function clean(obj, id, name) {
  const why = C.problem(obj); if (why) throw err('Ese dibujo no vale: ' + why + '.', 400, 'invalid');
  const doc = C.fromJSON(obj); doc.id = id; if (name != null) doc.name = String(name).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 60) || 'Mi dibujo';
  const j = C.toJSON(doc); if (JSON.stringify(j).length > MAX_BYTES) throw err('El dibujo es demasiado grande.', 413, 'too-big');
  return j;
}
function needId(id) { if (!ID_RE.test(String(id || ''))) throw err('Falta el dibujo (o no existe).', 404, 'not-found'); return String(id); }
function load(id) { const j = readJson(spriteFile(needId(id)), null); if (!j) throw err('Ese dibujo ya no existe.', 404, 'not-found'); return j; }

/** Aparta una copia en versions/<id>/ (hasta KEEP_VERSIONS). Sin `always`, como mucho una cada dos minutos (el guardado automático). */
function snapshot(sid, obj, { always = false } = {}) {
  try {
    if (!obj) return false; const vdir = path.join(DIR(), 'versions', sid); const names = () => (fs.existsSync(vdir) ? fs.readdirSync(vdir).filter((f) => /^\d+\.json$/.test(f)).sort() : []);
    const last = names().pop(); if (!always && last && Date.now() - Number(last.replace('.json', '')) <= 120000) return false;
    let at = Date.now(); while (fs.existsSync(path.join(vdir, at + '.json'))) at++;
    writeJson(path.join(vdir, at + '.json'), obj);
    const all = names(); for (const f of all.slice(0, Math.max(0, all.length - KEEP_VERSIONS))) fs.unlinkSync(path.join(vdir, f));
    return true;
  } catch { return false; }
}
/** ¿Hay un dibujo «publicado a mano» por el Pixel Lab de antes? Solo importa mientras el dueño no haya elegido mascota. */
const published = (ix) => !ix.decided && fs.existsSync(path.join(ROOT(), 'assets', 'dragon-custom.json'));
/** La lista (lo último tocado, primero) y cuál es la mascota. */
export function list() { const ix = index(); return { active: ix.active, decided: ix.decided, published: published(ix), items: ix.items.slice().sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''))) }; }
export function get(id) { return load(id); }
/** Guarda (o crea, si no trae id). `base` = el `updatedAt` con el que se abrió: si el del servidor es otro, alguien lo cambió en otro aparato. */
export function save({ id = '', doc, name = null, base = null, force = false, keep = false } = {}) {
  const ix = index(); const now = new Date().toISOString(); let it = id ? ix.items.find((x) => x.id === id) : null;
  if (id && !it) throw err('Ese dibujo ya no existe.', 404, 'not-found');
  if (!it && ix.items.length >= MAX_SPRITES) throw err('Has llegado al máximo de ' + MAX_SPRITES + ' dibujos. Borra alguno.', 409, 'full');
  const sid = it ? it.id : newId(); const j = clean(doc, sid, name != null ? name : (it ? (doc && doc.name) || it.name : (doc && doc.name)));
  if (it) {
    const conflict = !!(base && it.updatedAt && base !== it.updatedAt);
    if (conflict && !force) throw err('Este dibujo ha cambiado fuera de aquí después de abrirlo.', 409, 'changed');
    /* una versión de lo que había: siempre si se pisa algo que cambió fuera o si lo pide quien guarda (el agente); si no, una cada dos minutos */
    snapshot(sid, readJson(spriteFile(sid), null), { always: keep || conflict });
  }
  j.updatedAt = now; j.createdAt = it ? (it.createdAt || now) : now;
  writeJson(spriteFile(sid), j);
  const row = brief(j, { createdAt: j.createdAt, updatedAt: now });
  if (it) Object.assign(it, row); else ix.items.push(row);
  saveIndex(ix);
  return { ok: true, id: sid, updatedAt: now, created: !it, item: row, active: ix.active };
}
/** Aparta como versión un estado que NO pasa a ser el dibujo (lo que el usuario descarta de su pantalla al quedarse con lo otro). */
export function stash(id, doc) { const it = index().items.find((x) => x.id === needId(id)); if (!it) throw err('Ese dibujo ya no existe.', 404, 'not-found'); const j = clean(doc, it.id, (doc && doc.name) || it.name); j.updatedAt = new Date().toISOString(); return { ok: snapshot(it.id, j, { always: true }) }; }
export function rename(id, name) { const j = load(id); return save({ id, doc: j, name, force: true }); }
export function duplicate(id) { const j = load(id); return save({ doc: { ...j, id: '' }, name: String(j.name || 'Mi dibujo').slice(0, 52).trimEnd() + ' (copia)' }); }   /* el nombre base se acorta para que « (copia)» quepa siempre */
/** A la papelera (se puede devolver). Si era la mascota, deja de serlo. */
export function remove(id) {
  const j = load(id); const ix = index(); writeJson(path.join(DIR(), 'trash', j.id + '.json'), { ...j, deletedAt: new Date().toISOString() });
  try { fs.unlinkSync(spriteFile(j.id)); } catch {}
  ix.items = ix.items.filter((x) => x.id !== j.id); const wasActive = ix.active === j.id; if (wasActive) ix.active = null; saveIndex(ix);
  try { const tdir = path.join(DIR(), 'trash'); const all = fs.readdirSync(tdir).map((f) => ({ f, t: fs.statSync(path.join(tdir, f)).mtimeMs })).sort((a, b) => a.t - b.t); for (const x of all.slice(0, Math.max(0, all.length - KEEP_TRASH))) fs.unlinkSync(path.join(tdir, x.f)); } catch {}
  return { ok: true, id: j.id, wasActive };
}
export function restore(id, { activate = false } = {}) {
  const file = path.join(DIR(), 'trash', needId(id) + '.json'); const j = readJson(file, null); if (!j) throw err('Ese dibujo ya no está en la papelera.', 404, 'not-found');
  const ix = index(); if (ix.items.some((x) => x.id === j.id)) throw err('Ese dibujo ya está de vuelta.', 409, 'exists');
  delete j.deletedAt; const now = new Date().toISOString(); j.updatedAt = now; writeJson(spriteFile(j.id), j); try { fs.unlinkSync(file); } catch {}
  ix.items.push(brief(j, { createdAt: j.createdAt || now, updatedAt: now })); if (activate) ix.active = j.id; saveIndex(ix);
  return { ok: true, id: j.id, active: ix.active };
}
/** Elige (o quita, con id vacío) el dibujo que hace de mascota. */
export function activate(id) { const ix = index(); if (id) { needId(id); if (!ix.items.some((x) => x.id === id)) throw err('Ese dibujo ya no existe.', 404, 'not-found'); } ix.active = id || null; ix.decided = true; saveIndex(ix); return { ok: true, active: ix.active, decided: true }; }
/** La mascota, en el formato compacto de guardar y con una huella para no bajarla dos veces. `decided` = el dueño ya eligió alguna vez. */
export function mascot() {
  const ix = index(); const none = { ok: true, active: null, doc: null, etag: 'none', decided: ix.decided, published: published(ix) };
  if (!ix.active) return none;
  const j = readJson(spriteFile(ix.active), null); if (!j || C.problem(j)) return none;
  const doc = { v: 2, w: j.w, h: j.h, fps: j.fps, palette: j.palette, frames: j.frames.map((f) => ({ ms: f.ms | 0, d: f.d })) };
  const etag = crypto.createHash('sha1').update(JSON.stringify(doc)).digest('hex').slice(0, 16);
  return { ok: true, active: ix.active, name: j.name, doc, etag, decided: ix.decided };
}
export function versions(id) { const vdir = path.join(DIR(), 'versions', needId(id)); let all = []; try { all = fs.readdirSync(vdir).filter((f) => /^\d+\.json$/.test(f)).sort().reverse(); } catch {} return all.map((f) => ({ at: Number(f.replace('.json', '')) })); }
export function versionGet(id, at) { const j = readJson(path.join(DIR(), 'versions', needId(id), String(Number(at) || 0) + '.json'), null); if (!j) throw err('Esa versión ya no está.', 404, 'not-found'); return j; }
export default { PX_STORE_BUILD, list, get, save, stash, rename, duplicate, remove, restore, activate, mascot, versions, versionGet, MAX_SPRITES };
