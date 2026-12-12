// lib/mm-index.js — 🐲 Bytgon · v205 «Memoria 2» · PUENTE con el hilo del índice (lib/mm-index-worker.js)
// =====================================================================================================================
// El servidor nunca indexa: se lo encarga a un hilo aparte y sigue atendiendo. Este módulo arranca ese hilo cuando hace
// falta, le pasa las consultas y devuelve las respuestas. Si el hilo se cae o se queda sin memoria (tiene un tope
// propio), el servidor ni se entera: se levanta otro y la consulta se reintenta una vez. Si no hay hilos disponibles
// (entorno sin worker_threads), las consultas fallan con un mensaje claro en vez de bloquear.
// También recibe del hilo las «palabras vecinas» aprendidas de las conversaciones y se las presta a la evocación.
// =====================================================================================================================
import { Worker } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import ST from './mm-store.js';
import R from './mm-recall.js';

export const INDEX_BUILD = 206;
const HERE = path.dirname(fileURLToPath(import.meta.url));
const X = { w: null, seq: 0, wait: new Map(), boots: 0, lastCrash: 0, crashes: 0, status: null, progress: null, background: 0, lastSync: 0, syncing: null, lastError: '' };

function spawn() {
  if (X.w) return X.w;
  const file = path.join(HERE, 'mm-index-worker.js');
  const w = new Worker(file, { workerData: { root: ST.ROOT(), dataDir: ST.P.data() }, resourceLimits: { maxOldGenerationSizeMb: Number(process.env.BYTGON_MEMORY_HEAP_MB) || 640 }, name: 'bytgon-memoria' });
  X.w = w; X.boots++;
  w.on('message', (m) => {
    if (!m || typeof m !== 'object') return;
    if (m.id && X.wait.has(m.id)) { const p = X.wait.get(m.id); X.wait.delete(m.id); clearTimeout(p.timer); if (m.ok) p.res(m.result); else p.rej(new Error(m.error || 'fallo del índice')); return; }
    if (m.ev === 'progress') { X.progress = { ...m, at: Date.now() }; ST.bus.emit('index', { type: 'progress', phase: m.phase, done: m.done, total: m.total }); }
    else if (m.ev === 'synced') { X.status = m.status; X.progress = null; X.lastSync = Date.now(); ST.bus.emit('index', { type: 'synced', version: m.version, ms: m.ms }); }
    else if (m.ev === 'background') { try { R.setBackground({ n: m.n, df: m.df }); R.setAssociations(m.assoc); X.background = Date.now(); } catch {} }
  });
  const down = (why) => { if (X.w !== w) return; X.w = null; X.lastCrash = Date.now(); X.crashes++; X.lastError = String(why || '').slice(0, 300); X.syncing = null; for (const [, p] of X.wait) { clearTimeout(p.timer); p.rej(new Error('el índice se reinició: ' + X.lastError)); } X.wait.clear(); ST.bus.emit('index', { type: 'down', error: X.lastError }); };
  w.on('error', (e) => down((e && e.message) || e)); w.on('exit', (code) => { if (code !== 0) down('salió con código ' + code); else if (X.w === w) X.w = null; });
  if (typeof w.unref === 'function') w.unref();
  return w;
}
function send(op, args, timeoutMs) {
  return new Promise((res, rej) => {
    let w; try { w = spawn(); } catch (e) { return rej(new Error('No se pudo arrancar el índice: ' + ((e && e.message) || e))); }
    const id = ++X.seq; const timer = setTimeout(() => { if (X.wait.delete(id)) rej(new Error('el índice tardó más de ' + Math.round(timeoutMs / 1000) + ' s en «' + op + '»')); }, timeoutMs); if (timer.unref) timer.unref();
    X.wait.set(id, { res, rej, timer });
    try { w.postMessage({ id, op, args }); } catch (e) { clearTimeout(timer); X.wait.delete(id); rej(e); }
  });
}
/** Llama al hilo. Si se cayó a mitad, lo levanta y reintenta una vez (salvo que lleve varias caídas seguidas). */
export async function call(op, args = {}, { timeoutMs = 20000 } = {}) {
  try { return await send(op, args, timeoutMs); }
  catch (e) { if (/se reinició/.test(String(e && e.message)) && X.crashes < 6 && Date.now() - X.lastCrash < 2000) return send(op, args, timeoutMs); throw e; }
}
/** Pone el índice al día. Varias peticiones a la vez comparten la misma pasada. */
export function sync({ force = false, only = null } = {}) {
  if (X.syncing && !force) {
    /* hay una puesta al día en curso: lo que se pide ahora NO se pierde, se encadena detrás (antes, guardar una nota mientras
       se leía una conversación dejaba la nota fuera del índice hasta la siguiente pasada) */
    X.next = X.next === undefined ? (only ? new Set(only) : null) : (X.next === null || !only ? null : new Set([...X.next, ...only]));
    if (!X.chain) X.chain = X.syncing.catch(() => {}).then(() => { const n = X.next; X.next = undefined; X.chain = null; return sync({ only: n ? [...n] : null }); });
    return X.chain;
  }
  const p = call('sync', { force, only, gen: ST.gen() }, { timeoutMs: 180000 }).finally(() => { if (X.syncing === p) X.syncing = null; });
  X.syncing = p; return p;
}
/** Asegura que el índice está al día «lo bastante»: sincroniza si nunca se hizo o si pasó `maxAgeMs`. No lanza. */
export async function ensure({ maxAgeMs = 30000, wait = true } = {}) {
  if (X.lastSync && Date.now() - X.lastSync < maxAgeMs && X.w) return true;
  const p = sync().catch(() => null); if (wait) await p; return true;
}
export async function status() { let s = null; try { s = await call('status', {}, { timeoutMs: 4000 }); X.status = s; } catch (e) { s = X.status ? { ...X.status, stale: true } : null; } return { running: !!X.w, boots: X.boots, crashes: X.crashes, last_error: X.lastError || undefined, last_sync: X.lastSync, syncing: !!X.syncing, progress: X.progress && Date.now() - X.progress.at < 15000 ? X.progress : null, associations: !!X.background, index: s }; }
export const search = (a) => call('search', a);
export const graph = (a) => call('graph', a, { timeoutMs: 30000 });
export const keyword = (a) => call('keyword', a);
export const timeline = (a) => call('timeline', a);
export const day = (a) => call('day', a);
export const convs = (a) => call('convs', a);
export const conv = (a) => call('conv', a);
export const docinfo = (a) => call('docinfo', a);
export const suggest = (a) => call('suggest', a, { timeoutMs: 5000 });
/* v206 · el cerebro */
export const neighbors = (a) => call('neighbors', a);
export const pathBetween = (a) => call('path', a, { timeoutMs: 30000 });
export const insights = (a) => call('insights', a, { timeoutMs: 30000 });
export const series = (a) => call('series', a);
export const ideasOf = (a) => call('ideasOf', a, { timeoutMs: 4000 });
export const ideaSuggest = (a) => call('ideaSuggest', a, { timeoutMs: 5000 });
export async function stop() { const w = X.w; X.w = null; if (w) { try { await w.terminate(); } catch {} } }
export const running = () => !!X.w;

export default { INDEX_BUILD, call, sync, ensure, status, search, graph, keyword, neighbors, pathBetween, insights, series, ideasOf, ideaSuggest, timeline, day, convs, conv, docinfo, suggest, stop, running };
