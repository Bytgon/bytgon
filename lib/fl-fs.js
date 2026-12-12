// lib/fl-fs.js — v218 · FILES LAB 2: listar, leer, escribir, copiar y mover — asíncrono, contenido en su ubicación y recuperable
// =====================================================================================================================
// Todo pasa por `resolve()` de fl-paths.js (ubicación + ruta contenida). Nada de esto lee un archivo entero en el hilo del
// servidor para mandarlo en base64 (así trabajaba el clásico): el contenido se entrega por flujo desde api/files.js; aquí solo se
// lee texto para el editor, con tope.
//   list        una carpeta: nombre, tipo, tamaño, fecha y marcas (enlace, credenciales, parte de Bytgon); tope 5.000 entradas
//   info        un elemento (y, si es carpeta, cuánto pesa, con tope de recorrido)
//   readText    texto para ver o editar: tope 1 MB, detecta binario, saltos de línea (LF/CRLF) y marca BOM
//   writeText   guarda de forma atómica; si el archivo cambió en el disco desde que se abrió → 409 (no pisa); respeta CRLF y BOM;
//               guarda la versión anterior (data/files/versions/, las 12 últimas de cada archivo, solo archivos de hasta 5 MB)
//   mkdir · newFile · rename · move · copy   con «nombre (2)» si ya existe, sin escribir a través de enlaces que salgan
//   search      por nombre dentro de una carpeta, con presupuesto de tiempo (dice si no lo recorrió todo)
//   versions · versionRestore
// =====================================================================================================================
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { FlError, resolve, dataDir, validName, isSensitive, sysLevel, typeOf, isTexty, hiddenFromLab, joinRel, parentRel } from './fl-paths.js';
import { chownToRootOwner } from './local-tree.js';

export const LIST_MAX = 5000;
const TEXT_READ_MAX = 1024 * 1024, TEXT_WRITE_MAX = 8 * 1024 * 1024, VERSION_MAX_BYTES = 5 * 1024 * 1024, VERSION_KEEP = 12;
const own = (abs, recursive = false) => { try { chownToRootOwner(abs, { recursive }); } catch { /* no es root, o no hace falta */ } };
const exists = async (p) => { try { await fsp.lstat(p); return true; } catch { return false; } };
const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

async function entryOf(dirAbs, name, rootId, rel, isLink) {
  const p = path.join(dirAbs, name); const e = { n: name, k: 'f', m: 0 };
  try {
    if (isLink) { e.l = await fsp.readlink(p).catch(() => '?'); const t = await fsp.stat(p); e.k = t.isDirectory() ? 'd' : 'f'; e.m = Math.floor(t.mtimeMs); if (e.k === 'f') e.s = t.size; }
    else { const t = await fsp.lstat(p); e.k = t.isDirectory() ? 'd' : 'f'; e.m = Math.floor(t.mtimeMs); if (e.k === 'f') e.s = t.size; }
  } catch { e.b = 1; if (e.k === 'f') e.s = 0; }
  if (e.k === 'f') e.t = typeOf(name);
  if (isSensitive(rel)) e.x = 1;
  const sl = sysLevel(rootId, rel); if (sl) e.y = sl === 'fijo' ? 2 : 1;
  return e;
}

/** Una carpeta. `hidden` = enseñar también lo que empieza por punto. */
export async function list(rootId, rel, { hidden = false } = {}) {
  const R = resolve(rootId, rel); let st;
  try { st = await fsp.stat(R.abs); } catch { throw new FlError('not_found', 'Esa carpeta ya no existe.', 404); }
  if (!st.isDirectory()) throw new FlError('not_dir', 'Eso es un archivo, no una carpeta.', 400);
  let names; try { names = await fsp.readdir(R.abs, { withFileTypes: true }); } catch (e) { throw new FlError('denied', 'No se puede leer esa carpeta (' + (e.code || 'error') + ').', 403); }
  const pick = []; let hid = 0, more = false;
  for (const d of names) {
    const childRel = joinRel(R.rel, d.name);
    if (hiddenFromLab(R.rootId, childRel)) continue;
    if (d.name.startsWith('.') && !hidden) { hid++; continue; }
    if (pick.length >= LIST_MAX) { more = true; break; }
    pick.push({ name: d.name, rel: childRel, link: d.isSymbolicLink() });
  }
  const entries = [];
  for (let i = 0; i < pick.length; i += 64) entries.push(...await Promise.all(pick.slice(i, i + 64).map((x) => entryOf(R.abs, x.name, R.rootId, x.rel, x.link))));
  return { ok: true, root: R.rootId, path: R.rel, entries, more, hidden: hid, m: Math.floor(st.mtimeMs) };
}

