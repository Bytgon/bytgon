// lib/ag-results.js — 🐲 Bytgon · v204 «Motor 2» · RESULTADOS DE HERRAMIENTAS: se dimensionan AL ENTRAR, nunca después
// =====================================================================================================================
// Por qué: cada resultado que entra en el hilo se paga una vez al escribirlo en la caché y otra (barata) en cada llamada
// posterior. Sin tope, el contexto de una tarea larga pasa de 98.000 a 225.000 tokens en nueve llamadas porque cada
// resultado puede ocupar hasta 60.000 caracteres (un catálogo de cientos de modelos, páginas enteras…). Y recortarlos
// DESPUÉS (lo que hacía la compactación) rompe la caché y las firmas de razonamiento del modelo.
//
// Regla: un resultado se dimensiona UNA vez, antes de la primera petición que lo lleva, y ya no se toca.
//   · Si cabe en el tope → entra entero.
//   · Si no → entra una vista con forma (campos escalares intactos, cadenas largas con cabeza y cola, listas con sus
//     primeros elementos y el total) y el resultado COMPLETO queda en `results/R<n>.txt` de la sesión. La vista termina
//     con una línea que dice cómo leer el resto: `result_read {id:"R12", offset|grep}`.
//   · `read()` pagina por caracteres o filtra por texto/regex con contexto (como un grep), así el agente trae solo lo
//     que le falta en vez de repetir la herramienta.
// Topes por perfil (ajustables con AGENT_RESULT_CAP_CHARS): económico 16.000 · equilibrado 32.000 · máximo 60.000;
// las lecturas que el propio agente acotó (rangos de líneas, trozos) tienen tope alto.
// Sin dependencias. Español.
// =====================================================================================================================
import fs from 'node:fs';
import path from 'node:path';

export const RESULTS_BUILD = 204;
export const CAPS = { economico: 16000, equilibrado: 32000, maximo: 60000 };
/* herramientas cuya salida ya viene acotada por lo que pidió el agente: tope alto para no partir lo que pidió expresamente */
const WIDE = /^(read_file_lines|read_result_slice|result_read|conv_recall|search_in_file|memory_read_chunk|read_skill|local_files)$/;
const fmt = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.');

export function capFor(name, { profile = 'equilibrado', env = process.env } = {}) {
  const forced = parseInt((env && env.AGENT_RESULT_CAP_CHARS) || '', 10);
  const base = forced >= 4000 ? forced : (CAPS[profile] || CAPS.equilibrado);
  return WIDE.test(String(name || '')) ? Math.max(base, 60000) : base;
}

function headTail(s, budget) {
  s = String(s); if (s.length <= budget) return s;
  const head = Math.floor(budget * 0.72), tail = Math.floor(budget * 0.2);
  return s.slice(0, head) + `\n… [${fmt(s.length - head - tail)} caracteres omitidos aquí] …\n` + s.slice(-tail);
}
/** Vista con forma de un valor JSON dentro de un presupuesto de caracteres (determinista). */
function shape(v, budget, depth = 0) {
  if (v === null || v === undefined) return v;
  if (typeof v === 'string') return v.length > budget ? headTail(v, Math.max(200, budget)) : v;
  if (typeof v !== 'object') return v;
  if (depth > 6) return '[anidado omitido]';
  if (Array.isArray(v)) {
    if (!v.length) return v;
    const out = []; let used = 0; const per = Math.max(200, Math.floor(budget / Math.min(v.length, 24)));
    for (let i = 0; i < v.length; i++) {
      const it = shape(v[i], per, depth + 1); const len = JSON.stringify(it === undefined ? null : it).length;
      if (used + len > budget && out.length >= 3) { out.push(`… [${fmt(v.length - i)} elementos más de ${fmt(v.length)} omitidos]`); return out; }
      out.push(it); used += len;
    }
    return out;
  }
  const keys = Object.keys(v); const out = {};
  /* primero los campos cortos (suelen ser los que orientan: ok, error, id, url, total…), luego los largos a repartir */
  const small = [], big = [];
  for (const k of keys) { const x = v[k]; const len = typeof x === 'string' ? x.length : JSON.stringify(x === undefined ? null : x).length; (len <= 400 ? small : big).push([k, len]); }
  let left = budget;
  for (const [k, len] of small) { out[k] = v[k]; left -= len + k.length + 6; }
  left = Math.max(600, left);
  const per = big.length ? Math.max(300, Math.floor(left / big.length)) : 0;
  for (const [k] of big) out[k] = shape(v[k], per, depth + 1);
  const ordered = {}; for (const k of keys) if (k in out) ordered[k] = out[k];
  return ordered;
}

