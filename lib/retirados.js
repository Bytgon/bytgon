// lib/retirados.js — 📦 GUARDAR APARTE lo que ya no es parte de Bytgon (v223)
// ============================================================================
// El manifiesto (assets/bytgon-manifest.js → RETIRED) dice qué archivos se han
// retirado del producto y con qué huellas llegaron a viajar. Este módulo hace
// que eso llegue a cada instalación SIN BORRAR NADA:
//
//   plan()      → qué pasaría con cada archivo de la lista, sin tocar nada
//   aplicar()   → MUEVE a .archivo/<fecha>-v<versión>/ los que siguen aquí y son
//                 exactamente los que se repartieron; deja indice.json (para
//                 deshacer) e INDICE.md (para leer)
//   deshacer()  → devuelve a su sitio un lote o unos archivos; nunca pisa
//   arrancar()  → lo llama server.js al escuchar: unos minutos después de un
//                 arranque sano aplica lo pendiente, una vez
//
// REGLAS (las hace cumplir el código, no la buena fe de quien llame):
//   · Solo se toca lo que está en la lista. Nunca .env, history/, memory/,
//     data/, .skills/, .bytgon-sync/ ni el resto de zonas personales.
//   · Solo si el contenido coincide con una huella repartida: un archivo que el
//     dueño ha cambiado se queda donde está (y se dice).
//   · Nunca a través de un enlace: ni el archivo ni la carpeta que lo contiene.
//   · Nunca en la central que publica las actualizaciones (ahí lo que se retira
//     lo mueve el instalador de cada versión, con su INDICE.md).
//   · Lo que el dueño devuelve a su sitio no se vuelve a retirar.
//   · Nada se borra y nada se pisa. .archivo/ no se sirve ni viaja.
// Sin dependencias. No toca la red.
// ============================================================================

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { isServerless } from './vps-detect.js';

export const RETIRADOS_BUILD = '223.0';
export const ARCHIVE_DIR = '.archivo';
export const STATE_FILE = '.bytgon-sync/retirados.json';
export const DEFAULT_DELAY_S = 180;   /* más que los 90 s en que scripts/aplicar-update.sh decide si revierte una actualización */

/* el primer segmento de una ruta que JAMÁS se toca (la misma lista dura del actualizador + la propia carpeta de lo guardado) */
export const DENY_FIRST = ['.git', '.skills', '.bytgon-sync', '.files-lab', 'history', 'memory', 'data', 'node_modules', 'updates', 'tmp', 'temp',
  '_backups', 'versiones', 'downloads', '.bytgon-video', ARCHIVE_DIR];

const nowIso = () => new Date().toISOString();
export function rootDir() { return process.env.BYTGON_PROJECT_ROOT || process.cwd(); }
const abs = (root, rel) => path.join(root, rel);
function readJson(file, fallback = null) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } }
function writeJsonAtomic(file, obj, mode = 0o644) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp-' + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), { mode });
  fs.renameSync(tmp, file);
}
function sha256File(file) { const h = crypto.createHash('sha256'); h.update(fs.readFileSync(file)); return h.digest('hex'); }

export function safeRel(name) {
  const p = String(name || '').split('\\').join('/');
  if (!p || p.includes('\0') || p.startsWith('/') || /^[a-zA-Z]:/.test(p)) return null;
  const segs = p.split('/');
  if (segs.some((s) => s === '' || s === '.' || s === '..')) return null;
  return p;
}
export function denied(rel) {
  const first = rel.split('/')[0];
  if (first === '.env' || first.startsWith('.env.')) return true;
  return DENY_FIRST.includes(first);
}