/** Cuánto pesa una carpeta (recorrido con tope de entradas y de tiempo). */
export async function du(abs, { cap = 40000, budgetMs = 1500 } = {}) {
  let total = 0, files = 0, dirs = 0, capped = false; const stack = [abs]; const t0 = Date.now();
  while (stack.length) {
    if (files + dirs >= cap || Date.now() - t0 > budgetMs) { capped = true; break; }
    const d = stack.pop(); let names = []; try { names = await fsp.readdir(d, { withFileTypes: true }); } catch { continue; }
    for (const n of names) { if (n.isSymbolicLink()) continue; const a = path.join(d, n.name); if (n.isDirectory()) { dirs++; stack.push(a); } else { files++; try { total += (await fsp.lstat(a)).size; } catch { /* se fue */ } } }
  }
  return { total, files, dirs, capped };
}

/** Un elemento: lo mismo que en la lista y, si es carpeta, su peso. */
export async function info(rootId, rel, { size = false } = {}) {
  const R = resolve(rootId, rel); let lst;
  try { lst = await fsp.lstat(R.abs); } catch { throw new FlError('not_found', 'Ya no existe.', 404); }
  const e = R.rel ? await entryOf(path.dirname(R.abs), R.name, R.rootId, R.rel, lst.isSymbolicLink()) : { n: R.root.name, k: 'd', m: Math.floor(lst.mtimeMs), y: 2 };
  const out = { ok: true, root: R.rootId, path: R.rel, entry: e };
  if (e.k === 'd') { try { const names = await fsp.readdir(R.abs); out.count = names.length; } catch { out.count = null; } if (size && !e.l) out.du = await du(R.abs); }
  return out;
}

/** Texto para ver o editar. */
export async function readText(rootId, rel, { max = TEXT_READ_MAX } = {}) {
  const R = resolve(rootId, rel);
  if (isSensitive(R.rel)) throw new FlError('sensitive', 'Ese archivo lleva credenciales: Files Lab no lo abre. Si necesitas verlo, hazlo desde la terminal.', 403);
  let st; try { st = await fsp.stat(R.abs); } catch { throw new FlError('not_found', 'Ese archivo ya no existe.', 404); }
  if (!st.isFile()) throw new FlError('not_file', 'Eso no es un archivo.', 400);
  const n = Math.min(st.size, max); const buf = Buffer.alloc(n);
  if (n) { const fh = await fsp.open(R.abs, 'r'); try { await fh.read(buf, 0, n, 0); } finally { await fh.close(); } }
  const base = { ok: true, root: R.rootId, path: R.rel, size: st.size, m: Math.floor(st.mtimeMs) };
  if (buf.subarray(0, Math.min(n, 8000)).includes(0)) return { ...base, binary: true };
  let text = buf.toString('utf8'); let bom = false; if (text.charCodeAt(0) === 0xFEFF) { bom = true; text = text.slice(1); }
  const crlf = (text.match(/\r\n/g) || []).length, lf = (text.match(/\n/g) || []).length - crlf;
  return { ...base, text, truncated: st.size > n, eol: crlf && !lf ? 'crlf' : crlf && lf ? 'mixed' : 'lf', bom };
}

