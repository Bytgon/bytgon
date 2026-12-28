// lib/pc2-log.js — CONTROL 2 · EL REGISTRO DE LO HECHO
// =====================================================================================================================
// Cada tarea deja un archivo de líneas (una por suceso) en data/pc2/tasks/<tarea>.jsonl y, aparte, la ÚLTIMA imagen que vio
// el agente en data/pc2/shots/. Sirve para «En directo» (qué ha hecho, paso a paso), para revisar después una tarea y para
// saber, tras un reinicio, que una tarea se quedó a medias (tiene «open» y no tiene «close» → «interrumpida»).
// Lo que NO se guarda nunca: lo tecleado en campos secretos, el contenido de los archivos escritos y las imágenes anteriores
// (los argumentos llegan aquí ya recortados por pc2-core.redactArgs).
// Un fallo al escribir el registro no puede romper una tarea: se cuenta y se sigue.
// Datos del dueño: no borrar (shots/ es caché y sí se puede).
// =====================================================================================================================
import fs from 'node:fs';
import path from 'node:path';
import { baseDir } from './pc2-devices.js';

export const LOG_BUILD = 'pc2-1';
const okId = (id) => /^[A-Za-z0-9_-]{4,48}$/.test(String(id || ''));
const EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };

export function createLog({ dir = null, now = Date.now, keepIndex = 300 } = {}) {
  const D = () => dir || baseDir();
  const tasksDir = () => path.join(D(), 'tasks'); const shotsDir = () => path.join(D(), 'shots');
  const indexFile = () => path.join(tasksDir(), 'index.json');
  let failures = 0; let made = false;
  const ensure = () => { if (made) return; fs.mkdirSync(tasksDir(), { recursive: true, mode: 0o700 }); fs.mkdirSync(shotsDir(), { recursive: true, mode: 0o700 }); made = true; };
  const safe = (fn, fallback = null) => { try { return fn(); } catch { failures++; return fallback; } };
  const readIndex = () => { try { const j = JSON.parse(fs.readFileSync(indexFile(), 'utf8')); return j && Array.isArray(j.tasks) ? j : { v: 1, tasks: [] }; } catch { return { v: 1, tasks: [] }; } };
  const writeIndex = (ix) => { const f = indexFile(); const tmp = f + '.' + process.pid + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(ix), { mode: 0o600 }); fs.renameSync(tmp, f); };
  const line = (taskId, ev, data) => { if (!okId(taskId)) return; safe(() => { ensure(); fs.appendFileSync(path.join(tasksDir(), taskId + '.jsonl'), JSON.stringify({ t: now(), ev, ...data }) + '\n', { mode: 0o600 }); }); };

  /** Abre el registro de una tarea. `task` = { id, device, device_name, conv, goal, mode, unattended } */
  function open(task) {
    if (!task || !okId(task.id)) return;
    const head = { id: task.id, device: task.device, device_name: String(task.device_name || '').slice(0, 60), conv: String(task.conv || '').slice(0, 96), goal: String(task.goal || '').slice(0, 300), mode: task.mode, unattended: !!task.unattended };
    line(task.id, 'open', { task: head });
    safe(() => { const ix = readIndex(); ix.tasks = ix.tasks.filter((x) => x.id !== task.id); ix.tasks.unshift({ ...head, opened: now(), closed: 0, state: 'running', actions: 0 }); ix.tasks = ix.tasks.slice(0, keepIndex); writeIndex(ix); });
  }
  /** Un paso (ya sin secretos). */
  const step = (taskId, rec) => line(taskId, 'step', rec);
  /** Cualquier otro suceso: confirm, answer, pause, resume, mode, pace, note, stop… */
  const note = (taskId, ev, data = {}) => line(taskId, String(ev).slice(0, 20), data);
  /** Cierra el registro. */
  function close(taskId, { state = 'done', reason = '', actions = 0 } = {}) {
    line(taskId, 'close', { state, reason: String(reason || '').slice(0, 200), actions });
    safe(() => { const ix = readIndex(); const it = ix.tasks.find((x) => x.id === taskId); if (it) { it.state = state; it.closed = now(); it.actions = actions; it.reason = String(reason || '').slice(0, 200); writeIndex(ix); } });
  }
  /** La última imagen de la tarea (sustituye a la anterior). */
  function shot(taskId, image) {
    if (!okId(taskId) || !image || !EXT[image.mime]) return;
    safe(() => { ensure(); for (const e of Object.values(EXT)) { const old = path.join(shotsDir(), taskId + '.' + e); if (e !== EXT[image.mime] && fs.existsSync(old)) fs.rmSync(old, { force: true }); }
      fs.writeFileSync(path.join(shotsDir(), taskId + '.' + EXT[image.mime]), Buffer.from(image.base64, 'base64'), { mode: 0o600 }); });
  }
  function readShot(taskId) {
    if (!okId(taskId)) return null;
    for (const [mime, e] of Object.entries(EXT)) { const f = path.join(shotsDir(), taskId + '.' + e); try { return { mime, buf: fs.readFileSync(f) }; } catch { /* siguiente */ } }
    return null;
  }
  /** Las últimas tareas. `alive(id)` dice si una tarea sigue en memoria: las que constan abiertas y no lo están quedaron interrumpidas por un reinicio. */
  function list({ limit = 50, alive = null } = {}) {
    const ix = readIndex();
    return ix.tasks.slice(0, Math.max(1, Math.min(keepIndex, limit))).map((x) => (x.state === 'running' && !x.closed && alive && !alive(x.id) ? { ...x, state: 'interrupted' } : x));
  }
  /** Las líneas de una tarea, desde `from` (número de línea). */
  function read(taskId, { from = 0, limit = 400 } = {}) {
    if (!okId(taskId)) return { lines: [], next: 0, total: 0 };
    let raw = ''; try { raw = fs.readFileSync(path.join(tasksDir(), taskId + '.jsonl'), 'utf8'); } catch { return { lines: [], next: 0, total: 0 }; }
    const all = raw.split('\n').filter(Boolean); const start = Math.max(0, Number(from) || 0); const out = [];
    for (const l of all.slice(start, start + Math.max(1, Math.min(2000, limit)))) { try { out.push(JSON.parse(l)); } catch { /* una línea rota no tapa las demás */ } }
    return { lines: out, next: Math.min(all.length, start + out.length), total: all.length };
  }
  return { open, step, note, close, shot, readShot, list, read, failures: () => failures };
}

let LOG = null;
export function log() { if (!LOG) LOG = createLog(); return LOG; }
export default { LOG_BUILD, createLog, log };
