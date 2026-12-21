// lib/cx-catalog-worker.js — v277 · CONVERSACIONES 3: el HILO APARTE que lee el historial para el catálogo
// =====================================================================================================================
// Recorre TODAS las conversaciones del disco —las vivas (history/conv-<id>.json) y las copias por día
// (history/AAAA-MM-DD/*.json)— y saca de cada una lo justo para la lista: cuántos mensajes tiene, de cuándo a cuándo, un título
// (lo primero que escribió el usuario) y su HUELLA (un número por mensaje: sirve para saber que una copia es el principio de otra).
// Va en un hilo aparte porque es más de un giga de JSON la primera vez. Es incremental: solo se leen los archivos nuevos o cambiados.
// No guarda ni saca de aquí ningún texto salvo ese título. No escribe nada (ni siquiera las imágenes: aquí solo se saltan).
//   workerData: { root, known: { rel: [mtimeMs, tamaño] } }
//   mensaje de vuelta: { ok, files: { rel: [m, s] }, gone: [rel…], entries: { rel: ficha }, stats }
// =====================================================================================================================
import fs from 'node:fs';
import path from 'node:path';
import { parentPort, workerData } from 'node:worker_threads';
import slim from './cx-slim.js';
import { msgFingerprint, packFp, tsFromHistoryPath } from './pn-history.js';

const MAX_FILE = 256 * 1024 * 1024;
/** Los archivos del historial: [{ rel, abs, m, s, viva }]. */
export function listFiles(root) {
  const base = path.join(root, 'history'); const out = []; let top = [];
  try { top = fs.readdirSync(base, { withFileTypes: true }); } catch { return out; }
  const push = (rel, viva) => { try { const st = fs.statSync(path.join(root, rel)); if (st.isFile() && st.size > 2 && st.size < MAX_FILE) out.push({ rel, abs: path.join(root, rel), m: Math.round(st.mtimeMs), s: st.size, viva }); } catch { /* se fue */ } };
  for (const e of top) {
    if (e.isDirectory() && /^\d{4}-\d{2}-\d{2}$/.test(e.name)) { let fl = []; try { fl = fs.readdirSync(path.join(base, e.name)); } catch { fl = []; } for (const f of fl) if (/^[A-Za-z0-9._-]+\.json$/.test(f)) push('history/' + e.name + '/' + f, false); }
    else if (e.isFile() && /^conv-[A-Za-z0-9_.\-]+\.json$/.test(e.name) && e.name !== 'conv-index.json' && !/\.tramo-\d+\.json$/.test(e.name)) push('history/' + e.name, true);
  }
  return out;
}
const limpio = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
function textoDe(m) { const c = m && m.content; if (typeof c === 'string') return c; if (Array.isArray(c)) return c.map((p) => (p && typeof p === 'object' ? (p.text || '') : (typeof p === 'string' ? p : ''))).join(' '); return ''; }
/** El título: lo primero CON CONTENIDO que escribió el usuario (una línea, sin adornos). Un saludo suelto («hola», «buenos días») no
 *  dice de qué va la conversación: se salta, y si el mensaje empieza por un saludo se le quita. */