/* ── versiones (la red de seguridad de «guardar») ── */
const versionKey = (rootId, rel) => crypto.createHash('sha1').update(rootId + ':' + rel).digest('hex').slice(0, 20);
const versionDir = (rootId, rel) => path.join(dataDir(), 'versions', versionKey(rootId, rel));
async function keepVersion(R, st) {
  if (!st || !st.isFile() || st.size > VERSION_MAX_BYTES) return null;
  const dir = versionDir(R.rootId, R.rel); await fsp.mkdir(dir, { recursive: true });
  const id = Date.now().toString(36) + crypto.randomBytes(2).toString('hex');
  await fsp.copyFile(R.abs, path.join(dir, id + '.bin'));
  await fsp.writeFile(path.join(dir, 'meta.json'), JSON.stringify({ root: R.rootId, path: R.rel }), { mode: 0o600 });
  const all = (await fsp.readdir(dir)).filter((f) => f.endsWith('.bin')).sort();
  for (const f of all.slice(0, Math.max(0, all.length - VERSION_KEEP))) { try { await fsp.unlink(path.join(dir, f)); } catch { /* ya */ } }
  return id;
}
export async function versions(rootId, rel) {
  const R = resolve(rootId, rel); const dir = versionDir(R.rootId, R.rel); let names = [];
  try { names = (await fsp.readdir(dir)).filter((f) => f.endsWith('.bin')).sort().reverse(); } catch { /* sin versiones */ }
  const out = []; for (const f of names) { try { const st = await fsp.stat(path.join(dir, f)); out.push({ id: f.slice(0, -4), at: Math.floor(st.mtimeMs), size: st.size }); } catch { /* se fue */ } }
  return { ok: true, root: R.rootId, path: R.rel, versions: out };
}
export async function versionRestore(rootId, rel, id) {
  if (!/^[a-z0-9]{6,24}$/.test(String(id || ''))) throw new FlError('version', 'Versión no válida.');
  const R = resolve(rootId, rel, { write: 'into' }); const src = path.join(versionDir(R.rootId, R.rel), id + '.bin');
  if (!(await exists(src))) throw new FlError('not_found', 'Esa versión ya no está.', 404);
  let st = null; try { st = await fsp.stat(R.abs); } catch { /* el archivo ya no existe: se recrea */ }
  if (st) await keepVersion(R, st);
  const tmp = path.join(path.dirname(R.abs), '.' + R.name + '.fl-' + crypto.randomBytes(4).toString('hex') + '.tmp');
  await fsp.copyFile(src, tmp); if (st) { try { await fsp.chmod(tmp, st.mode & 0o777); } catch { /* da igual */ } } await fsp.rename(tmp, R.abs); own(R.abs);
  const now = await fsp.stat(R.abs); return { ok: true, root: R.rootId, path: R.rel, m: Math.floor(now.mtimeMs), s: now.size };
}

function needForce(rootId, rel, force, what) {
  const sl = sysLevel(rootId, rel);
  if (sl === 'fijo' && what !== 'editar') throw new FlError('system', '«' + (rel || 'la raíz') + '» es una pieza de Bytgon: desde aquí no se mueve, no se renombra y no se tira.', 403);
  if (sl && !force) throw new FlError('confirm', (what === 'editar' ? 'Vas a cambiar un archivo que es parte de Bytgon.' : 'Eso está dentro de una carpeta del sistema de Bytgon.') + ' Confírmalo para seguir.', 409, { needs: 'force' });
  if (what !== 'editar' && isSensitive(rel) && !force) throw new FlError('confirm', 'Ese archivo lleva credenciales: si lo mueves o lo cambias de nombre, lo que lo usa dejará de encontrarlo. Confírmalo para seguir.', 409, { needs: 'force' });
}

