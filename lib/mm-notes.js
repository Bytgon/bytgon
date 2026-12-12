// lib/mm-notes.js — 🐲 Bytgon · v205 «Memoria 2» · NOTAS: un cuaderno de archivos Markdown enlazados (memory/notes/)
// =====================================================================================================================
// Antes, crear o borrar una nota era un commit en GitHub (o su emulación), no había forma de renombrarla sin romper
// los enlaces, ni papelera, ni se veía qué otras notas hablaban de ella.
//
// Ahora las notas son archivos .md normales en el disco de la central (se pueden abrir tal cual con Obsidian o con
// cualquier editor), con cabecera opcional (title, tags, aliases, pinned, created) y:
//   · [[enlaces]] que se resuelven por título, alias o nombre de archivo; al cambiar el título de una nota se
//     actualizan los enlaces de las demás;
//   · ENLACES ENTRANTES (quién la cita, con la línea) y MENCIONES SIN ENLAZAR (quién la nombra sin enlazarla);
//   · #etiquetas (en la cabecera o en el texto), notas fijadas, nota diaria, plantillas;
//   · PAPELERA: borrar mueve el archivo a memory/notes/.trash/ y se puede recuperar;
//   · control de versión sencillo al guardar: si el archivo cambió desde que se abrió, no se pisa.
// Síncrono y sin dependencias; la lista se cachea por tamaño y fecha de cada archivo.
// =====================================================================================================================
import fs from 'node:fs';
import path from 'node:path';
import T from './mm-text.js';
import ST from './mm-store.js';

export const NOTES_BUILD = 205;
const DIR = () => ST.P.notes();
const TRASH = () => path.join(DIR(), '.trash');
const MAX_BYTES = 1024 * 1024;
export class NoteError extends Error { constructor(msg, status = 400) { super(msg); this.status = status; } }

