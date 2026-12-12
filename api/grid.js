// /api/grid.js — 🕸 BYTGON GRID (v53)
// Cómputo compartido: dispositivos que COMPARTEN su modelo local (workers)
// atienden trabajos de dispositivos que los CONSUMEN. Cola en memoria con
// long-poll — perfecta en el VPS (proceso persistente). En Vercel serverless
// cada instancia es efímera: se avisa honestamente en status.
//
// Flujo:
//   consumidor  POST ?action=submit {model,messages,…}      → {id}
//   worker      GET  ?action=take&wid=w1   (long-poll 25s)  → {id, body} | 204
//   worker      POST ?action=chunk {id, delta|done,ok,error}
//   consumidor  GET  ?action=read&id&cursor (long-poll)     → {chunks, cursor, done, ok, error}
//   cualquiera  GET  ?action=grid_status                    → {ok, workers, queued, running}
//
// Hoy: multi-dispositivo de la MISMA cuenta (ADMIN_EMAILS). Mañana: comunidad
// (cuando exista auth multi-usuario, esta misma cola sirve tal cual).

import { verifyFirebaseHeaderOrThrow } from './_bytgon_auth.js';

export const config = { maxDuration: 300 };

const S = globalThis.__BYTGON_GRID || (globalThis.__BYTGON_GRID = {
  queue: [],            // ids pendientes de que un worker los tome
  jobs: new Map(),      // id → { body, chunks:[], done, ok, error, created, updated, takenBy }
  workers: new Map()    // wid → { seen, info } · v65 FEDERADO: info = recursos del nodo
});

const now = () => Date.now();
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
/* v65 — compat: los workers antiguos guardaban wid → lastSeen (número). */
const wSeen = (w) => (typeof w === 'number' ? w : (w && w.seen) || 0);
const wInfo = (w) => (w && typeof w === 'object' ? (w.info || null) : null);
function touchWorker(wid, info) {
  const cur = S.workers.get(wid);
  S.workers.set(wid, { seen: now(), info: info || wInfo(cur) });
}
function prune() {
  const t = now();
  for (const [id, j] of S.jobs) if (t - j.updated > 10 * 60e3) S.jobs.delete(id);
  S.queue = S.queue.filter(id => S.jobs.has(id));
  for (const [wid, w] of S.workers) if (t - wSeen(w) > WORKER_TTL_MS) S.workers.delete(wid);
}
/* v217 · PRESENCIA MÁS BARATA. Cada panel abierto se anunciaba cada 20 s y además pedía el estado: dos peticiones por latido y unas
   700 por hora con el panel quieto (el Grid era lo que más pedía en reposo). Ahora:
     · el anuncio DEVUELVE el estado (una petición por latido);
     · un nodo aguanta 150 s sin anunciarse (antes 45 s) y el estado dice `ttl_s`, así el panel nuevo late cada minuto;
       los paneles antiguos siguen latiendo cada 20 s sin enterarse. */