/** Guardar texto. `ifM`/`ifS` = fecha y tamaño con los que se abrió (si ya no coinciden, 409 y no se pisa). */
export async function writeText(rootId, rel, text, { ifM = null, ifS = null, eol = 'lf', bom = false, create = false, force = false } = {}) {
  const R = resolve(rootId, rel, { write: 'into' }); if (!R.rel) throw new FlError('path_bad', 'Falta el archivo.');
  if (isSensitive(R.rel)) throw new FlError('sensitive', 'Ese archivo lleva credenciales: no se edita desde Files Lab.', 403);
  needForce(R.rootId, R.rel, force, 'editar');
  let body = String(text == null ? '' : text).replace(/\r\n/g, '\n'); if (eol === 'crlf') body = body.replace(/\n/g, '\r\n'); if (bom) body = '﻿' + body;
  if (Buffer.byteLength(body) > TEXT_WRITE_MAX) throw new FlError('too_big', 'El texto pasa de 8 MB: súbelo como archivo.', 413);
  let st = null; try { st = await fsp.stat(R.abs); } catch { /* nuevo */ }
  if (st && !st.isFile()) throw new FlError('not_file', 'Ahí hay una carpeta con ese nombre.', 409);
  if (!st && !create) throw new FlError('not_found', 'Ese archivo ya no existe (¿lo han movido?).', 404);
  if (st && create === 'new') throw new FlError('exists', 'Ya hay un archivo con ese nombre.', 409);
  if (st && ifM != null && (Math.floor(st.mtimeMs) !== Number(ifM) || (ifS != null && st.size !== Number(ifS)))) throw new FlError('changed', 'El archivo ha cambiado en el disco desde que lo abriste. No se ha guardado nada.', 409, { m: Math.floor(st.mtimeMs), s: st.size });
  const version = st ? await keepVersion(R, st) : null;
  const tmp = path.join(path.dirname(R.abs), '.' + R.name + '.fl-' + crypto.randomBytes(4).toString('hex') + '.tmp');
  try { await fsp.writeFile(tmp, body, { mode: st ? (st.mode & 0o777) : 0o644 }); await fsp.rename(tmp, R.abs); }
  catch (e) { try { await fsp.unlink(tmp); } catch { /* no nació */ } throw new FlError('write', 'No se pudo guardar (' + (e.code || e.message) + ').', 500); }
  own(R.abs); const now = await fsp.stat(R.abs);
  return { ok: true, root: R.rootId, path: R.rel, m: Math.floor(now.mtimeMs), s: now.size, version };
}

/** Un nombre que no choca dentro de `dirAbs`: «informe.pdf» → «informe (2).pdf». */
export async function uniqueName(dirAbs, name, taken = null) {
  const has = async (n) => (taken && taken.has(n)) || await exists(path.join(dirAbs, n));
  if (!(await has(name))) return name;
  const i = name.lastIndexOf('.'); const stem = i > 0 ? name.slice(0, i) : name, ext = i > 0 ? name.slice(i) : '';
  for (let k = 2; k < 10000; k++) { const n = `${stem} (${k})${ext}`; if (Buffer.byteLength(n) <= 255 && !(await has(n))) return n; }
  throw new FlError('name', 'No encuentro un nombre libre.', 409);
}

export async function mkdir(rootId, rel, name) {
  const n = validName(name); const D = resolve(rootId, rel, { write: 'into' });
  const R = resolve(rootId, joinRel(D.rel, n), { write: 'into' });
  if (await exists(R.abs)) throw new FlError('exists', 'Ya existe «' + n + '» aquí.', 409);
  try { await fsp.mkdir(R.abs); } catch (e) { throw new FlError('write', 'No se pudo crear la carpeta (' + (e.code || e.message) + ').', e.code === 'ENOENT' ? 404 : 500); }
  own(R.abs); return { ok: true, root: R.rootId, path: R.rel };
}
export async function newFile(rootId, rel, name, text = '') {
  const n = validName(name); const D = resolve(rootId, rel, { write: 'into' });
  const out = await writeText(rootId, joinRel(D.rel, n), text, { create: 'new' }); return out;
}

export async function rename(rootId, rel, newName, { force = false } = {}) {
  const n = validName(newName); const R = resolve(rootId, rel, { write: 'entry' }); if (!R.rel) throw new FlError('system', 'Una ubicación no se renombra.', 403);
  needForce(R.rootId, R.rel, force, 'mover');
  if (!(await exists(R.abs))) throw new FlError('not_found', 'Ya no existe.', 404);
  const to = joinRel(parentRel(R.rel), n); const T = resolve(rootId, to, { write: 'entry' });
  if (T.abs !== R.abs && await exists(T.abs)) { let same = false; try { const a = await fsp.lstat(R.abs), b = await fsp.lstat(T.abs); same = a.ino === b.ino && a.dev === b.dev; } catch { /* distintos */ } if (!same) throw new FlError('exists', 'Ya hay algo que se llama «' + n + '» aquí.', 409); }
  try { await fsp.rename(R.abs, T.abs); } catch (e) { throw new FlError('write', 'No se pudo renombrar (' + (e.code || e.message) + ').', 500); }
  return { ok: true, root: R.rootId, from: R.rel, path: T.rel };
}

