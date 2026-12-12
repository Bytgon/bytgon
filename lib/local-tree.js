// lib/local-tree.js — Bytgon Files Lab v54
// ============================================================================
// Árbol LOCAL del proyecto (VPS o Desktop): listar, leer, escribir, borrar,
// renombrar — con las MISMAS reglas de la casa:
//   · JAMÁS en Vercel/serverless (assertLocalAllowed).
//   · Rutas selladas dentro de ROOT (nada de .. ni absolutas).
//   · Ignora .git / node_modules / .bytgon-video / .bytgon-sync igual que
//     lib/bytgon-sync.js.
//   · COPIA DE SEGURIDAD automática en .bytgon-sync/backup/<ts>__files-lab/
//     antes de sobrescribir o borrar. Nada se pierde jamás.
// Lo usan /api/admin-repo.js (UI Files Lab) y /api/admin-ai.js (tool local_files).
// ============================================================================

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { isServerless, envLabel } from './vps-detect.js';

export function localRoot() {
  return process.env.BYTGON_PROJECT_ROOT || process.cwd();
}

export function assertLocalAllowed(opName = 'local_files') {
  if (isServerless()) {
    const e = new Error(`"${opName}" opera sobre el árbol LOCAL (VPS/Desktop) y este proceso corre en ${envLabel()}. Ábrelo desde el dominio del VPS o usa las herramientas de GitHub.`);
    e.code = 'NOT_LOCAL';
    throw e;
  }
}

const IGNORE_SEGMENTS = ['.git', 'node_modules', '.bytgon-video', '.bytgon-sync'];
const IGNORE_PREFIXES = ['desktop/node_modules/', 'desktop/dist/', 'memory/.desktop/'];
export function localIgnored(rel) {
  const p = String(rel || '').replace(/\\/g, '/');
  if (IGNORE_PREFIXES.some((x) => p.startsWith(x))) return true;
  const segs = p.split('/');
  return segs.some((s) => IGNORE_SEGMENTS.includes(s));
}

export function cleanRel(p) { return String(p || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, ''); }

export function safeLocalAbs(rel) {
  const clean = cleanRel(rel);
  if (clean.includes('..') || path.isAbsolute(clean)) return null;
  const root = path.normalize(localRoot());
  const abs = path.normalize(path.join(root, clean));
  if (!abs.startsWith(root)) return null;
  return abs;
}

/* --------------------------- propietario correcto --------------------------- */
/* v170 — El servicio systemd corre como ROOT, pero el árbol es de bytgon:bytgon.
 * Sin esto, cada archivo escrito/subido quedaba propiedad de root (el dueño no
 * podía tocarlo por FTP/scp). Tras escribir, devolvemos el archivo al uid/gid
 * DUEÑO DE LA RAÍZ del proyecto — solo cuando el proceso es root; en cualquier
 * otro caso es un no-op inocuo. */
let _rootOwnerIds = null;
export function projectOwnerIds() {
  if (_rootOwnerIds) return _rootOwnerIds;
  try { const st = fs.statSync(localRoot()); _rootOwnerIds = { uid: st.uid, gid: st.gid }; }
  catch { _rootOwnerIds = { uid: -1, gid: -1 }; }
  return _rootOwnerIds;
}
export function chownToRootOwner(absPath, { recursive = false } = {}) {
  try {
    if (typeof process.getuid !== 'function' || process.getuid() !== 0) return { ok: true, skipped: 'not-root' };
    const { uid, gid } = projectOwnerIds();
    if (uid < 0) return { ok: false, skipped: 'no-root-stat' };
    const apply = (p) => { try { fs.chownSync(p, uid, gid); } catch {} };
    apply(absPath);
    if (recursive) {
      let st; try { st = fs.statSync(absPath); } catch { st = null; }
      if (st && st.isDirectory()) {
        const stack = [absPath];
        while (stack.length) {
          const d = stack.pop();
          let names = []; try { names = fs.readdirSync(d); } catch { continue; }
          for (const n of names) {
            const c = path.join(d, n); apply(c);
            try { if (fs.statSync(c).isDirectory()) stack.push(c); } catch {}
          }
        }
      }
    }
    return { ok: true, uid, gid };
  } catch (e) { return { ok: false, error: String(e?.message || e) }; }
}

/* --------------------------- backups --------------------------- */

let _backupDirCache = null;
function backupDir() {
  if (_backupDirCache) return _backupDirCache;
  const ts = new Date().toISOString().replace(/[:.]/g, '-');
  _backupDirCache = path.join(localRoot(), '.bytgon-sync', 'backup', ts + '__files-lab');
  return _backupDirCache;
}
export function backupLocal(rel) {
  const abs = safeLocalAbs(rel);
  if (!abs || !fs.existsSync(abs) || !fs.statSync(abs).isFile()) return null;
  const dest = path.join(backupDir(), cleanRel(rel).split('/').join(path.sep));
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(abs, dest);
  return dest;
}