function nextId(session) { session.state.results_n = (session.state.results_n || 0) + 1; return 'R' + session.state.results_n; }
function saveFull(session, id, text) {
  try { fs.mkdirSync(session.resultsDir, { recursive: true }); fs.writeFileSync(path.join(session.resultsDir, id + '.txt'), text); return true; } catch { return false; }
}

/**
 * Deja un resultado listo para entrar en el hilo.
 * Devuelve { content, err, ref, chars, kept } — `content` es la cadena que verá el modelo (y que ya no cambiará).
 */
export function ingest({ session, name, result, cap = null, profile = 'equilibrado' }) {
  const limit = cap || capFor(name, { profile });
  let full;
  if (typeof result === 'string') full = result;
  else { try { full = JSON.stringify(result === undefined ? null : result); } catch { full = JSON.stringify({ error: 'resultado no serializable' }); } }
  const err = !!(result && typeof result === 'object' && (result.error || result.ok === false));
  if (full.length <= limit) return { content: full, err, ref: null, chars: full.length, kept: full.length };
  const id = nextId(session); const saved = saveFull(session, id, full);
  const footer = saved
    ? `\n… [resultado completo: id ${id} · ${fmt(full.length)} caracteres · lee el resto con result_read {"id":"${id}","offset":N} o filtra con {"id":"${id}","grep":"texto"}]`
    : `\n… [resultado recortado de ${fmt(full.length)} caracteres; no se pudo guardar la copia completa: repite la herramienta con un filtro más estrecho si necesitas el resto]`;
  const room = limit - footer.length - 40;
  let view;
  if (typeof result === 'string') view = headTail(full, room);
  else {
    let shaped = shape(result, room);
    try { view = JSON.stringify(shaped); } catch { view = headTail(full, room); }
    for (let pass = 0; view.length > room && pass < 4; pass++) { shaped = shape(result, Math.floor(room * (0.7 - pass * 0.15))); try { view = JSON.stringify(shaped); } catch { view = headTail(full, room); break; } }
    if (view.length > room) view = headTail(view, room);
  }
  return { content: view + footer, err, ref: saved ? id : null, chars: full.length, kept: view.length };
}

/** Lee más de un resultado guardado: por tramo (offset/length) o filtrando líneas (grep + contexto). */
export function read({ session, id, offset = 0, length = 12000, grep = '', context = 2 }) {
  const rid = String(id || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!/^R\d+$/.test(rid)) return { error: 'id no válido: usa el que aparece al final del resultado recortado (por ejemplo R12).' };
  let full; try { full = fs.readFileSync(path.join(session.resultsDir, rid + '.txt'), 'utf8'); } catch { return { error: `No encuentro el resultado ${rid} en esta conversación (puede haberse limpiado). Repite la herramienta que lo produjo.` }; }
  const len = Math.max(500, Math.min(40000, Number(length) || 12000));
  if (grep) {
    let re; const g = String(grep);
    const m = /^\/(.+)\/([a-z]*)$/.exec(g);
    try { re = m ? new RegExp(m[1], m[2].includes('i') ? 'i' : '') : new RegExp(g.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'); } catch { return { error: 'La expresión de búsqueda no es válida.' }; }
    /* un JSON en una sola línea no tiene «líneas»: se parte por separadores naturales para que el filtro sirva */
    let lines = full.split('\n');
    if (lines.length < 4 && full.length > 4000) lines = full.split(/(?<=\},)|(?<=\\n)|(?<=\],)/);
    const ctx = Math.max(0, Math.min(8, Number(context) || 0)); const hits = []; let total = 0; let used = 0;
    for (let i = 0; i < lines.length; i++) {
      if (!re.test(lines[i])) continue; total++;
      const from = Math.max(0, i - ctx), to = Math.min(lines.length - 1, i + ctx);
      const chunk = lines.slice(from, to + 1).join('\n').slice(0, 3000);
      if (used + chunk.length > len) continue;
      hits.push({ line: i + 1, text: chunk }); used += chunk.length;
    }
    return { ok: true, id: rid, total_chars: full.length, matches: total, shown: hits.length, hits, ...(total > hits.length ? { note: 'Hay más coincidencias de las que caben: afina la búsqueda.' } : {}) };
  }
  const off = Math.max(0, Math.min(full.length, Number(offset) || 0));
  const text = full.slice(off, off + len);
  return { ok: true, id: rid, total_chars: full.length, offset: off, length: text.length, text, ...(off + text.length < full.length ? { next_offset: off + text.length } : { end: true }) };
}

export default { RESULTS_BUILD, CAPS, capFor, ingest, read };
