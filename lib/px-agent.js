// lib/px-agent.js — v226 · PIXEL LAB 2: la herramienta `pixel_art` del agente
// =====================================================================================================================
// El agente dibuja en los MISMOS dibujos que el usuario ve en /pixel-lab.html (lib/px-store.js). Un dibujo es una rejilla:
// cada fila, una línea de texto; cada carácter, un color de la leyenda; «.» (o un espacio) = transparente.
//   list                                                    → los dibujos y cuál es la mascota del panel
//   get { id, frame? }                                      → un fotograma como filas de texto + leyenda (y los datos del dibujo)
//   create { name, w, h, legend, rows | frames:[{rows, ms?}], fps? }   → dibujo nuevo
//   update { id, legend, rows, frame? } | { id, legend, frames:[…] }   → cambia un fotograma (o todos), y/o { name, fps }
//   add_frame { id, legend, rows, ms?, after? }             → añade un fotograma
//   mascot { id | '' }                                      → lo pone (o lo quita) de mascota del panel: solo si el usuario lo pide
// No borra nada: borrar lo hace el usuario en el laboratorio (y va a su papelera). Lo que el agente cambia deja la versión
// anterior en «Versiones anteriores» del laboratorio. No cuesta dinero ni sale del servidor.
// =====================================================================================================================
import S from './px-store.js';
import * as C from '../assets/pixel/core.js';

export const PX_AGENT_BUILD = '226.0';
const LAB = '/pixel-lab.html';
const MAX_GLYPHS = 62;
const fail = (error, extra = {}) => ({ ok: false, error, ...extra });
const link = (id) => LAB + '?d=' + encodeURIComponent(id);
const int = (v, d) => (Number.isFinite(Number(v)) ? Math.trunc(Number(v)) : d);

/** La leyenda que llega → Map(carácter → color), o un texto con lo que está mal. */
function readLegend(legend) {
  if (!legend || typeof legend !== 'object' || Array.isArray(legend)) return 'legend must be an object like {"a":"#1a1030","b":"#ffffff"}';
  const m = new Map(); const bad = [];
  for (const k of Object.keys(legend)) { const c = C.normHex(legend[k]); if (k.length !== 1 || k === '.' || k === ' ') bad.push(JSON.stringify(k) + ' (a key must be ONE character other than "." and space)'); else if (!c) bad.push(JSON.stringify(k) + ': ' + JSON.stringify(legend[k]) + ' is not a #rrggbb color'); else m.set(k, c); }
  if (bad.length) return 'legend: ' + bad.slice(0, 6).join('; ');
  if (!m.size) return 'legend is empty'; if (m.size > MAX_GLYPHS) return 'legend has more than ' + MAX_GLYPHS + ' colors';
  return m;
}
/** Filas de texto → problemas (lista) y avisos (lista). Filas más cortas se rellenan con transparente; más largas, error. */
function checkRows(rows, w, h, legend, label) {
  const errs = [], notes = [];
  if (!Array.isArray(rows) || !rows.length) return { errs: [label + ': rows must be an array of ' + h + ' strings of ' + w + ' characters'], notes };
  if (rows.length > h) errs.push(label + ': ' + rows.length + ' rows, but the drawing is ' + h + ' rows tall');
  if (rows.length < h) notes.push(label + ': only ' + rows.length + ' of ' + h + ' rows given; the rest are transparent');
  const short = [], unknown = new Set();
  rows.slice(0, h).forEach((r, y) => { const s = typeof r === 'string' ? r : ''; if (typeof r !== 'string') errs.push(label + ': row ' + y + ' is not a string'); const len = Array.from(s).length;
    if (len > w) errs.push(label + ': row ' + y + ' has ' + len + ' characters, the drawing is ' + w + ' wide'); else if (len < w) short.push(y);
    for (const ch of s) if (ch !== '.' && ch !== ' ' && !legend.has(ch)) unknown.add(ch); });
  if (unknown.size) errs.push(label + ': characters not in the legend: ' + Array.from(unknown).slice(0, 12).map((x) => JSON.stringify(x)).join(' '));
  if (short.length && short.length < h) notes.push(label + ': rows ' + short.slice(0, 10).join(', ') + (short.length > 10 ? '…' : '') + ' were shorter than ' + w + ' and were padded with transparent on the right');
  return { errs: errs.slice(0, 8), notes };
}
const legendObj = (m) => Object.fromEntries(m);
/** Un fotograma como texto, con la leyenda reducida a los colores que de verdad usa. */
function frameText(doc, fi) { const t = C.toRows(doc, fi); const used = new Set(t.rows.join('')); const legend = {}; for (const k of Object.keys(t.legend)) if (used.has(k)) legend[k] = t.legend[k]; return { rows: t.rows, legend }; }
function summary(j, active) { return { id: j.id, name: j.name, w: j.w, h: j.h, frames: Array.isArray(j.frames) ? j.frames.length : j.frames, is_mascot: active === j.id, updated: j.updatedAt || null, open: link(j.id) }; }
/** `frames` (o `rows`) de los argumentos → [{ rows, ms }] */
function framesArg(a) { if (Array.isArray(a.frames) && a.frames.length) return a.frames.map((f) => (Array.isArray(f) ? { rows: f, ms: 0 } : { rows: f && f.rows, ms: int(f && f.ms, 0) })); if (Array.isArray(a.rows)) return [{ rows: a.rows, ms: int(a.ms, 0) }]; return null; }