/* ---------------------------- lectura ---------------------------- */

function gitBlobShaOf(buf) {
  // sha1 estilo git para poder comparar contra los sha de GitHub
  const h = crypto.createHash('sha1');
  h.update(`blob ${buf.length}\0`); h.update(buf);
  return h.digest('hex');
}

export function localList(rel = '') {
  assertLocalAllowed('local_list');
  const dirRel = cleanRel(rel);
  const abs = dirRel ? safeLocalAbs(dirRel) : localRoot();
  if (!abs || !fs.existsSync(abs)) { const e = new Error('Carpeta no encontrada: /' + dirRel); e.status = 404; throw e; }
  if (!fs.statSync(abs).isDirectory()) { const e = new Error('No es una carpeta: /' + dirRel); e.status = 400; throw e; }
  const items = [];
  for (const name of fs.readdirSync(abs)) {
    const childRel = dirRel ? `${dirRel}/${name}` : name;
    if (localIgnored(childRel)) continue;
    let st; try { st = fs.statSync(path.join(abs, name)); } catch { continue; }
    if (st.isDirectory()) items.push({ name, path: childRel, type: 'dir', size: 0, mtime: st.mtimeMs });
    else items.push({ name, path: childRel, type: 'file', size: st.size, mtime: st.mtimeMs });
  }
  items.sort((a, b) => a.type !== b.type ? (a.type === 'dir' ? -1 : 1) : a.name.localeCompare(b.name, undefined, { numeric: true }));
  return { ok: true, env: envLabel(), root: localRoot(), path: dirRel, items };
}

export function localTree(rel = '', maxFiles = 20000) {
  assertLocalAllowed('local_tree');
  const out = [];
  const start = cleanRel(rel);
  // v56.1: BFS (antes era DFS con pop). Con árboles gigantes, si hay que cortar
  // en maxFiles, el corte deja COMPLETA la parte alta del árbol (todas las
  // carpetas del nivel raíz listadas) en vez de dejar ramas enteras a 0.
  const queue = [start];
  let qi = 0;
  while (qi < queue.length && out.length < maxFiles) {
    const dirRel = queue[qi++];
    const dirAbs = dirRel ? safeLocalAbs(dirRel) : localRoot();
    if (!dirAbs) continue;
    let names = []; try { names = fs.readdirSync(dirAbs); } catch { continue; }
    for (const name of names) {
      const childRel = dirRel ? `${dirRel}/${name}` : name;
      if (localIgnored(childRel)) continue;
      let st; try { st = fs.statSync(path.join(dirAbs, name)); } catch { continue; }
      if (st.isDirectory()) { queue.push(childRel); out.push({ path: childRel, type: 'dir', size: 0, mtime: st.mtimeMs }); }
      else out.push({ path: childRel, type: 'file', size: st.size, mtime: st.mtimeMs }); /* v69: mtime para ordenar por fecha */
    }
  }
  return { ok: true, env: envLabel(), path: start, truncated: out.length >= maxFiles, items: out };
}

export function localReadFile(rel, { maxBytes = 30 * 1024 * 1024 } = {}) {
  assertLocalAllowed('local_read');
  const abs = safeLocalAbs(rel);
  if (!abs || !fs.existsSync(abs)) { const e = new Error('No encontrado: /' + cleanRel(rel)); e.status = 404; throw e; }
  const st = fs.statSync(abs);
  if (!st.isFile()) { const e = new Error('No es un archivo: /' + cleanRel(rel)); e.status = 400; throw e; }
  if (st.size > maxBytes) { const e = new Error(`Archivo demasiado grande (${st.size} bytes) para leerlo por API.`); e.status = 413; throw e; }
  const buf = fs.readFileSync(abs);
  let text = null;
  if (!buf.includes(0)) { try { text = buf.toString('utf8'); } catch {} }
  return { ok: true, path: cleanRel(rel), size: st.size, mtime: st.mtimeMs, sha: gitBlobShaOf(buf), base64: buf.toString('base64'), text, binary: text === null };
}

export function localStat(rel) {
  assertLocalAllowed('local_stat');
  const abs = safeLocalAbs(rel);
  if (!abs || !fs.existsSync(abs)) return { ok: true, exists: false, path: cleanRel(rel) };
  const st = fs.statSync(abs);
  if (st.isDirectory()) return { ok: true, exists: true, type: 'dir', path: cleanRel(rel) };
  let sha = null;
  try { if (st.size < 50 * 1024 * 1024) sha = gitBlobShaOf(fs.readFileSync(abs)); } catch {}
  return { ok: true, exists: true, type: 'file', size: st.size, mtime: st.mtimeMs, sha, path: cleanRel(rel) };
}