const WORKER_TTL_MS = 150e3;
function statusOf() {
  const running = [...S.jobs.values()].filter(j => !j.done && j.takenBy).length;
  const t = now();
  const nodes = [...S.workers.entries()].map(([wid, w]) => {
    const i = wInfo(w) || {};
    return {
      wid, seen_ago_s: Math.round((t - wSeen(w)) / 1000),
      busyLLM: !!i.busyLLM, /* v124: nodo protegido — está corriendo su LLM local */
      name: i.name || null, kind: i.kind || null, ramGB: i.ramGB || null,
      webgpu: !!i.webgpu, gpu: i.gpu || null, backend: i.backend || null,
      maxModelMB: i.maxModelMB || null, models: Array.isArray(i.models) ? i.models.slice(0, 40) : null,
      sharing: !!i.sharing, jobsDone: i.jobsDone || 0, tokensServed: i.tokensServed || 0
    };
  });
  // workers = nodos que COMPARTEN (pueden tomar trabajos). Los antiguos
  // (info=null, del flujo v53) se cuentan como sharing por compatibilidad.
  const sharingCount = nodes.filter(n => n.sharing || n.maxModelMB == null).length;
  const totals = {
    nodes: nodes.length,
    ramGB: Math.round(nodes.reduce((a, n) => a + (n.ramGB || 0), 0) * 10) / 10,
    /* v124 — HONESTIDAD: la suma de RAM sirve para REPARTIR tareas entre
       nodos; un modelo LOCAL corre entero en UN nodo → su techo real es
       el MAYOR nodo, no la suma. */
    maxSingleRamGB: nodes.reduce((a, n) => Math.max(a, n.ramGB || 0), 0),
    busyLLMNodes: nodes.filter(n => n.busyLLM).length,
    maxModelMB: nodes.reduce((a, n) => Math.max(a, n.maxModelMB || 0), 0),
    webgpuNodes: nodes.filter(n => n.webgpu).length,
    models: [...new Set(nodes.flatMap(n => n.models || []))].slice(0, 60)
  };
  return {
    ok: true, workers: sharingCount, presence: S.workers.size, queued: S.queue.length, running,
    nodes, totals, ttl_s: Math.round(WORKER_TTL_MS / 1000),
    ephemeral: !!process.env.VERCEL && !process.env.BYTGON_PROJECT_ROOT,   // aviso honesto: en Vercel la cola no persiste entre instancias
    note: process.env.VERCEL && !process.env.BYTGON_PROJECT_ROOT ? 'Grid funciona mejor en el VPS (proceso persistente).' : undefined
  };
}
function json(res, code, obj) { res.statusCode = code; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(obj)); }
function readBody(req) {
  return new Promise((resolve, reject) => {
    let b = ''; req.on('data', c => { b += c; if (b.length > 1e6) { reject(new Error('body demasiado grande')); try { req.destroy(); } catch {} } });
    req.on('end', () => { try { resolve(b ? JSON.parse(b) : {}); } catch (e) { reject(new Error('JSON inválido')); } });
    req.on('error', reject);
  });
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', req.headers.origin || '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  if (req.method === 'OPTIONS') { res.statusCode = 204; return res.end(); }

  let who;
  try { who = await verifyFirebaseHeaderOrThrow(req); }
  catch (e) { return json(res, 401, { error: 'auth: ' + (e.message || e) }); }

  const url = new URL(req.url, 'http://x');
  const action = url.searchParams.get('action') || 'grid_status';
  prune();

  try {
    /* ---------- estado (v65: FEDERADO — nodos con recursos + agregados) ---------- */
    if (action === 'grid_status') return json(res, 200, statusOf());

    /* ---------- v65: worker anuncia sus RECURSOS (nombre, RAM, GPU, modelos) ---------- */
    if (action === 'announce' && req.method === 'POST') {
      const b = await readBody(req);
      const wid = String(b.wid || '').slice(0, 24);
      if (!wid) return json(res, 400, { error: 'wid requerido' });
      const i = (b.info && typeof b.info === 'object') ? b.info : {};
      /* v124 — DEDUPE por dispositivo: si otro wid anunció el mismo deviceId
         (pestaña vieja, recarga), se retira — adiós nodos fantasma. */
      const devId = String(i.deviceId || '').slice(0, 24);
      if (devId) for (const [w2, ww] of S.workers) {
        const inf = wInfo(ww); if (w2 !== wid && inf && inf.deviceId === devId) S.workers.delete(w2);
      }
      touchWorker(wid, {
        deviceId: devId || null,
        busyLLM: !!i.busyLLM,
        name: String(i.name || '').slice(0, 40) || null,
        kind: ['browser', 'desktop', 'vps', 'movil', 'otro'].includes(i.kind) ? i.kind : 'otro',
        ramGB: Math.max(0, Math.min(4096, Number(i.ramGB) || 0)) || null,
        webgpu: !!i.webgpu,
        gpu: String(i.gpu || '').slice(0, 60) || null,
        backend: String(i.backend || '').slice(0, 20) || null,
        maxModelMB: Math.max(0, Math.min(4e6, Number(i.maxModelMB) || 0)) || null,
        models: Array.isArray(i.models) ? i.models.map(m => String(m).slice(0, 80)).slice(0, 40) : null,
        sharing: !!i.sharing,
        jobsDone: Number(i.jobsDone) || 0,
        tokensServed: Number(i.tokensServed) || 0,
        owner: who.email
      });
      return json(res, 200, { ok: true, wid, nodes: S.workers.size, status: statusOf() });   /* v217: el estado viaja con el anuncio */
    }

    /* ---------- consumidor: enviar trabajo ---------- */
    if (action === 'submit' && req.method === 'POST') {
      const b = await readBody(req);
      if (!Array.isArray(b.messages) || !b.messages.length) return json(res, 400, { error: 'messages requerido' });
      if (S.queue.length >= 20) return json(res, 429, { error: 'cola llena (20)' });
      const id = 'g' + now().toString(36) + Math.random().toString(36).slice(2, 7);
      S.jobs.set(id, {
        body: {
          model: String(b.model || '').slice(0, 120),
          messages: b.messages.slice(-24).map(m => ({ role: m.role === 'assistant' ? 'assistant' : m.role === 'system' ? 'system' : 'user', content: String(m.content || '').slice(0, 6000) })),
          temperature: typeof b.temperature === 'number' ? b.temperature : undefined,
          max_tokens: Math.min(Number(b.max_tokens) || 900, 1600),
          stop: Array.isArray(b.stop) ? b.stop.slice(0, 4).map(s => String(s).slice(0, 20)) : undefined
        },
        chunks: [], done: false, ok: null, error: null, created: now(), updated: now(), takenBy: null, owner: who.email
      });
      S.queue.push(id);
      return json(res, 200, { id });
    }

    /* ---------- worker: tomar trabajo (long-poll) ---------- */
    if (action === 'take') {
      const wid = (url.searchParams.get('wid') || 'w').slice(0, 24);
      const deadline = now() + 25e3;
      while (now() < deadline) {
        touchWorker(wid);
        /* v65 — ENRUTADO POR CAPACIDAD: si este worker anunció sus modelos,
           prefiere un trabajo cuyo modelo SÍ pueda correr; si en la cola solo
           hay trabajos ajenos a su lista y hay MÁS workers vivos que podrían
           atenderlos, los deja pasar 1 ronda. Nunca bloquea: si es el único
           nodo, toma lo primero (el motor cliente degrada al modelo que tenga). */
        const myInfo = wInfo(S.workers.get(wid));
        /* v124 — PRIORIDAD AL LLM LOCAL: si este nodo anunció que está
           generando con su modelo local Y hay más nodos vivos, no se le
           asignan trabajos (que respire); si es el único, sí (nunca bloquea). */
        if (myInfo && myInfo.busyLLM && S.workers.size > 1) { await sleep(900); continue; }
        const myModels = myInfo && Array.isArray(myInfo.models) && myInfo.models.length ? new Set(myInfo.models) : null;
        let pickIdx = -1;
        if (S.queue.length) {
          if (myModels) {
            pickIdx = S.queue.findIndex(qid => { const jq = S.jobs.get(qid); return jq && !jq.done && (!jq.body.model || myModels.has(jq.body.model)); });
            if (pickIdx < 0 && S.workers.size <= 1) pickIdx = 0;              // único nodo → toma igualmente
            if (pickIdx < 0 && (S.jobs.get(S.queue[0])?.created || 0) < now() - 8000) pickIdx = 0; // nadie lo tomó en 8s → rescate
          } else pickIdx = 0;
        }
        if (pickIdx >= 0) {
          const id = S.queue.splice(pickIdx, 1)[0];
          const j = S.jobs.get(id);
          if (j && !j.done) { j.takenBy = wid; j.updated = now(); return json(res, 200, { id, body: j.body }); }
          continue; // job podado/terminado → siguiente
        }
        await sleep(700);
        if (req.destroyed) return; // el worker cortó
      }
      res.statusCode = 204; return res.end();
    }

    /* ---------- worker: empujar resultado ---------- */
    if (action === 'chunk' && req.method === 'POST') {
      const b = await readBody(req);
      const j = S.jobs.get(String(b.id || ''));
      if (!j) return json(res, 404, { error: 'job no existe (¿expiró?)' });
      if (typeof b.delta === 'string' && b.delta) { j.chunks.push(b.delta.slice(0, 8000)); }
      if (b.done) { j.done = true; j.ok = b.ok !== false; j.error = b.error ? String(b.error).slice(0, 300) : null; }
      j.updated = now();
      return json(res, 200, { ok: true });
    }

    /* ---------- consumidor: leer resultado (long-poll) ---------- */
    if (action === 'read') {
      const id = String(url.searchParams.get('id') || '');
      let cursor = Math.max(0, Number(url.searchParams.get('cursor')) || 0);
      const j = S.jobs.get(id);
      if (!j) return json(res, 404, { error: 'job no existe (¿expiró?)' });
      const deadline = now() + 25e3;
      while (now() < deadline) {
        if (j.chunks.length > cursor || j.done) {
          const chunks = j.chunks.slice(cursor);
          return json(res, 200, { chunks, cursor: j.chunks.length, done: j.done, ok: j.ok, error: j.error });
        }
        await sleep(400);
        if (req.destroyed) return;
      }
      return json(res, 200, { chunks: [], cursor, done: false });
    }

    return json(res, 400, { error: 'action desconocida: ' + action });
  } catch (e) {
    return json(res, 500, { error: String(e && e.message || e).slice(0, 300) });
  }
}