/* ───────────── el manifiesto, siempre el del disco ───────────── */
let _mf = { file: '', mtime: 0, M: null };
export function loadManifest(root = rootDir()) {
  const file = abs(root, 'assets/bytgon-manifest.js');
  let st; try { st = fs.statSync(file); } catch { return null; }
  if (_mf.M && _mf.file === file && _mf.mtime === st.mtimeMs) return _mf.M;
  try {
    const mod = { exports: {} };
    new Function('module', 'exports', 'self', 'window', fs.readFileSync(file, 'utf8'))(mod, mod.exports, undefined, undefined);
    if (!mod.exports || typeof mod.exports.classify !== 'function') return null;
    _mf = { file, mtime: st.mtimeMs, M: mod.exports };
    return _mf.M;
  } catch { return null; }
}
/** La lista normalizada: [{ path, since, why, sha256: [] }] (vacía con un manifiesto anterior a la v223) */
export function lista(M = loadManifest()) {
  const src = M && Array.isArray(M.RETIRED) ? M.RETIRED : [];
  const out = [];
  for (const e of src) {
    const p = safeRel(e && (e.p || e.path)); if (!p) continue;
    const h = (Array.isArray(e.h || e.sha256) ? (e.h || e.sha256) : []).map((x) => String(x).toLowerCase()).filter((x) => /^[a-f0-9]{64}$/.test(x));
    out.push({ path: p, since: Number(e.v || e.since) || 0, why: String(e.w || e.why || '').slice(0, 300), sha256: h });
  }
  return out;
}

export function esPublicadora(root = rootDir()) {
  return !!String(process.env.BYTGON_CLOUD_PUBLISH_TOKEN || '').trim() || fs.existsSync(abs(root, '.bytgon-sync/publisher.json'));
}
export function versionActual(root = rootDir()) {
  const vs = readJson(abs(root, 'VERSION-SEMILLA.json'));
  if (vs && /^\d{1,6}(\.\d{1,6}){0,3}$/.test(String(vs.version))) return String(vs.version);
  let max = 0;
  try { for (const n of fs.readdirSync(root)) { const m = /^CHANGELOG_v(\d+)/i.exec(n); if (m && Number(m[1]) > max) max = Number(m[1]); } } catch {}
  return max ? String(max) : '';
}

/* ───────────── el estado de esta instalación ───────────── */
export function leerEstado(root = rootDir()) {
  const j = readJson(abs(root, STATE_FILE), null);
  return { v: 1, conservar: (j && j.conservar && typeof j.conservar === 'object') ? j.conservar : {}, ultimo: (j && j.ultimo) || null };
}
function guardarEstado(root, st) { try { writeJsonAtomic(abs(root, STATE_FILE), { v: 1, nota: 'Guardar aparte (lib/retirados.js): lo que el dueño devolvió a su sitio (no se vuelve a retirar) y la última pasada.', ...st }); } catch {} }

/* ───────────── qué pasaría ───────────── */
function realInside(root, file) {
  /* la carpeta que contiene el archivo, resuelta, tiene que colgar de la raíz resuelta (nada de escaparse por un enlace de carpeta) */
  try {
    const rr = fs.realpathSync(root); const rp = fs.realpathSync(path.dirname(file));
    return rp === rr || rp.startsWith(rr + path.sep);
  } catch { return false; }
}
/** Evalúa UNA entrada. estado: archivar · ausente · cambiado · conservado · protegido · enlace · fuera · raro */
export function evaluar(root, e, { force = [], st = null } = {}) {
  const rel = safeRel(e.path);
  if (!rel || denied(rel)) return { ...e, estado: 'protegido' };
  const file = abs(root, rel);
  let ls; try { ls = fs.lstatSync(file); } catch { return { ...e, estado: 'ausente' }; }
  if (ls.isSymbolicLink()) return { ...e, estado: 'enlace' };
  if (!ls.isFile()) return { ...e, estado: 'raro' };
  if (!realInside(root, file)) return { ...e, estado: 'fuera' };
  const forced = force.includes(rel);
  if (st && st.conservar && st.conservar[rel] && !forced) return { ...e, estado: 'conservado', size: ls.size };
  let h = ''; try { h = sha256File(file); } catch { return { ...e, estado: 'raro' }; }
  if (!e.sha256.includes(h) && !forced) return { ...e, estado: 'cambiado', size: ls.size, sha: h };
  return { ...e, estado: 'archivar', size: ls.size, sha: h, mode: ls.mode & 0o777, mtime: ls.mtimeMs, forced: forced && !e.sha256.includes(h) };
}
export function plan({ root = rootDir(), M = null, force = [], solo = null } = {}) {
  const mf = M || loadManifest(root);
  const st = leerEstado(root);
  const only = Array.isArray(solo) ? new Set(solo) : null;
  const items = lista(mf).filter((e) => !only || only.has(e.path)).map((e) => evaluar(root, e, { force, st }));
  const cuenta = {}; for (const i of items) cuenta[i.estado] = (cuenta[i.estado] || 0) + 1;
  return { ok: true, total: items.length, cuenta, items };
}