/* ---------------------------- escritura ---------------------------- */

/** files: [{ path, content?|base64?, delete? }] · onConflict:'overwrite'|'skip' */
export function localWriteFiles(files, { onConflict = 'overwrite', backup = true } = {}) {
  assertLocalAllowed('local_write');
  const added = [], updated = [], removed = [], skipped = [], backedUp = [];
  for (const f of files || []) {
    const rel = cleanRel(f?.path);
    if (!rel || localIgnored(rel)) { skipped.push(rel || '(vacío)'); continue; }
    const abs = safeLocalAbs(rel);
    if (!abs) { skipped.push(rel); continue; }
    const exists = fs.existsSync(abs) && fs.statSync(abs).isFile();
    if (f.delete) {
      if (exists) { if (backup) { const b = backupLocal(rel); if (b) backedUp.push(rel); } fs.unlinkSync(abs); removed.push(rel); }
      continue;
    }
    if (exists && onConflict === 'skip') { skipped.push(rel); continue; }
    const buf = typeof f.base64 === 'string'
      ? Buffer.from(f.base64.replace(/\s+/g, ''), 'base64')
      : Buffer.from(String(f.content ?? ''), 'utf8');
    if (exists && backup) { const b = backupLocal(rel); if (b) backedUp.push(rel); }
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, buf);
    chownToRootOwner(abs); /* v170 — el dueño (no root) manda sobre lo escrito */
    (exists ? updated : added).push(rel);
  }
  return { ok: true, env: envLabel(), added, updated, removed, skipped, backedUp, backup_dir: backedUp.length ? backupDir() : null };
}

export function localMkdir(rel) {
  assertLocalAllowed('local_mkdir');
  const abs = safeLocalAbs(rel);
  if (!abs) { const e = new Error('Ruta inválida'); e.status = 400; throw e; }
  fs.mkdirSync(abs, { recursive: true });
  return { ok: true, created: cleanRel(rel) };
}

export function localRename(from, to) {
  assertLocalAllowed('local_rename');
  const a = safeLocalAbs(from), b = safeLocalAbs(to);
  if (!a || !b) { const e = new Error('Ruta inválida'); e.status = 400; throw e; }
  if (!fs.existsSync(a)) { const e = new Error('No encontrado: /' + cleanRel(from)); e.status = 404; throw e; }
  if (fs.existsSync(b)) backupLocal(to);
  fs.mkdirSync(path.dirname(b), { recursive: true });
  fs.renameSync(a, b);
  return { ok: true, from: cleanRel(from), to: cleanRel(to) };
}

/* v68 — 🗑 PAPELERA INSTANTÁNEA: borrar "de golpe" como en la consola.
 * En vez de borrar archivo a archivo (lento con carpetas gigantes), un solo
 * rename mueve TODO a .bytgon-sync/trash/<ts>__<ruta> al instante — y sigue
 * siendo recuperable (muévelo de vuelta, o vacía la papelera desde la
 * 🖥 Terminal: rm -rf .bytgon-sync/trash/*). */
export function localTrash(rel) {
  assertLocalAllowed('local_trash');
  const abs = safeLocalAbs(rel);
  if (!abs || !fs.existsSync(abs)) { const e = new Error('No encontrado: /' + cleanRel(rel)); e.status = 404; throw e; }
  const ts = new Date().toISOString().replace(/[:.]/g, '-');
  const base = path.join(localRoot(), '.bytgon-sync', 'trash');
  fs.mkdirSync(base, { recursive: true });
  const dest = path.join(base, ts + '__' + cleanRel(rel).split('/').join('__'));
  fs.renameSync(abs, dest);
  return {
    ok: true, trashed: cleanRel(rel), to: '.bytgon-sync/trash/' + path.basename(dest),
    note: '🗑 Movido a la papelera AL INSTANTE (rename). Recuperable moviéndolo de vuelta; vacía la papelera desde la 🖥 Terminal cuando quieras.',
  };
}

/* v140 — 🗑 PAPELERA VISIBLE: listar, restaurar y vaciar la papelera
 * (.bytgon-sync/trash) desde el Files Lab, como la papelera de un PC.
 * Los nombres son <ts>__<ruta__con__dobles__guiones>: aquí se devuelve
 * también la ruta original parseada y el momento exacto del borrado. */