/** ruta relativa segura dentro del cuaderno, siempre .md */
export function safeRel(p) {
  let s = String(p || '').replace(/\\/g, '/').replace(/^memory\/notes\//, '').replace(/^\/+/, '').trim();
  if (!s || s.includes('\0')) throw new NoteError('Ruta de nota no válida');
  const parts = s.split('/').filter(Boolean); if (parts.some((x) => x === '..' || x === '.' || x.startsWith('.'))) throw new NoteError('Ruta de nota no válida');
  s = parts.join('/'); if (!/\.(md|markdown|txt)$/i.test(s)) s += '.md'; if (s.length > 240) throw new NoteError('Nombre demasiado largo');
  return s;
}
const absOf = (rel) => path.join(DIR(), rel);
const relPub = (rel) => 'memory/notes/' + rel;

/* ───────────── lectura con caché ───────────── */
const CACHE = { at: 0, files: new Map(), list: null, sig: '' };
function walk(dir, rel, out, depth = 0) { let ents; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; } for (const e of ents) { if (e.name.startsWith('.')) continue; const r = rel ? rel + '/' + e.name : e.name; if (e.isDirectory()) { if (depth < 6) walk(path.join(dir, e.name), r, out, depth + 1); } else if (e.isFile() && /\.(md|markdown|txt)$/i.test(e.name)) out.push(r); } }
function parse(rel, raw, st) {
  const fm = T.frontmatter(raw); const base = path.basename(rel).replace(/\.[^.]+$/, ''); const title = T.titleOf(raw, base.replace(/[-_]+/g, ' '));
  const fmTags = (Array.isArray(fm.data.tags) ? fm.data.tags : (fm.data.tags ? String(fm.data.tags).split(/[,\s]+/) : [])).map((x) => T.norm(String(x)).replace(/^#/, '')).filter(Boolean);
  const tags = [...new Set([...fmTags, ...T.tagsOf(fm.body)])]; const aliases = (Array.isArray(fm.data.aliases) ? fm.data.aliases : (fm.data.aliases ? [fm.data.aliases] : [])).map(String).filter(Boolean);
  const links = T.wikilinks(fm.body); const plain = fm.body.replace(/^\s{0,3}#\s+.+$/m, '').replace(/```[\s\S]*?```/g, ' ').replace(/[#>*_`\[\]]/g, '').replace(/\s+/g, ' ').trim();
  return { rel, path: relPub(rel), title, tags, aliases, pinned: fm.data.pinned === true || fm.data.pinned === 'true', created: fm.data.created || '', url: fm.data.url || '', updated: Math.round(st.mtimeMs), size: st.size, excerpt: plain.slice(0, 220), words: plain ? plain.split(' ').length : 0, links, folder: rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '', _raw: raw, _body: fm.body, _data: fm.data, _norm: null };
}
function scan(force = false) {
  const now = Date.now(); if (!force && CACHE.list && now - CACHE.at < 1200) return CACHE;
  const rels = []; walk(DIR(), '', rels); const seen = new Set(); let changed = false;
  for (const rel of rels) { seen.add(rel); let st; try { st = fs.statSync(absOf(rel)); } catch { continue; } const sigv = st.size + ':' + Math.round(st.mtimeMs); const cur = CACHE.files.get(rel); if (cur && cur.sig === sigv) continue; if (st.size > MAX_BYTES) continue; let raw; try { raw = fs.readFileSync(absOf(rel), 'utf8'); } catch { continue; } CACHE.files.set(rel, { sig: sigv, note: parse(rel, raw, st) }); changed = true; }
  for (const rel of [...CACHE.files.keys()]) if (!seen.has(rel)) { CACHE.files.delete(rel); changed = true; }
  if (changed || !CACHE.list) { CACHE.list = [...CACHE.files.values()].map((x) => x.note); CACHE.resolve = null; CACHE.sig = String(now); }
  CACHE.at = now; return CACHE;
}
/* de «cómo se la puede llamar» a la nota */
function resolver() {
  const c = scan(); if (c.resolve) return c.resolve; const m = new Map();
  const put = (k, n) => { k = T.norm(String(k || '')).replace(/\s+/g, ' ').trim(); if (k && !m.has(k)) m.set(k, n); };
  for (const n of c.list) { put(n.title, n); put(n.rel.replace(/\.[^.]+$/, ''), n); put(path.basename(n.rel).replace(/\.[^.]+$/, ''), n); put(path.basename(n.rel).replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' '), n); for (const a of n.aliases) put(a, n); }
  c.resolve = m; return m;
}
export function resolve(target) { const k = T.norm(String(target || '')).replace(/\s+/g, ' ').trim(); return resolver().get(k) || resolver().get(k.replace(/[-_]+/g, ' ')) || null; }
const meta = (n) => ({ path: n.path, rel: n.rel, title: n.title, tags: n.tags, aliases: n.aliases, pinned: n.pinned, created: n.created, updated: n.updated, size: n.size, words: n.words, excerpt: n.excerpt, folder: n.folder, links: n.links.length, url: n.url || undefined });

/* ───────────── consultas ───────────── */
export function list({ q = '', tag = '', folder = null, sort = 'updated' } = {}) {
  let l = scan().list; const nq = T.norm(q).trim();
  if (tag) l = l.filter((n) => n.tags.includes(T.norm(tag).replace(/^#/, ''))); if (folder != null && folder !== '') l = l.filter((n) => n.folder === folder || n.folder.startsWith(folder + '/'));
  if (nq) l = l.filter((n) => T.norm(n.title).includes(nq) || T.norm(n._body).includes(nq) || n.tags.some((t) => t.includes(nq)));
  l = l.slice().sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || (sort === 'title' ? a.title.localeCompare(b.title, 'es') : sort === 'created' ? String(b.created).localeCompare(String(a.created)) || b.updated - a.updated : b.updated - a.updated));
  return l.map(meta);
}
export function tags() { const m = new Map(); for (const n of scan().list) for (const t of n.tags) m.set(t, (m.get(t) || 0) + 1); return [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([tag, n]) => ({ tag, n })); }
export function folders() { const s = new Set(); for (const n of scan().list) { let f = n.folder; while (f) { s.add(f); f = f.includes('/') ? f.slice(0, f.lastIndexOf('/')) : ''; } } return [...s].sort(); }
export const count = () => scan().list.length;
function lineOf(body, at) { const a = body.lastIndexOf('\n', at - 1) + 1; let b = body.indexOf('\n', at); if (b < 0) b = body.length; return body.slice(a, b).trim().slice(0, 240); }
/** La nota entera con sus enlaces salientes resueltos, quién la enlaza y quién la menciona sin enlazarla. */
export function get(p) {
  const rel = safeRel(p); const c = scan(); const hit = c.files.get(rel); if (!hit) throw new NoteError('Esa nota ya no existe', 404); const n = hit.note;
  const out = []; const seen = new Set();
  for (const l of n.links) { const k = T.norm(l.target); if (seen.has(k)) continue; seen.add(k); const t = resolve(l.target); out.push({ target: l.target, path: t ? t.path : null, title: t ? t.title : l.target, exists: !!t }); }
  const backlinks = [], mentions = []; const names = [n.title, ...n.aliases].map((x) => T.norm(x).replace(/\s+/g, ' ').trim()).filter((x) => x.length >= 4);
  for (const o of c.list) {
    if (o === n) continue; let linked = false;
    for (const l of o.links) { const t = resolve(l.target); if (t === n) { linked = true; backlinks.push({ path: o.path, title: o.title, context: lineOf(o._body, l.at) }); break; } }
    if (linked || !names.length) continue; if (o._norm == null) o._norm = ' ' + T.normKeepLen(o._body).replace(/[^a-z0-9ñ]+/g, ' ') + ' ';
    for (const nm of names) { const key = ' ' + nm.replace(/[^a-z0-9ñ]+/g, ' ').trim() + ' '; const at = o._norm.indexOf(key); if (at >= 0) { mentions.push({ path: o.path, title: o.title, context: T.snippet(o._body, nm.split(' '), { size: 160, phrase: nm }).text }); break; } }
  }
  return { ...meta(n), content: n._body, data: n._data, raw_size: n._raw.length, out, backlinks, mentions };
}
/** Notas y enlaces entre ellas (para el mapa del cuaderno). */
export function linkGraph() { const c = scan(); const idx = new Map(c.list.map((n, i) => [n, i])); const edges = []; const seen = new Set(); for (const n of c.list) for (const l of n.links) { const t = resolve(l.target); if (!t || t === n) continue; const k = idx.get(n) + ':' + idx.get(t); if (seen.has(k)) continue; seen.add(k); edges.push([idx.get(n), idx.get(t)]); } return { nodes: c.list.map((n) => ({ path: n.path, title: n.title, tags: n.tags, links: n.links.length })), edges }; }
/** títulos y alias para autocompletar [[ */
export function names() { const out = []; for (const n of scan().list) { out.push({ title: n.title, path: n.path }); for (const a of n.aliases) out.push({ title: a, path: n.path, alias: true }); } return out; }

/* ───────────── escritura ───────────── */
function uniqueRel(base, folder) { const dir = folder ? folder.replace(/^\/+|\/+$/g, '') + '/' : ''; let rel = safeRel(dir + base); let i = 2; while (fs.existsSync(absOf(rel))) rel = safeRel(dir + base + '-' + i++); return rel; }
function compose(data, body) { const d = { ...data }; for (const k of Object.keys(d)) if (d[k] === '' || d[k] == null || d[k] === false || (Array.isArray(d[k]) && !d[k].length)) delete d[k]; const fm = T.buildFrontmatter(d); let b = String(body == null ? '' : body).replace(/\r\n/g, '\n'); if (!b.endsWith('\n')) b += '\n'; return fm + b; }
/**
 * Crea o guarda una nota. input: { path?, title?, content (cuerpo Markdown), tags?, aliases?, pinned?, folder?, url?,
 * base_updated? (fecha con la que se abrió: si el archivo cambió después, no se pisa) }
 */
export function save(input = {}, ctx = {}) {
  const c = scan(true); let rel = input.path ? safeRel(input.path) : null; const existing = rel ? c.files.get(rel) : null; const prev = existing ? existing.note : null;
  const title = String(input.title != null ? input.title : (prev ? prev.title : '')).replace(/\s+/g, ' ').trim().slice(0, 160);
  if (!rel) { if (!title) throw new NoteError('La nota necesita un título'); rel = uniqueRel(T.slugify(title), input.folder || ''); }
  if (prev && input.base_updated && Math.abs(Number(input.base_updated) - prev.updated) > 1500) throw new NoteError('La nota cambió desde que la abriste (otra pestaña o el agente). Recárgala antes de guardar para no pisar esos cambios.', 409);
  let body = String(input.content != null ? input.content : (prev ? prev._body : ''));
  if (Buffer.byteLength(body, 'utf8') > MAX_BYTES) throw new NoteError('La nota supera 1 MB', 413);
  if (ST.settings().scrub_secrets !== false) body = ST.scrubSecrets(body).text;
  const data = { ...(prev ? prev._data : {}) };
  const norm = (l) => [...new Set((Array.isArray(l) ? l : String(l || '').split(/[,\n]+/)).map((x) => String(x).trim()).filter(Boolean))];
  if (input.tags !== undefined) data.tags = norm(input.tags).map((x) => T.norm(x).replace(/^#/, '').replace(/\s+/g, '-')).filter(Boolean).slice(0, 30);
  if (input.aliases !== undefined) data.aliases = norm(input.aliases).slice(0, 12);
  if (input.pinned !== undefined) data.pinned = !!input.pinned; if (input.url !== undefined) data.url = String(input.url || '').slice(0, 600);
  if (!prev) data.created = new Date().toISOString().slice(0, 10);
  /* el título vive en el primer «# …» del cuerpo; si no lo hay, en la cabecera */
  const h1 = /^\s{0,3}#\s+(.+?)\s*#*\s*$/m.exec(body.slice(0, 2000));
  if (title) { if (h1 && h1.index < 200) { if (h1[1].trim() !== title) body = body.replace(h1[0], '# ' + title); delete data.title; } else if (!body.trim()) { body = '# ' + title + '\n\n'; delete data.title; } else data.title = title; }
  ST.ensureDir(path.dirname(absOf(rel))); ST.writeAtomic(absOf(rel), compose(data, body));
  let relinked = 0; if (prev && title && prev.title !== title) relinked = relink(prev.title, title, rel);
  scan(true); ST.logEvent({ op: prev ? 'note_save' : 'note_new', id: relPub(rel), by: ctx.by || 'user', src: ctx.src || 'panel', text: title }); ST.bus.emit('change', { what: 'notes', path: relPub(rel) });
  return { ok: true, note: get(rel), created: !prev, relinked };
}
/* al cambiar el título, los [[enlaces]] de las demás notas siguen apuntando a ella */
function relink(oldTitle, newTitle, exceptRel) {
  const c = scan(true); const ko = T.norm(oldTitle).replace(/\s+/g, ' ').trim(); let n = 0;
  for (const o of c.list) { if (o.rel === exceptRel || !o.links.some((l) => T.norm(l.target).replace(/\s+/g, ' ').trim() === ko)) continue; const raw = o._raw.replace(/\[\[([^\[\]|#\n]{1,120})((?:#[^\[\]|\n]{1,120})?(?:\|[^\[\]\n]{1,160})?)\]\]/g, (m, t, rest) => (T.norm(t).replace(/\s+/g, ' ').trim() === ko ? '[[' + newTitle + rest + ']]' : m)); if (raw !== o._raw) { ST.writeAtomic(absOf(o.rel), raw); n++; } }
  return n;
}
export function remove(p, ctx = {}) {
  const rel = safeRel(p); const abs = absOf(rel); if (!fs.existsSync(abs)) throw new NoteError('Esa nota ya no existe', 404);
  ST.ensureDir(TRASH()); const stamp = new Date().toISOString().replace(/[:.]/g, '-'); const dst = path.join(TRASH(), stamp + '__' + rel.replace(/\//g, '__'));
  fs.renameSync(abs, dst); scan(true); ST.logEvent({ op: 'note_delete', id: relPub(rel), by: ctx.by || 'user', src: ctx.src || 'panel', trash: path.basename(dst) }); ST.bus.emit('change', { what: 'notes' });
  return { ok: true, removed: relPub(rel), trash: path.basename(dst) };
}
export function trash() { let ents = []; try { ents = fs.readdirSync(TRASH()); } catch {} return ents.filter((f) => f.includes('__')).map((f) => { const i = f.indexOf('__'); let st = null; try { st = fs.statSync(path.join(TRASH(), f)); } catch {} return { id: f, path: relPub(f.slice(i + 2).replace(/__/g, '/')), deleted: st ? Math.round(st.mtimeMs) : 0, size: st ? st.size : 0 }; }).sort((a, b) => b.deleted - a.deleted); }
export function restore(id, ctx = {}) {
  const f = path.basename(String(id || '')); const src = path.join(TRASH(), f); if (!f.includes('__') || !fs.existsSync(src)) throw new NoteError('No está en la papelera', 404);
  let rel = safeRel(f.slice(f.indexOf('__') + 2).replace(/__/g, '/')); if (fs.existsSync(absOf(rel))) rel = uniqueRel(rel.replace(/\.[^.]+$/, '') + '-recuperada', '');
  ST.ensureDir(path.dirname(absOf(rel))); fs.renameSync(src, absOf(rel)); scan(true); ST.logEvent({ op: 'note_restore', id: relPub(rel), by: ctx.by || 'user', src: ctx.src || 'panel' }); ST.bus.emit('change', { what: 'notes' });
  return { ok: true, note: get(rel) };
}

/* ───────────── nota diaria y plantillas ───────────── */
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
export const TEMPLATES = [
  { id: 'vacia', name: 'En blanco', body: '' },
  { id: 'idea', name: 'Idea', tags: ['idea'], body: '## Qué es\n\n\n## Por qué importa\n\n\n## Siguiente paso\n- [ ] \n' },
  { id: 'proyecto', name: 'Proyecto', tags: ['proyecto'], body: '## Objetivo\n\n\n## Estado\n\n\n## Decisiones\n- \n\n## Pendiente\n- [ ] \n\n## Enlaces\n- \n' },
  { id: 'persona', name: 'Persona', tags: ['persona'], body: '## Quién es\n\n\n## Cómo contactar\n\n\n## Cosas a recordar\n- \n' },
  { id: 'reunion', name: 'Reunión', tags: ['reunion'], body: '**Fecha:** {{fecha}}\n**Con:** \n\n## Temas\n- \n\n## Acuerdos\n- \n\n## Tareas\n- [ ] \n' },
  { id: 'receta', name: 'Procedimiento', tags: ['procedimiento'], body: '## Para qué sirve\n\n\n## Pasos\n1. \n2. \n\n## Comprobación\n\n\n## Si falla\n- \n' },
];
export function templates() { const out = TEMPLATES.map((t) => ({ id: t.id, name: t.name, tags: t.tags || [] })); for (const n of scan().list) if (n.folder === 'plantillas') out.push({ id: 'file:' + n.rel, name: n.title, tags: n.tags, custom: true }); return out; }
export function templateBody(id, { date = new Date() } = {}) { let body = ''; let tags = []; if (String(id).startsWith('file:')) { const hit = scan().files.get(String(id).slice(5)); if (hit) { body = hit.note._body.replace(/^\s{0,3}#\s+.+\n?/, ''); tags = hit.note.tags.filter((t) => t !== 'plantilla'); } } else { const t = TEMPLATES.find((x) => x.id === id); if (t) { body = t.body; tags = t.tags || []; } } const f = `${date.getDate()} de ${MESES[date.getMonth()]} de ${date.getFullYear()}`; return { body: body.replace(/\{\{fecha\}\}/g, f).replace(/\{\{date\}\}/g, date.toISOString().slice(0, 10)), tags }; }
/** La nota de un día (la crea si no existe). `day` = AAAA-MM-DD en la hora del usuario. */
export function daily(day, ctx = {}) {
  const d = /^\d{4}-\d{2}-\d{2}$/.test(String(day || '')) ? String(day) : new Date().toISOString().slice(0, 10); const rel = 'diario/' + d + '.md';
  if (!fs.existsSync(absOf(rel))) { const [y, m, dd] = d.split('-').map(Number); const title = `${dd} de ${MESES[m - 1]} de ${y}`; ST.ensureDir(path.dirname(absOf(rel))); ST.writeAtomic(absOf(rel), compose({ tags: ['diario'], created: d }, '# ' + title + '\n\n')); scan(true); ST.logEvent({ op: 'note_new', id: relPub(rel), by: ctx.by || 'user', src: ctx.src || 'panel', text: title }); ST.bus.emit('change', { what: 'notes', path: relPub(rel) }); return { ...get(rel), created_now: true }; }
  return get(rel);
}

/* ───────────── archivos de conocimiento (memory/knowledge/) ───────────── */
const KDIR = () => ST.P.knowledge();
export function knowledge() { let ents = []; try { ents = fs.readdirSync(KDIR(), { withFileTypes: true }); } catch {} return ents.filter((e) => e.isFile() && !e.name.startsWith('.')).map((e) => { let st = null; try { st = fs.statSync(path.join(KDIR(), e.name)); } catch {} let ref = null; if (/\.url\.json$/i.test(e.name)) ref = ST.readJson(path.join(KDIR(), e.name), null); return { name: e.name, path: 'memory/knowledge/' + e.name, size: st ? st.size : 0, updated: st ? Math.round(st.mtimeMs) : 0, type: (e.name.split('.').pop() || '').toLowerCase(), ...(ref ? { url: ref.url || '', note: ref.note || '', kind: ref.kind || 'url', title: ref.name || '' } : {}) }; }).sort((a, b) => b.updated - a.updated); }
export function knowledgeAdd({ name = '', content = null, base64 = null, url = '', note = '', kind = '' } = {}, ctx = {}) {
  const clean = String(name || '').replace(/[^\p{L}\p{N}._ -]/gu, '_').replace(/\s+/g, '_').slice(0, 100); if (!clean) throw new NoteError('Falta el nombre'); ST.ensureDir(KDIR()); const stamp = new Date().toISOString().replace(/[:.]/g, '-'); let file, buf;
  if (url) { file = stamp + '_' + clean + '.url.json'; buf = Buffer.from(JSON.stringify({ kind: kind || 'url', name: String(name).slice(0, 200), url: String(url).slice(0, 1000), note: String(note || '').slice(0, 2000), ingested_at: new Date().toISOString(), by: ctx.by || 'user' }, null, 2)); }
  else { buf = base64 != null ? Buffer.from(String(base64).replace(/^data:[^;]+;base64,/, ''), 'base64') : Buffer.from(String(content == null ? '' : content), 'utf8'); if (!buf.length) throw new NoteError('El archivo está vacío'); if (buf.length > 8 * 1024 * 1024) throw new NoteError('Máximo 8 MB por archivo', 413); file = stamp + '_' + clean; }
  ST.writeAtomic(path.join(KDIR(), file), buf); ST.logEvent({ op: 'knowledge_add', id: 'memory/knowledge/' + file, by: ctx.by || 'user', src: ctx.src || 'panel' }); ST.bus.emit('change', { what: 'knowledge' }); return { ok: true, path: 'memory/knowledge/' + file };
}
export function knowledgeRemove(p, ctx = {}) { const f = path.basename(String(p || '')); if (!f || f.startsWith('.')) throw new NoteError('Ruta no válida'); const abs = path.join(KDIR(), f); if (!fs.existsSync(abs)) throw new NoteError('Ese archivo ya no existe', 404); ST.ensureDir(TRASH()); fs.renameSync(abs, path.join(TRASH(), new Date().toISOString().replace(/[:.]/g, '-') + '__conocimiento__' + f)); ST.logEvent({ op: 'knowledge_delete', id: 'memory/knowledge/' + f, by: ctx.by || 'user', src: ctx.src || 'panel' }); ST.bus.emit('change', { what: 'knowledge' }); return { ok: true }; }

export function _reset() { CACHE.at = 0; CACHE.files = new Map(); CACHE.list = null; CACHE.resolve = null; }
export default { NOTES_BUILD, NoteError, safeRel, resolve, list, tags, folders, count, get, linkGraph, names, save, remove, trash, restore, TEMPLATES, templates, templateBody, daily, knowledge, knowledgeAdd, knowledgeRemove, _reset };