async function moveAny(src, dst) {
  try { await fsp.rename(src, dst); }
  catch (e) { if (e.code !== 'EXDEV') throw e; await fsp.cp(src, dst, { recursive: true, errorOnExist: true, force: false, verbatimSymlinks: true }); await fsp.rm(src, { recursive: true, force: true }); }
}
/** Mover o copiar varios elementos a una carpeta. Devuelve qué fue a dónde (para deshacer) y qué no se pudo. */
export async function transfer(kind, items, destRoot, destRel, { force = false } = {}) {
  if (!Array.isArray(items) || !items.length) throw new FlError('empty', 'No hay nada seleccionado.');
  if (items.length > 2000) throw new FlError('too_many', 'Demasiados elementos de una vez (máximo 2.000).', 413);
  const D = resolve(destRoot, destRel, { write: 'into' }); let dst;
  try { dst = await fsp.stat(D.abs); } catch { throw new FlError('not_found', 'La carpeta de destino no existe.', 404); }
  if (!dst.isDirectory()) throw new FlError('not_dir', 'El destino no es una carpeta.', 400);
  const done = [], failed = []; const taken = new Set(); let realDest = D.abs; try { realDest = await fsp.realpath(D.abs); } catch { /* se queda */ }
  for (const it of items) {
    let label = it && it.path;
    try {
      const S = resolve(it.root, it.path, { write: kind === 'move' ? 'entry' : false }); label = S.rel; if (!S.rel) throw new FlError('system', 'Una ubicación entera no se mueve ni se copia.', 403);
      if (kind === 'move') needForce(S.rootId, S.rel, force, 'mover');
      if (isSensitive(S.rel) && kind === 'copy') throw new FlError('sensitive', 'Lleva credenciales: no se copia desde aquí.', 403);
      const lst = await fsp.lstat(S.abs).catch(() => null); if (!lst) throw new FlError('not_found', 'Ya no existe.', 404);
      if (lst.isDirectory()) { let realSrc = S.abs; try { realSrc = await fsp.realpath(S.abs); } catch { /* se queda */ } if (realDest === realSrc || realDest.startsWith(realSrc + path.sep)) throw new FlError('inside', 'No se puede ' + (kind === 'move' ? 'mover' : 'copiar') + ' una carpeta dentro de sí misma.', 400); }
      if (kind === 'move' && path.dirname(S.abs) === D.abs) { done.push({ root: S.rootId, from: S.rel, toRoot: D.rootId, to: S.rel, same: true }); continue; }
      const name = await uniqueName(D.abs, S.name, taken); taken.add(name); const target = path.join(D.abs, name);
      if (kind === 'move') await moveAny(S.abs, target);
      else { let skipped = 0; await fsp.cp(S.abs, target, { recursive: true, errorOnExist: true, force: false, verbatimSymlinks: true, filter: (a) => { const sub = path.relative(S.abs, a); const r = sub ? joinRel(S.rel, sub.split(path.sep).join('/')) : S.rel; if (hiddenFromLab(S.rootId, r) || isSensitive(r)) { skipped++; return false; } return true; } }); own(target, true); if (skipped) failed.push({ path: S.rel, error: skipped + ' archivo(s) con credenciales no se han copiado', soft: true }); }
      done.push({ root: S.rootId, from: S.rel, toRoot: D.rootId, to: joinRel(D.rel, name), k: lst.isDirectory() ? 'd' : 'f', renamed: name !== S.name ? name : undefined });
    } catch (e) { failed.push({ path: label, error: e instanceof FlError ? e.message : (e.code === 'ENOSPC' ? 'No queda espacio en el disco.' : String(e.code || e.message)), code: e.code, needs: e.extra && e.extra.needs }); }
  }
  return { ok: failed.filter((f) => !f.soft).length === 0, kind, done, failed, dest: { root: D.rootId, path: D.rel } };
}