function trashBase() { return path.join(localRoot(), '.bytgon-sync', 'trash'); }
function trashSafeName(name) {
  const n = String(name || '');
  if (!n || n.includes('/') || n.includes('\\') || n.includes('..')) { const e = new Error('Nombre de papelera inválido'); e.status = 400; throw e; }
  return n;
}
export function parseTrashName(name) {
  const m = /^(\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z)__(.+)$/.exec(String(name || ''));
  if (!m) return { ts: null, orig: null };
  const iso = m[1].replace(/^(\d{4}-\d{2}-\d{2}T\d{2})-(\d{2})-(\d{2})-(\d{3})Z$/, '$1:$2:$3.$4Z');
  const t = Date.parse(iso);
  return { ts: Number.isFinite(t) ? t : null, orig: m[2].split('__').join('/') };
}
function duQuick(abs, cap = 30000) { /* peso real con tope de entradas */
  let total = 0, files = 0, dirs = 0; const stack = [abs];
  while (stack.length && (files + dirs) < cap) {
    const d = stack.pop(); let names = []; try { names = fs.readdirSync(d); } catch { continue; }
    for (const n of names) {
      if ((files + dirs) >= cap) break;
      const a = path.join(d, n); let st; try { st = fs.lstatSync(a); } catch { continue; }
      if (st.isDirectory()) { dirs++; stack.push(a); } else { files++; total += st.size; }
    }
  }
  return { total, files, dirs, capped: (files + dirs) >= cap };
}
export function localTrashList() {
  assertLocalAllowed('local_trash_list');
  const base = trashBase();
  if (!fs.existsSync(base)) return { ok: true, env: envLabel(), items: [], total: 0 };
  const items = []; let total = 0;
  for (const name of fs.readdirSync(base)) {
    let st; try { st = fs.lstatSync(path.join(base, name)); } catch { continue; }
    const meta = parseTrashName(name);
    let size = st.isFile() ? st.size : 0, entries = null;
    if (st.isDirectory()) { const du = duQuick(path.join(base, name)); size = du.total; entries = du.files + (du.capped ? '+' : ''); }
    total += size;
    items.push({
      name, path: '.bytgon-sync/trash/' + name, type: st.isDirectory() ? 'dir' : 'file',
      size, entries, mtime: st.mtimeMs, deletedAt: meta.ts || st.mtimeMs, orig: meta.orig,
    });
  }
  items.sort((a, b) => (b.deletedAt || 0) - (a.deletedAt || 0));
  return { ok: true, env: envLabel(), items, total };
}
export function localTrashRestore(name, to) {
  assertLocalAllowed('local_trash_restore');
  const n = trashSafeName(name);
  const src = path.join(trashBase(), n);
  if (!fs.existsSync(src)) { const e = new Error('No está en la papelera: ' + n); e.status = 404; throw e; }
  const meta = parseTrashName(n);
  const destRel = cleanRel(to || meta.orig || '');
  if (!destRel) { const e = new Error('No reconozco la ruta original — indica a dónde restaurarlo.'); e.status = 400; throw e; }
  const destAbs = safeLocalAbs(destRel);
  if (!destAbs) { const e = new Error('Ruta de restauración inválida: ' + destRel); e.status = 400; throw e; }
  if (fs.existsSync(destAbs)) { const e = new Error('Ya existe /' + destRel + ' — restáuralo con otro nombre o aparta el actual.'); e.status = 409; throw e; }
  fs.mkdirSync(path.dirname(destAbs), { recursive: true });
  fs.renameSync(src, destAbs);
  return { ok: true, restored: destRel, from: '.bytgon-sync/trash/' + n, note: '♻ Restaurado al instante (rename).' };
}
export function localTrashEmpty(names) {
  assertLocalAllowed('local_trash_empty');
  const base = trashBase();
  if (!fs.existsSync(base)) return { ok: true, removed: 0 };
  const list = Array.isArray(names) && names.length ? names.map(trashSafeName) : fs.readdirSync(base);
  let removed = 0;
  for (const n of list) {
    const a = path.join(base, n);
    try { if (fs.existsSync(a)) { fs.rmSync(a, { recursive: true, force: true }); removed++; } } catch {}
  }
  return { ok: true, removed, note: removed ? '🧨 Borrado definitivo (esto sí es para siempre).' : 'Nada que borrar.' };
}

export function localDelete(rel) {
  assertLocalAllowed('local_delete');
  const abs = safeLocalAbs(rel);
  if (!abs || !fs.existsSync(abs)) { const e = new Error('No encontrado: /' + cleanRel(rel)); e.status = 404; throw e; }
  const st = fs.statSync(abs);
  if (st.isDirectory()) {
    // backup de todos los archivos de la carpeta antes de borrarla
    const t = localTree(cleanRel(rel));
    for (const it of t.items) if (it.type === 'file') backupLocal(it.path);
    fs.rmSync(abs, { recursive: true, force: true });
    return { ok: true, deleted: cleanRel(rel), type: 'dir', backedUp: t.items.filter(i => i.type === 'file').length, backup_dir: backupDir() };
  }
  backupLocal(rel);
  fs.unlinkSync(abs);
  return { ok: true, deleted: cleanRel(rel), type: 'file', backup_dir: backupDir() };
}
