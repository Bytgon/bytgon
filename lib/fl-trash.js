// lib/fl-trash.js — v218 · FILES LAB 2: la PAPELERA con ficha (y la antigua, que se sigue viendo y restaurando)
// =====================================================================================================================
// La papelera del clásico guardaba la ruta original DENTRO del nombre (`<fecha>__ruta__con__dobles__guiones`): un archivo con
// «__» en su nombre volvía a otra ruta (`scripts/__init__.py` → `scripts//init/.py`) y una ruta profunda no cabía en un nombre
// (255 bytes) y no se podía tirar. Aquí cada elemento tirado es una carpeta `data/files/trash/<id>/` con:
//     item        el archivo o la carpeta, tal cual (movido, no copiado: instantáneo y sin gastar disco)
//     meta.json   { root, path, name, k, at, size, files }
// Restaurar lo devuelve a su sitio; si allí ya hay otra cosa, vuelve como «nombre (restaurado)» — nunca pisa.
// Lo que hay en la papelera antigua (.bytgon-sync/trash) se enseña marcado «antigua» y se restaura con su propio método.
// =====================================================================================================================
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { FlError, resolve, dataDir, roots, sysLevel, isSensitive, joinRel, parentRel } from './fl-paths.js';
import { du, uniqueName } from './fl-fs.js';
import { localTrashList, localTrashRestore, localTrashEmpty } from './local-tree.js';

const base = () => path.join(dataDir(), 'trash');
const okId = (id) => /^[a-z0-9]{10,40}$/.test(String(id || ''));
const exists = async (p) => { try { await fsp.lstat(p); return true; } catch { return false; } };

/** Tira elementos a la papelera. Devuelve { done:[{ id, root, path }], failed:[…] }. */
export async function trash(items, { force = false } = {}) {
  if (!Array.isArray(items) || !items.length) throw new FlError('empty', 'No hay nada seleccionado.');
  if (items.length > 2000) throw new FlError('too_many', 'Demasiados elementos de una vez (máximo 2.000).', 413);
  const done = [], failed = [];
  for (const it of items) {
    let label = it && it.path;
    try {
      const R = resolve(it.root, it.path, { write: 'entry' }); label = R.rel; if (!R.rel) throw new FlError('system', 'Una ubicación entera no se tira.', 403);
      const sl = sysLevel(R.rootId, R.rel);
      if (sl === 'fijo') throw new FlError('system', '«' + R.rel + '» es una pieza de Bytgon: no se tira desde aquí.', 403);
      if (sl && !force) throw new FlError('confirm', 'Está dentro de una carpeta del sistema de Bytgon. Confírmalo para tirarlo.', 409, { needs: 'force' });
      if (isSensitive(R.rel) && !force) throw new FlError('confirm', 'Lleva credenciales: si lo tiras, lo que lo usa dejará de funcionar. Confírmalo para tirarlo.', 409, { needs: 'force' });
      const lst = await fsp.lstat(R.abs).catch(() => null); if (!lst) throw new FlError('not_found', 'Ya no existe.', 404);
      const isDir = lst.isDirectory(); let size = lst.size, files = isDir ? 0 : 1;
      if (isDir) { const d = await du(R.abs, { cap: 20000, budgetMs: 600 }); size = d.total; files = d.files + (d.capped ? '+' : ''); }
      const id = Date.now().toString(36) + crypto.randomBytes(5).toString('hex'); const dir = path.join(base(), id);
      await fsp.mkdir(dir, { recursive: true });
      await fsp.writeFile(path.join(dir, 'meta.json'), JSON.stringify({ root: R.rootId, path: R.rel, name: R.name, k: isDir ? 'd' : 'f', at: Date.now(), size, files }), { mode: 0o600 });
      try { await fsp.rename(R.abs, path.join(dir, 'item')); }
      catch (e) { if (e.code !== 'EXDEV') { await fsp.rm(dir, { recursive: true, force: true }); throw e; } await fsp.cp(R.abs, path.join(dir, 'item'), { recursive: true, verbatimSymlinks: true }); await fsp.rm(R.abs, { recursive: true, force: true }); }
      done.push({ id, root: R.rootId, path: R.rel, k: isDir ? 'd' : 'f' });
    } catch (e) { failed.push({ path: label, error: e instanceof FlError ? e.message : String(e.code || e.message), code: e.code, needs: e.extra && e.extra.needs }); }
  }
  return { ok: failed.length === 0, done, failed };
}