/* ───────────── los lotes guardados ───────────── */
function loteName(version, d = new Date()) { return d.toISOString().slice(0, 10) + '-v' + (String(version || '').replace(/[^0-9.]/g, '') || '0'); }
function loteDir(root, lote) { return abs(root, path.join(ARCHIVE_DIR, lote)); }
function okLote(lote) { return /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/.test(String(lote || '')); }
export function lotes(root = rootDir()) {
  const dir = abs(root, ARCHIVE_DIR);
  let names = []; try { names = fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory() && okLote(d.name)).map((d) => d.name); } catch { return []; }
  const out = [];
  for (const n of names.sort().reverse()) {
    const idx = readJson(path.join(dir, n, 'indice.json'), null);
    if (idx && Array.isArray(idx.items)) out.push({ lote: n, version: idx.version || '', at: idx.at || '', motivo: idx.motivo || '', items: idx.items.map((i) => ({ path: i.path, size: i.size || 0, since: i.since || 0, why: i.why || '', at: i.at || '' })) });
    else out.push({ lote: n, manual: true, indice: fs.existsSync(path.join(dir, n, 'INDICE.md')), items: [] });
  }
  return out;
}
function indiceMd(idx) {
  const L = ['# Guardado aparte · ' + idx.lote, '',
    'Lo que hay en esta carpeta **no se ha borrado**: son archivos que ya no forman parte de Bytgon y se han apartado para que no ocupen sitio',
    'entre los que sí lo son. Esta carpeta empieza por punto: el servidor no la entrega y no viaja en semillas ni en actualizaciones.', '',
    '| Archivo (estaba en) | Por qué se retiró | Retirado en |', '|---|---|---|'];
  for (const i of idx.items) L.push('| `' + i.path + '` | ' + String(i.why || '').replace(/\|/g, '/') + ' | v' + (i.since || '?') + ' |');
  L.push('', 'Para devolver todo a su sitio: en la consola del servidor, `node scripts/retirar.mjs --deshacer ' + idx.lote + '`',
    '(o desde el Semilla Lab → «Guardado aparte»). Lo que devuelvas no se volverá a retirar.',
    'Si no lo echas de menos, puedes borrar esta carpeta cuando quieras.', '');
  return L.join('\n');
}
function escribirIndice(root, lote, idx) {
  const dir = loteDir(root, lote);
  writeJsonAtomic(path.join(dir, 'indice.json'), idx);
  try { fs.writeFileSync(path.join(dir, 'INDICE.md'), indiceMd(idx)); } catch {}
}
function mover(src, dest) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  try { fs.renameSync(src, dest); }
  catch (e) {
    if (!e || e.code !== 'EXDEV') throw e;
    const st = fs.statSync(src); fs.copyFileSync(src, dest, fs.constants.COPYFILE_EXCL);
    try { fs.utimesSync(dest, st.atime, st.mtime); fs.chmodSync(dest, st.mode & 0o777); } catch {}
    fs.unlinkSync(src);
  }
}
function libre(dest) { if (!fs.existsSync(dest)) return dest; for (let i = 2; i < 100; i++) { const d = dest + '.' + i; if (!fs.existsSync(d)) return d; } throw new Error('destino ocupado: ' + dest); }
/* tras mover un archivo, las carpetas que quedan vacías se quitan — nunca una de primer nivel, nunca una que tenga algo */
function podarVacias(root, rel) {
  let dir = path.dirname(rel);
  while (dir && dir !== '.' && dir.includes('/')) {
    try { fs.rmdirSync(abs(root, dir)); } catch { break; }
    dir = path.dirname(dir);
  }
}