const SALUDO = /^(?:(?:hola+|holi+|buenas(?:\s+(?:tardes|noches))?|buenos\s+d[ií]as|hey+|hi|hello|ok(?:ay)?|vale|oye|una\s+cosa|bytgon)\b[\s,.!¡?¿:;\-–—]*)+/i;
const corta = (t) => (t.length > 90 ? t.slice(0, 88).replace(/\s+\S*$/, '') + '…' : t);
/** Los mensajes del usuario CON CONTENIDO, ya sin saludo (como mucho `max`). */
function sustanciales(msgs, max = 2) {
  const out = [];
  for (const m of msgs) {
    if (!m || m.role !== 'user') continue; const t = limpio(textoDe(m)).replace(/^[#>*_`~\-\s]+/, ''); if (t.length < 2) continue;
    const sin = t.replace(SALUDO, '').replace(/^[#>*_`~\-\s]+/, ''); if (sin.length < 12) continue;
    const s = sin.charAt(0).toUpperCase() + sin.slice(1); if (out.length && out[0].slice(0, 60) === s.slice(0, 60)) continue;
    out.push(s); if (out.length >= max) break;
  }
  return out;
}
export function titulo(msgs) {
  const s = sustanciales(msgs, 1); if (s.length) return corta(s[0]);
  for (const m of msgs) { if (!m || m.role !== 'user') continue; const t = limpio(textoDe(m)).replace(/^[#>*_`~\-\s]+/, ''); if (t.length >= 2) return corta(t); }
  for (const m of msgs) { if (!m || m.role !== 'assistant') continue; const t = limpio(textoDe(m)); if (t.length > 2) return corta(t); }
  return '';
}
/** Lo segundo con contenido que escribió el usuario: distingue dos conversaciones que empiezan con la misma frase. */
export function segundo(msgs) { const s = sustanciales(msgs, 2); return s.length > 1 ? (s[1].length > 72 ? s[1].slice(0, 70).replace(/\s+\S*$/, '') + '…' : s[1]) : ''; }
/** ¿Es una conversación de solo un saludo? (el usuario no llegó a escribir nada con contenido) */
export function breve(msgs) { return sustanciales(msgs, 1).length === 0; }
/** La ficha de UN archivo (o null si no es una conversación legible). */
export function scanFile(f, root) {
  const r = slim.readJsonSlim(f.abs, { root, soloLeer: true }); const j = r.json;
  if (!j || typeof j !== 'object') return null;
  const msgs = Array.isArray(j) ? j : (Array.isArray(j.messages) ? j.messages : null); if (!msgs) return null;
  let u = 0, t0 = 0, t1 = 0;
  for (const m of msgs) { if (!m || typeof m !== 'object') continue; if (m.role === 'user' || m.role === 'assistant') u++; const ts = Number(m.ts) || 0; if (ts > 1e11) { if (!t0 || ts < t0) t0 = ts; if (ts > t1) t1 = ts; } }
  const dia = f.viva ? '' : f.rel.split('/')[1];
  const arch = !f.viva ? (Date.parse(j.archived_at || '') || tsFromHistoryPath(f.rel) || 0) : 0;
  const tramos = Array.isArray(j.tramos) ? j.tramos : []; const enTramos = tramos.reduce((a, t) => a + (Number(t && t.count) || 0), 0);
  const e = { p: f.rel, k: f.viva ? 'viva' : 'copia', m: f.m, s: f.s, n: msgs.length + enTramos, u, t0, t1,
    up: f.viva ? (Number(j.updatedAt) || t1 || f.m) : (arch || t1 || f.m), ti: titulo(msgs), f: packFp(msgFingerprint(msgs)) };
  if (f.viva) { e.id = typeof j.id === 'string' && j.id ? j.id.slice(0, 80) : f.rel.slice('history/conv-'.length, -5); const seq = Number(j.last_seq) || 0; if (seq > msgs.length + enTramos) e.cortada = seq - msgs.length - enTramos; if (j.meta && j.meta.recuperado_at) e.rec = 1; if (enTramos) e.tr = tramos.length; }
  else { e.mot = limpio(j.reason || '').slice(0, 40); if (dia === '0000-00-00') e.imp = 1; }
  if (r.heavy) e.pesada = 1;
  const t2 = segundo(msgs); if (t2) e.t2 = t2; if (msgs.length <= 6 && breve(msgs)) e.br = 1;   /* muy corta: se quedó en el saludo */
  return e;
}

if (parentPort) {
  try {
    const { root, known = {} } = workerData || {}; const files = listFiles(root); const now = {}; const entries = {}; let read = 0, bad = 0, bytes = 0; const t0 = Date.now();
    for (const f of files) {
      now[f.rel] = [f.m, f.s]; const k = known[f.rel]; if (k && k[0] === f.m && k[1] === f.s) continue;
      let e = null; try { e = scanFile(f, root); } catch { e = null; }
      read++; bytes += f.s; if (e) entries[f.rel] = e; else { bad++; entries[f.rel] = { p: f.rel, k: f.viva ? 'viva' : 'copia', m: f.m, s: f.s, n: 0, u: 0, t0: 0, t1: 0, up: f.m, ti: '', f: '', mala: 1 }; }
    }
    const gone = Object.keys(known).filter((r) => !now[r]);
    parentPort.postMessage({ ok: true, files: now, gone, entries, stats: { total: files.length, read, bad, bytes, ms: Date.now() - t0 } });
  } catch (e) { parentPort.postMessage({ ok: false, error: String(e && e.message || e).slice(0, 200) }); }
}