/** Lo que hay en la papelera (la nueva y la antigua), lo más reciente primero. */
export async function list() {
  const items = []; let total = 0; let names = [];
  try { names = await fsp.readdir(base()); } catch { /* vacía */ }
  for (const id of names) {
    if (!okId(id)) continue;
    try { const m = JSON.parse(await fsp.readFile(path.join(base(), id, 'meta.json'), 'utf8')); if (!(await exists(path.join(base(), id, 'item')))) continue;
      items.push({ id, root: m.root, path: m.path, name: m.name || String(m.path).split('/').pop(), k: m.k === 'd' ? 'd' : 'f', at: Number(m.at) || 0, size: Number(m.size) || 0, files: m.files }); total += Number(m.size) || 0; } catch { /* ficha rota: se ignora, no se borra */ }
  }
  let legacy = 0;
  try { const old = localTrashList(); for (const o of (old.items || [])) { items.push({ id: 'old:' + o.name, legacy: true, root: 'project', path: o.orig || o.name, name: (o.orig || o.name).split('/').pop(), k: o.type === 'dir' ? 'd' : 'f', at: o.deletedAt || 0, size: o.size || 0, files: o.entries }); total += o.size || 0; legacy++; } } catch { /* sin papelera antigua (o serverless) */ }
  items.sort((a, b) => (b.at || 0) - (a.at || 0));
  return { ok: true, items, total, legacy };
}

/** Devuelve un elemento a su sitio. Si allí ya hay algo, vuelve con otro nombre (no pisa). */
export async function restore(id) {
  if (String(id || '').startsWith('old:')) {
    const name = String(id).slice(4);
    try { const r = localTrashRestore(name); return { ok: true, root: 'project', path: r.restored, legacy: true }; }
    catch (e) { if (e.status !== 409) throw new FlError('restore', e.message || 'No se pudo restaurar.', e.status || 500);
      /* ya hay algo en su sitio: vuelve con otro nombre */
      const orig = (localTrashList().items || []).find((x) => x.name === name); const o = (orig && orig.orig) || name; const P = resolve('project', parentRel(o), { write: 'into' });
      const nn = await uniqueName(P.abs, restoredName(o.split('/').pop())); const r = localTrashRestore(name, joinRel(P.rel, nn)); return { ok: true, root: 'project', path: r.restored, legacy: true, renamed: nn }; }
  }
  if (!okId(id)) throw new FlError('id', 'Elemento de papelera no válido.');
  const dir = path.join(base(), id); let m;
  try { m = JSON.parse(await fsp.readFile(path.join(dir, 'meta.json'), 'utf8')); } catch { throw new FlError('not_found', 'Ya no está en la papelera.', 404); }
  if (!roots()[m.root]) throw new FlError('root', 'No reconozco de dónde venía.', 400);
  const parent = parentRel(m.path); const P = resolve(m.root, parent, { write: 'into' });
  await fsp.mkdir(P.abs, { recursive: true });
  let name = String(m.path).split('/').pop(); let renamed;
  if (await exists(path.join(P.abs, name))) { name = await uniqueName(P.abs, restoredName(name)); renamed = name; }
  const src = path.join(dir, 'item');
  try { await fsp.rename(src, path.join(P.abs, name)); }
  catch (e) { if (e.code !== 'EXDEV') throw new FlError('restore', 'No se pudo restaurar (' + (e.code || e.message) + ').', 500); await fsp.cp(src, path.join(P.abs, name), { recursive: true, verbatimSymlinks: true, errorOnExist: true, force: false }); }
  await fsp.rm(dir, { recursive: true, force: true });
  return { ok: true, root: m.root, path: joinRel(P.rel, name), k: m.k, renamed };
}
function restoredName(name) { const i = name.lastIndexOf('.'); return i > 0 ? name.slice(0, i) + ' (restaurado)' + name.slice(i) : name + ' (restaurado)'; }

/** Borra para siempre lo indicado (o todo, con `all`). Es lo único de Files Lab 2 que no tiene vuelta atrás. */
export async function purge(ids, { all = false } = {}) {
  let removed = 0, bytes = 0; const cur = await list();
  const pick = all ? cur.items : cur.items.filter((x) => Array.isArray(ids) && ids.includes(x.id));
  const old = [];
  for (const it of pick) {
    if (it.legacy) { old.push(String(it.id).slice(4)); bytes += it.size || 0; continue; }
    if (!okId(it.id)) continue;
    try { await fsp.rm(path.join(base(), it.id), { recursive: true, force: true }); removed++; bytes += it.size || 0; } catch { /* se intenta el resto */ }
  }
  if (old.length) { try { removed += localTrashEmpty(old).removed || 0; } catch { /* serverless */ } }
  return { ok: true, removed, bytes };
}

export default { trash, list, restore, purge };