/* ───────────── aplicar ───────────── */
/**
 * Guarda aparte lo pendiente.
 *   central: true  → permite actuar en la central que publica (lo usa el instalador de cada versión, con `solo`)
 *   solo: [rutas]  → limita la pasada a esas rutas de la lista
 *   force: [rutas] → también aunque el contenido no coincida (el dueño lo pide a sabiendas)
 */
export function aplicar({ root = rootDir(), M = null, motivo = 'manual', force = [], solo = null, central = false, auto = false, hoy = new Date(), onLog = () => {} } = {}) {
  if (isServerless()) return { ok: false, code: 'serverless', error: 'Aquí no hay disco propio: nada que guardar aparte.' };
  if (esPublicadora(root) && !central) return { ok: true, saltado: 'central', archivados: [], quedan: [], lote: null };
  const p = plan({ root, M, force, solo });
  const pend = p.items.filter((i) => i.estado === 'archivar');
  const quedan = p.items.filter((i) => ['cambiado', 'conservado', 'enlace', 'fuera', 'raro'].includes(i.estado)).map((i) => ({ path: i.path, estado: i.estado }));
  const res = { ok: true, lote: null, archivados: [], fallos: [], quedan, total: p.total };
  if (!pend.length) { if (!auto) onLog('nada que guardar aparte'); return res; }
  const version = versionActual(root);
  const lote = loteName(version, hoy);
  const dir = loteDir(root, lote);
  try { fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); } catch (e) { return { ok: false, code: 'no-dir', error: 'No pude crear ' + ARCHIVE_DIR + '/' + lote + ': ' + String(e && e.message || e).slice(0, 160) }; }
  const idx = readJson(path.join(dir, 'indice.json'), null) || { v: 1, lote, version, at: nowIso(), motivo, items: [] };
  for (const i of pend) {
    const src = abs(root, i.path);
    try {
      const dest = libre(path.join(dir, i.path));
      mover(src, dest);
      idx.items = idx.items.filter((x) => x.path !== i.path);
      idx.items.push({ path: i.path, guardado: path.relative(dir, dest).split(path.sep).join('/'), sha256: i.sha, size: i.size, mode: i.mode, since: i.since, why: i.why, at: nowIso(), ...(i.forced ? { forzado: true } : {}) });
      escribirIndice(root, lote, idx);
      podarVacias(root, i.path);
      res.archivados.push(i.path);
    } catch (e) { res.fallos.push({ path: i.path, error: String(e && e.message || e).slice(0, 160) }); }
  }
  if (!idx.items.length) { try { fs.rmSync(path.join(dir, 'indice.json'), { force: true }); fs.rmSync(path.join(dir, 'INDICE.md'), { force: true }); fs.rmdirSync(dir); } catch {} }
  else res.lote = lote;
  const st = leerEstado(root);
  st.ultimo = { at: nowIso(), version, motivo, lote: res.lote, archivados: res.archivados.length, quedan: quedan.length, fallos: res.fallos.length };
  guardarEstado(root, st);
  if (res.archivados.length) onLog(`guardados aparte ${res.archivados.length} archivos que ya no son parte de Bytgon → ${ARCHIVE_DIR}/${lote}/ (nada se ha borrado)`);
  if (res.fallos.length) onLog(`no se pudieron mover ${res.fallos.length}: ` + res.fallos.slice(0, 3).map((f) => f.path).join(', '));
  return res;
}