/** Buscar por nombre dentro de una carpeta (todas las palabras, sin distinguir tildes ni mayúsculas). */
export async function search(rootId, rel, q, { max = 200, budgetMs = 1800, cap = 80000, hidden = false } = {}) {
  const words = norm(q).split(/\s+/).filter(Boolean).slice(0, 6); if (!words.length || words.join('').length < 2) throw new FlError('short', 'Escribe al menos dos letras.');
  const R = resolve(rootId, rel); const out = []; let scanned = 0, partial = false; const t0 = Date.now(); const queue = [{ abs: R.abs, rel: R.rel }];
  while (queue.length) {
    if (out.length >= max || scanned >= cap || Date.now() - t0 > budgetMs) { partial = queue.length > 0; break; }
    const d = queue.shift(); let names = []; try { names = await fsp.readdir(d.abs, { withFileTypes: true }); } catch { continue; }
    for (const n of names) {
      const r = joinRel(d.rel, n.name); if (hiddenFromLab(R.rootId, r)) continue; if (n.name.startsWith('.') && !hidden) continue; scanned++;
      const isDir = n.isDirectory(); const nn = norm(n.name);
      if (words.every((w) => nn.includes(w))) { const e = { root: R.rootId, path: r, n: n.name, k: isDir ? 'd' : 'f' }; if (!isDir) { e.t = typeOf(n.name); try { const st = await fsp.lstat(path.join(d.abs, n.name)); e.s = st.size; e.m = Math.floor(st.mtimeMs); } catch { /* se fue */ } } if (isSensitive(r)) e.x = 1; out.push(e); if (out.length >= max) { partial = true; break; } }
      if (isDir && !n.isSymbolicLink()) queue.push({ abs: path.join(d.abs, n.name), rel: r });
    }
  }
  return { ok: true, root: R.rootId, path: R.rel, q: String(q).slice(0, 80), results: out, scanned, partial };
}

/** Disco: libre y total (en bytes) de donde vive la instalación. */
export async function disk() {
  try { const s = await fsp.statfs(dataDir().replace(/\/data\/files$/, '')); return { free: Number(s.bavail) * Number(s.bsize), total: Number(s.blocks) * Number(s.bsize) }; } catch { return { free: null, total: null }; }
}

/** Antes de subir: nombres validados, sin chocar, y la ruta (relativa al proyecto) que usará el transporte de subidas. */
export async function uploadPlan(rootId, rel, files, { replace = false } = {}) {
  if (!Array.isArray(files) || !files.length) throw new FlError('empty', 'No hay archivos.');
  if (files.length > 500) throw new FlError('too_many', 'Demasiados archivos de una vez (máximo 500).', 413);
  const D = resolve(rootId, rel, { write: 'into' }); let st;
  try { st = await fsp.stat(D.abs); } catch { throw new FlError('not_found', 'La carpeta de destino no existe.', 404); }
  if (!st.isDirectory()) throw new FlError('not_dir', 'El destino no es una carpeta.', 400);
  const prefix = rootId === 'home' ? 'data/files/home' : ''; const taken = new Set(); const plan = []; let bytes = 0;
  for (const f of files) {
    const sub = String((f && f.dir) || '').split('/').filter(Boolean).map(validName);   /* subcarpetas de una carpeta soltada */
    const name = validName(f && f.name); const dirRel = joinRel(D.rel, ...sub); const dirAbs = path.join(D.abs, ...sub);
    if (sub.length) resolve(rootId, dirRel, { write: 'into' });
    const r0 = joinRel(dirRel, name); if (hiddenFromLab(rootId, r0)) throw new FlError('hidden', 'Ahí no se sube desde Files Lab.', 403);
    const key = dirRel + '/'; const final = replace ? name : await uniqueName(dirAbs, name, { has: (n) => taken.has(key + n) }); taken.add(key + final);
    const relFinal = joinRel(dirRel, final); if (sysLevel(rootId, relFinal) === 'fijo') throw new FlError('system', '«' + final + '» es una pieza de Bytgon: no se sustituye desde aquí.', 403);
    bytes += Math.max(0, Number(f.size) || 0);
    plan.push({ name: final, was: final !== name ? name : undefined, path: relFinal, upload: joinRel(prefix, relFinal), exists: replace && await exists(path.join(dirAbs, name)) });
  }
  const dk = await disk(); if (dk.free != null && bytes > dk.free - 300 * 1024 * 1024) throw new FlError('disk', 'No hay sitio: hacen falta ' + Math.ceil(bytes / 1048576) + ' MB y quedan ' + Math.floor(dk.free / 1048576) + ' MB libres.', 507);
  return { ok: true, root: rootId, path: D.rel, plan, bytes };
}

export default { LIST_MAX, list, info, du, readText, writeText, uniqueName, mkdir, newFile, rename, transfer, search, disk, versions, versionRestore, uploadPlan };
