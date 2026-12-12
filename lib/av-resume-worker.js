// lib/av-resume-worker.js — v221 · AVATAR LAB 2 (parte 2): el HILO APARTE que lee el historial para el currículum
// =====================================================================================================================
// Recorre las conversaciones (history/conv-*.json: las vivas · history/AAAA-MM-DD/*.json: las archivadas) y saca, de cada llamada a
// una herramienta, la evidencia MÍNIMA: qué habilidades demuestra, qué día, si salió bien, y —solo de las vivas— en qué conversación
// y turno fue. Nunca sale de aquí un comando, un texto ni un nombre de archivo.
// Va en un hilo aparte porque son cientos de megas de JSON (lección de la v205: leer el historial en el hilo del servidor lo colgaba).
// Es incremental: solo se leen los archivos cuya fecha o tamaño han cambiado.
//   workerData: { root, known: { rel: [mtimeMs, tamaño] }, limitMs? }
//   mensaje de vuelta: { ok, files: { rel: [m, s] }, gone: [rel…], ev: { clave: [día, bien, 'habilidad:peso,…', ts, conv, turno] }, stats }
// La CLAVE de una evidencia es el identificador del mensaje (`mid`): el mismo mensaje está en varias copias y solo cuenta una vez.
// =====================================================================================================================
import fs from 'node:fs';
import path from 'node:path';
import { parentPort, workerData } from 'node:worker_threads';
import K from './av-skills.js';

const DAY = 86400000;
/** Los archivos del historial: [{ rel, abs, m, s, live }] (las vivas al final: su conversación y su turno ganan al fundir). */
export function listFiles(root) {
  const base = path.join(root, 'history'); const out = []; let top = [];
  try { top = fs.readdirSync(base, { withFileTypes: true }); } catch { return out; }
  const push = (rel, live) => { try { const st = fs.statSync(path.join(root, rel)); if (st.isFile() && st.size > 2 && st.size < 96 * 1048576) out.push({ rel, abs: path.join(root, rel), m: Math.round(st.mtimeMs), s: st.size, live }); } catch { /* se fue */ } };
  for (const e of top) if (e.isDirectory() && /^\d{4}-\d{2}-\d{2}$/.test(e.name)) { let fl = []; try { fl = fs.readdirSync(path.join(base, e.name)); } catch { fl = []; } for (const f of fl) if (/^conversation_.*\.json$/.test(f)) push('history/' + e.name + '/' + f, false); }
  for (const e of top) if (e.isFile() && /^conv-.+\.json$/.test(e.name) && e.name !== 'conv-index.json') push('history/' + e.name, true);
  return out;
}
/** Las evidencias de UN archivo: { clave: [día, bien, 'hab:peso,…', ts (s), conv, turno] } y cuántas llamadas tenía. */
export function scanFile(abs, live) {
  const ev = {}; let calls = 0; let j = null;
  try { j = JSON.parse(fs.readFileSync(abs, 'utf8')); } catch { return { ev, calls, bad: true }; }
  const msgs = Array.isArray(j) ? j : (j && Array.isArray(j.messages) ? j.messages : []); const conv = live && j && typeof j.id === 'string' ? j.id.slice(0, 80) : '';
  for (const m of msgs) {
    if (!m || m.role !== 'tool' || !m.name || m.name === 'notice' || m.name === 'provider_error') continue; calls++;
    let d = []; try { d = K.detect(m); } catch { d = []; } if (!d.length) continue;
    const ts = Number(m.ts) || 0; if (!ts) continue;
    const key = typeof m.mid === 'string' && m.mid ? m.mid.slice(0, 48) : ts + ':' + String(m.name).slice(0, 24);
    ev[key] = [Math.floor(ts / DAY), K.isOk(m.result) ? 1 : 0, d.map(([id, w]) => id + ':' + w).join(','), Math.floor(ts / 1000), conv, live && m.turn_id != null ? Number(m.turn_id) || 0 : 0];
  }
  return { ev, calls };
}
/** Una pasada: lee lo que ha cambiado y dice lo que ha desaparecido. */
export function scan({ root, known = {}, limitMs = 0 } = {}) {
  const t0 = Date.now(); const files = listFiles(root); const seen = {}; const ev = {}; const stats = { files: files.length, read: 0, bytes: 0, calls: 0, evidence: 0, bad: 0, partial: false };
  for (const f of files) {
    const k = known[f.rel];
    if (k && k[0] === f.m && k[1] === f.s) { seen[f.rel] = k; continue; }
    if (limitMs && Date.now() - t0 > limitMs) { stats.partial = true; continue; }          /* lo que no dé tiempo, en la siguiente pasada */
    const r = scanFile(f.abs, f.live); stats.read++; stats.bytes += f.s; stats.calls += r.calls; if (r.bad) stats.bad++;
    for (const [key, v] of Object.entries(r.ev)) { const old = ev[key]; if (!old || (v[4] && !old[4])) ev[key] = v; stats.evidence++; }
    seen[f.rel] = [f.m, f.s];
  }
  const now = new Set(files.map((f) => f.rel)); const gone = Object.keys(known).filter((rel) => !now.has(rel));
  stats.ms = Date.now() - t0;
  return { ok: true, files: seen, gone, ev, stats };
}
if (parentPort) { try { parentPort.postMessage(scan(workerData || {})); } catch (e) { parentPort.postMessage({ ok: false, error: String((e && e.message) || e).slice(0, 300) }); } }
export default { listFiles, scanFile, scan };