export async function toolPixel(args = {}, ctx = {}) {
  const a = args || {}; const action = String(a.action || 'list');
  try {
    if (action === 'list') { const l = S.list(); return { ok: true, count: l.items.length, mascot: l.active || null, drawings: l.items.slice(0, 60).map((it) => summary(it, l.active)), lab: LAB, note: l.items.length ? undefined : 'No drawings yet. Create one with action:"create".' }; }

    if (action === 'get') {
      const j = S.get(a.id); const doc = C.fromJSON(j); const fi = Math.max(0, Math.min(doc.frames.length - 1, int(a.frame, 0)));
      if (doc.palette.length > MAX_GLYPHS) return fail('This drawing uses ' + doc.palette.length + ' colors; it can only be read as text with up to ' + MAX_GLYPHS + '. The user can open it in the lab: ' + link(j.id));
      const l = S.list(); return { ok: true, ...summary(j, l.active), fps: doc.fps, frame: fi, ms: doc.frames[fi].ms || 0, ...frameText(doc, fi), how: 'Each string in rows is one line of the drawing, top to bottom; each character is a color of the legend; "." is transparent.' };
    }

    if (action === 'create') {
      const w = int(a.w, 16), h = int(a.h, w); if (w < C.MIN_SIDE || h < C.MIN_SIDE || w > C.MAX_SIDE || h > C.MAX_SIDE) return fail('w and h must be between ' + C.MIN_SIDE + ' and ' + C.MAX_SIDE + '.');
      const legend = readLegend(a.legend); if (typeof legend === 'string') return fail(legend);
      const fr = framesArg(a); if (!fr) return fail('Give rows (one frame) or frames:[{rows, ms?}, …].'); if (fr.length > C.MAX_FRAMES) return fail('At most ' + C.MAX_FRAMES + ' frames.');
      const errs = [], notes = []; fr.forEach((f, i) => { const r = checkRows(f.rows, w, h, legend, fr.length > 1 ? 'frame ' + i : 'rows'); errs.push(...r.errs); notes.push(...r.notes); });
      if (errs.length) return fail('The drawing was NOT saved. Fix this and send it again: ' + errs.slice(0, 8).join(' · '), { expected: { w, h } });
      const doc = C.newDoc({ w, h, name: String(a.name || 'Dibujo del agente').slice(0, 60), palette: [], fps: Math.max(1, Math.min(30, int(a.fps, 4))) });
      doc.frames = fr.map((f) => ({ ms: Math.max(0, Math.min(10000, f.ms || 0)), px: C.fromRows(doc, f.rows, legendObj(legend)) }));
      const r = S.save({ doc: C.toJSON(doc) });
      return { ok: true, id: r.id, name: r.item.name, w, h, frames: fr.length, colors: doc.palette.length, open: link(r.id), ...(notes.length ? { notes: notes.slice(0, 6) } : {}), note: 'Saved in the user\'s Pixel Lab (they can open, edit and export it there). It is NOT their panel pet unless they ask: action:"mascot".' };
    }

    if (action === 'update' || action === 'add_frame') {
      const j = S.get(a.id); const doc = C.fromJSON(j); const notes = []; let changed = false;
      const fr = framesArg(a);
      if (fr) {
        const legend = readLegend(a.legend); if (typeof legend === 'string') return fail(legend);
        const errs = []; fr.forEach((f, i) => { const r = checkRows(f.rows, doc.w, doc.h, legend, fr.length > 1 ? 'frame ' + i : 'rows'); errs.push(...r.errs); notes.push(...r.notes); });
        if (errs.length) return fail('Nothing was changed. Fix this and send it again: ' + errs.slice(0, 8).join(' · '), { expected: { w: doc.w, h: doc.h } });
        const made = fr.map((f) => ({ ms: Math.max(0, Math.min(10000, f.ms || 0)), px: C.fromRows(doc, f.rows, legendObj(legend)) }));
        if (doc.palette.length > C.MAX_COLORS) return fail('Too many colors in this drawing.');
        if (action === 'add_frame') { if (doc.frames.length + made.length > C.MAX_FRAMES) return fail('At most ' + C.MAX_FRAMES + ' frames.'); const at = Math.max(0, Math.min(doc.frames.length, a.after == null ? doc.frames.length : int(a.after, doc.frames.length - 1) + 1)); doc.frames.splice(at, 0, ...made); }
        else if (Array.isArray(a.frames) && a.frames.length) { if (made.length > C.MAX_FRAMES) return fail('At most ' + C.MAX_FRAMES + ' frames.'); doc.frames = made; }
        else { const fi = int(a.frame, 0); if (fi < 0 || fi >= doc.frames.length) return fail('frame ' + fi + ' does not exist (this drawing has ' + doc.frames.length + ').'); const keep = doc.frames[fi].ms; doc.frames[fi] = { ms: a.ms != null ? made[0].ms : keep, px: made[0].px }; }
        C.compactPalette(doc, []); if (!doc.palette.length) doc.palette.push('#1a1030'); changed = true;
      } else if (action === 'add_frame') return fail('Give legend and rows for the new frame.');
      if (a.name != null && String(a.name).trim()) { doc.name = String(a.name).trim().slice(0, 60); changed = true; }
      if (a.fps != null) { doc.fps = Math.max(1, Math.min(30, int(a.fps, doc.fps))); changed = true; }
      if (!changed) return fail('Nothing to change: give rows/frames (with legend), name or fps.');
      const out = C.toJSON(doc); out.id = j.id; const r = S.save({ id: j.id, doc: out, force: true, keep: true });
      return { ok: true, id: r.id, name: r.item.name, w: doc.w, h: doc.h, frames: doc.frames.length, open: link(r.id), ...(notes.length ? { notes: notes.slice(0, 6) } : {}), note: 'Saved. The previous state is kept in the lab under "Versiones anteriores". If the user has it open, they will see the change when they come back to that tab.' };
    }

    if (action === 'mascot') {
      const id = a.id ? String(a.id) : ''; const r = S.activate(id);
      return { ok: true, mascot: r.active, note: r.active ? 'This drawing is now the pixel pet that flies around the user\'s panel (they will see it when they reload the panel).' : 'The panel pet is the house dragon again.' };
    }

    return fail('Unknown action. Use list, get, create, update, add_frame or mascot.');
  } catch (e) {
    const code = (e && e.code) || ''; if (code === 'not-found') return fail('That drawing does not exist. Use action:"list" to see the ids.');
    return fail(String((e && e.message) || e).slice(0, 300), code ? { code } : {});
  }
}
export default { PX_AGENT_BUILD, toolPixel };
