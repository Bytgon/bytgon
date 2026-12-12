// lib/tl-notes.js — 🐲 Bytgon · Task Lab 2 (v202) · NOTAS
// =====================================================================
// Las notas del Task Lab vivían solo en el localStorage de UN navegador: no se veían desde el móvil ni desde otro
// equipo, y se perdían al limpiar el navegador. Ahora viven en el servidor (data/tasklab/notes.json), con título,
// texto con listas de tareas (- [ ] / - [x]), color, etiquetas, fijado, archivo, enlace a una tarea y papelera de 30
// días. Un guardado concurrente desde dos dispositivos no se pisa en silencio: gana el último y el otro se conserva
// como copia.
// =====================================================================
import ST from './tl-store.js';

export const TL_NOTES_BUILD = '202.0';
const COLORS = ['yellow', 'green', 'blue', 'pink', 'violet', 'gray'];
const str = (v, max) => String(v == null ? '' : v).slice(0, max);
const tags = (t) => [...new Set((Array.isArray(t) ? t : String(t || '').split(',')).map((x) => String(x).trim().replace(/^#/, '').slice(0, 30)).filter(Boolean))].slice(0, 12);
/** progreso de las casillas del texto: { total, done } */
export function checklist(body) { const all = String(body || '').match(/^\s*[-*]\s+\[( |x|X)\]/gm) || []; return { total: all.length, done: all.filter((l) => /\[(x|X)\]/.test(l)).length }; }
function view(n) { return { ...n, checklist: checklist(n.body), excerpt: String(n.body || '').replace(/\s+/g, ' ').slice(0, 220) }; }

export function list({ archived = false, q = '', tag = '' } = {}) {
  let rows = (ST.peek('notes').notes || []).filter((n) => !!n.archived === !!archived);
  if (tag) rows = rows.filter((n) => (n.tags || []).includes(tag));
  if (q) { const s = String(q).toLowerCase(); rows = rows.filter((n) => (n.title + ' ' + n.body + ' ' + (n.tags || []).join(' ')).toLowerCase().includes(s)); }
  return rows.map(view).sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || (a.order ?? 1e12) - (b.order ?? 1e12) || String(b.updated_at).localeCompare(String(a.updated_at)));
}
export function get(id) { const n = (ST.peek('notes').notes || []).find((x) => x.id === id); return n ? view(structuredClone(n)) : null; }
/**
 * Crea o actualiza una nota. `base` = updated_at que tenía el cliente al empezar a editar: si el servidor tiene una versión
 * más nueva con otro texto, la del servidor se conserva como «(copia en conflicto)» y se guarda la tuya.
 */
export function save(input, { by = '' } = {}) {
  const inp = input && typeof input === 'object' ? input : {}; const now = ST.nowIso(); let saved = null, conflict = null;
  ST.update('notes', (d) => {
    const i = inp.id ? d.notes.findIndex((n) => n.id === inp.id) : -1;
    const cur = i >= 0 ? d.notes[i] : null;
    if (inp.id && !cur && (d.trash || []).some((n) => n.id === inp.id)) throw Object.assign(new Error('Esa nota está en la papelera'), { status: 409 });
    const next = cur ? { ...cur } : { id: /^note_[A-Za-z0-9]{6,24}$/.test(String(inp.id || '')) ? inp.id : ST.newId('note'), created_at: now, created_by: str(by, 120), order: null, archived: false, pinned: false, color: 'yellow', tags: [], title: '', body: '', task_id: null };
    if (cur && inp.base && cur.updated_at && inp.base !== cur.updated_at && inp.body !== undefined && String(inp.body) !== String(cur.body)) {
      conflict = { ...cur, id: ST.newId('note'), title: (cur.title || 'Nota') + ' (copia en conflicto)', updated_at: now, pinned: false }; d.notes.push(conflict);
    }
    if (inp.title !== undefined) next.title = str(inp.title, 200);
    if (inp.body !== undefined) next.body = str(inp.body, 100000);
    if (inp.color !== undefined) next.color = COLORS.includes(inp.color) ? inp.color : (/^#[0-9a-fA-F]{6}$/.test(String(inp.color)) ? inp.color : next.color);
    if (inp.tags !== undefined) next.tags = tags(inp.tags);
    if (inp.pinned !== undefined) next.pinned = !!inp.pinned;
    if (inp.archived !== undefined) next.archived = !!inp.archived;
    if (inp.task_id !== undefined) next.task_id = inp.task_id ? str(inp.task_id, 60) : null;
    if (inp.order !== undefined) next.order = Number.isFinite(Number(inp.order)) ? Number(inp.order) : null;
    next.updated_at = now; next.updated_by = str(by, 120);
    if (i >= 0) d.notes[i] = next; else d.notes.unshift(next);
    if (d.notes.length > 5000) throw Object.assign(new Error('Demasiadas notas (máx. 5.000): archiva o borra alguna'), { status: 400 });
    saved = next;
  });
  return { note: view(structuredClone(saved)), ...(conflict ? { conflict: view(structuredClone(conflict)) } : {}) };
}
export function remove(id) {
  let gone = null;
  ST.update('notes', (d) => { const i = d.notes.findIndex((n) => n.id === id); if (i < 0) throw Object.assign(new Error('Esa nota ya no existe'), { status: 404 }); [gone] = d.notes.splice(i, 1); gone.deleted_at = ST.nowIso(); const cut = Date.now() - 30 * 86400e3; d.trash = [gone, ...(d.trash || [])].filter((n) => Date.parse(n.deleted_at) > cut).slice(0, 300); });
  return { ok: true, id };
}
export function restore(id) {
  let back = null;
  ST.update('notes', (d) => { const i = (d.trash || []).findIndex((n) => n.id === id); if (i < 0) throw Object.assign(new Error('No está en la papelera'), { status: 404 }); [back] = d.trash.splice(i, 1); delete back.deleted_at; d.notes.unshift(back); });
  return { note: view(structuredClone(back)) };
}
export function trash() { return (ST.peek('notes').trash || []).map((n) => ({ id: n.id, title: n.title || String(n.body || '').slice(0, 60), deleted_at: n.deleted_at })); }
export function allTags() { const m = new Map(); for (const n of ST.peek('notes').notes || []) for (const t of n.tags || []) m.set(t, (m.get(t) || 0) + 1); return [...m.entries()].sort((a, b) => b[1] - a[1]).map(([tag, count]) => ({ tag, count })); }
/** Importa las notas que un navegador tenía en su localStorage (formato v81: {id,text,c,ts}). No duplica. */
export function importLocal(items, { by = '' } = {}) {
  const map = ['yellow', 'green', 'blue', 'pink']; let added = 0;
  ST.update('notes', (d) => {
    const seen = new Set(d.notes.concat(d.trash || []).map((n) => n.origin).filter(Boolean)); const bodies = new Set(d.notes.map((n) => String(n.body).trim()));
    for (const it of (Array.isArray(items) ? items : []).slice(0, 500)) {
      const text = str(it && it.text, 100000).trim(); if (!text) continue; const origin = 'ls:' + str(it.id, 40);
      if (seen.has(origin) || bodies.has(text)) continue;
      const at = Number(it.ts) > 0 ? new Date(Number(it.ts)).toISOString() : ST.nowIso();
      d.notes.push({ id: ST.newId('note'), title: '', body: text, color: map[Number(it.c) || 0] || 'yellow', tags: [], pinned: false, archived: false, task_id: null, order: null, origin, created_at: at, updated_at: at, created_by: str(by, 120), updated_by: str(by, 120) }); seen.add(origin); bodies.add(text); added++;
    }
    if (!added) return false;
  });
  return { added };
}
export default { TL_NOTES_BUILD, COLORS, checklist, list, get, save, remove, restore, trash, allTags, importLocal };