/* ───────────── deshacer ───────────── */
/**
 * Devuelve a su sitio un lote entero o unas rutas de él. Nunca pisa: si en el sitio ya hay un archivo distinto, ese se queda.
 *   conservar: true (por defecto) → lo devuelto no se vuelve a retirar; false → sí (lo usa la vuelta atrás de una actualización)
 */
export function deshacer({ root = rootDir(), lote = '', rutas = null, conservar = true, onLog = () => {} } = {}) {
  if (!okLote(lote)) return { ok: false, code: 'bad-lote', error: 'Lote no válido.' };
  const dir = loteDir(root, lote);
  const idx = readJson(path.join(dir, 'indice.json'), null);
  if (!idx || !Array.isArray(idx.items)) return { ok: false, code: 'no-index', error: 'Ese lote no tiene índice (lo guardó una versión anterior a mano): mueve los archivos tú, su INDICE.md dice de dónde venían.' };
  const only = Array.isArray(rutas) && rutas.length ? new Set(rutas) : null;
  const res = { ok: true, lote, devueltos: [], ocupados: [], fallos: [] };
  const keep = [];
  const st = leerEstado(root);
  for (const it of idx.items) {
    if (only && !only.has(it.path)) { keep.push(it); continue; }
    const rel = safeRel(it.path);
    if (!rel || denied(rel)) { keep.push(it); res.fallos.push({ path: String(it.path), error: 'ruta no permitida' }); continue; }
    const src = path.join(dir, safeRel(it.guardado || it.path) || rel);
    const dest = abs(root, rel);
    try {
      if (!fs.existsSync(src)) { res.fallos.push({ path: rel, error: 'ya no está en el lote' }); continue; }
      if (fs.existsSync(dest)) {
        let same = false; try { same = fs.lstatSync(dest).isFile() && sha256File(dest) === sha256File(src); } catch {}
        if (!same) { keep.push(it); res.ocupados.push(rel); continue; }
        fs.unlinkSync(src);   /* ya estaba en su sitio, idéntico */
      } else {
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        if (!realInside(root, dest)) { keep.push(it); res.fallos.push({ path: rel, error: 'el sitio de destino sale de la instalación' }); continue; }
        mover(src, dest);
        if (it.mode) { try { fs.chmodSync(dest, it.mode); } catch {} }
      }
      res.devueltos.push(rel);
      if (conservar) st.conservar[rel] = nowIso(); else delete st.conservar[rel];
    } catch (e) { keep.push(it); res.fallos.push({ path: rel, error: String(e && e.message || e).slice(0, 160) }); }
  }
  idx.items = keep;
  if (keep.length) escribirIndice(root, lote, idx);
  else {
    try { fs.rmSync(path.join(dir, 'indice.json'), { force: true }); fs.rmSync(path.join(dir, 'INDICE.md'), { force: true }); } catch {}
    /* se quitan las carpetas que hayan quedado vacías dentro del lote, y el lote si no queda nada */
    const sweep = (d) => { let ds = []; try { ds = fs.readdirSync(d, { withFileTypes: true }); } catch { return; } for (const x of ds) if (x.isDirectory()) sweep(path.join(d, x.name)); try { fs.rmdirSync(d); } catch {} };
    sweep(dir);
  }
  guardarEstado(root, st);
  if (res.devueltos.length) onLog(`devueltos a su sitio ${res.devueltos.length} archivos del lote ${lote}`);
  return res;
}

/** La vuelta atrás de una actualización: devuelve lo que se guardó aparte AL LLEGAR a esa versión (y podrá volver a retirarse). */
export function deshacerVersion({ root = rootDir(), version = '', onLog = () => {} } = {}) {
  const v = String(version || '');
  const out = { ok: true, lotes: [], devueltos: 0 };
  for (const l of lotes(root)) {
    if (l.manual || String(l.version) !== v) continue;
    const r = deshacer({ root, lote: l.lote, conservar: false, onLog });
    out.lotes.push(l.lote); out.devueltos += (r.devueltos || []).length;
  }
  return out;
}

/* ───────────── resumen para la API y la consola ───────────── */
export function resumen({ root = rootDir() } = {}) {
  const M = loadManifest(root);
  const p = plan({ root, M });
  const by = (e) => p.items.filter((i) => i.estado === e).map((i) => ({ path: i.path, since: i.since, why: i.why, size: i.size || 0 }));
  const st = leerEstado(root);
  return {
    ok: true, build: RETIRADOS_BUILD, central: esPublicadora(root), version: versionActual(root), manifiesto: M ? M.version : null,
    lista: p.total, pendientes: by('archivar'), cambiados: by('cambiado'), conservados: by('conservado'), otros: p.items.filter((i) => ['enlace', 'fuera', 'raro', 'protegido'].includes(i.estado)).map((i) => ({ path: i.path, estado: i.estado })),
    lotes: lotes(root), ultimo: st.ultimo, carpeta: ARCHIVE_DIR,
  };
}

/* ───────────── el arranque ───────────── */
function actualizando(root) {
  const r = readJson(abs(root, '.bytgon-sync/update-result.json'), null);
  return !!(r && r.ok === null && Date.now() - Date.parse(r.at || 0) < 15 * 60e3);
}
/**
 * Lo llama server.js al empezar a escuchar. Espera a que el arranque sea sano (más que la ventana en la que una actualización
 * fallida se revierte sola) y entonces guarda aparte lo pendiente. Nunca en la central, nunca en serverless, y se apaga con
 * BYTGON_RETIRADOS_OFF=1. BYTGON_RETIRADOS_DELAY_S cambia la espera (los bancos la acortan).
 */
export function arrancar({ root = rootDir(), log = (m) => console.log('[retirados] ' + m) } = {}) {
  if (globalThis.__bytgonRetiradosBoot) return false;
  globalThis.__bytgonRetiradosBoot = true;
  if (process.env.BYTGON_RETIRADOS_OFF === '1' || isServerless()) return false;
  const env = Number(process.env.BYTGON_RETIRADOS_DELAY_S);
  const delay = (Number.isFinite(env) && env > 0 ? env : DEFAULT_DELAY_S) * 1000;
  let tries = 0;
  const run = () => {
    try {
      /* v277 · de paso, y también en la central que publica: el catálogo de conversaciones se pone al día y las que aún llevan
         imágenes dentro quedan ligeras (lib/cx-catalog.js). Por su cuenta: un fallo aquí no estorba a lo demás. */
      import('./cx-catalog.js').then((m) => m.arrancar({ root, delayMs: 0, log: (t) => { try { console.log('[conversaciones] ' + t); } catch {} } })).catch(() => {});
      if (esPublicadora(root)) return;
      if (actualizando(root) && tries++ < 6) { const t = setTimeout(run, Math.min(delay, 120000)); if (t.unref) t.unref(); return; }
      /* v275 · de paso: si la portada de inicio (index.html) sigue siendo la genérica de una semilla anterior, intacta, se pone al día
         con la de la casa (lib/pt-portada.js). Va antes y por su cuenta: un fallo aquí no estorba a lo retirado, ni al revés. */
      import('./pt-portada.js').then((m) => m.ponerAlDia({ root, log: (t) => { try { console.log('[portada] ' + t); } catch {} } })).catch(() => {});
      aplicar({ root, motivo: 'arranque', auto: true, onLog: log });
    } catch (e) { try { log('no se pudo revisar lo retirado: ' + String(e && e.message || e).slice(0, 160)); } catch {} }
  };
  const t = setTimeout(run, delay); if (t.unref) t.unref();
  return true;
}
