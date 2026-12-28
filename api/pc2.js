// /api/pc2.js — CONTROL 2 · la API del DUEÑO (lo que usa «En directo» y la pantalla de dispositivos)
// =====================================================================================================================
// Pide la sesión del dueño en CADA petición y, si viene de un navegador, que salga de la propia casa (Origin /
// Sec-Fetch-Site). Lo que cambia algo va SOLO por POST con JSON. Es un manejador nuevo: funciona nada más instalar.
//   GET  ?action=boot                      → dispositivos, tareas vivas, últimas tareas, si hay un emparejado abierto
//   GET  ?action=events&since=N&wait=25    → sucesos desde N (espera larga: una petición, no un sondeo)
//   GET  ?action=task&id=…                 → una tarea entera (viva, o reconstruida del registro)
//   GET  ?action=shot&id=…                 → la última imagen que vio el agente en esa tarea (binario)
//   GET  ?action=history                   → las últimas tareas
//   POST pair_start { talk? } · pair_cancel → código de un solo uso para emparejar un aparato (talk: nace pudiendo hablar con Bytgon)
//   POST carrier { bridge }                → credencial de 12 h para que ESTA pestaña lleve un Puente v224
//   POST device_rename { id, name } · device_flags { id, enabled?, unattended?, talk? } · device_revoke { id }
//   POST confirm { task, confirm, answer: yes|always|no|stop }
//   POST stop { task? | device? | all? } · pause { task } · resume { task } · finish { task }
//   POST mode { task, mode: trust|ask, minutes? } · pace { task, pace: normal|slow } · note { task, text }
//   POST voice { text, conv?, busy?, lang? } → una frase DICHA (ya transcrita): parar · sí · no · pausa · sigue · ritmo · corrección.
//                                            Devuelve { did, say, pass }: pass = no era para Control (un mensaje normal del chat)
//   POST frames { device, on }             → pedir (o dejar de pedir) fotogramas a un aparato que sepa darlos
// La credencial de un dispositivo NO vale aquí (su puerta es /api/pc2-device). Nada de esto cuesta dinero.
// =====================================================================================================================
export const config = { runtime: 'nodejs', api: { bodyParser: false }, maxDuration: 60 };

import C, { PC2_BUILD, CONTRACT } from '../lib/pc2-core.js';
import { tasks as theTasks } from '../lib/pc2-task.js';
import { devices as theDevices } from '../lib/pc2-devices.js';
import { hub as theHub } from '../lib/pc2-hub.js';
import { log as theLog } from '../lib/pc2-log.js';
import { says as theSays } from '../lib/pc2-say.js';

function json(res, status, body) { res.statusCode = status; res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.setHeader('Cache-Control', 'no-store'); res.setHeader('x-pc2-build', PC2_BUILD); res.end(JSON.stringify(body)); }
async function readBody(req, limit = 256 * 1024) {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) return req.body;
  const chunks = []; let size = 0; for await (const c of req) { size += c.length; if (size > limit) throw Object.assign(new Error('demasiado grande'), { status: 413 }); chunks.push(c); }
  const txt = Buffer.concat(chunks).toString('utf8'); if (!txt) return {}; try { const j = JSON.parse(txt); return j && typeof j === 'object' && !Array.isArray(j) ? j : {}; } catch { throw Object.assign(new Error('el cuerpo no es JSON'), { status: 400 }); }
}
/** ¿La petición viene de la propia casa? (mismo criterio que la Terminal: un navegador dice de dónde sale; una herramienta sin navegador pasa con su credencial) */
function sameHouse(req) {
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim().toLowerCase();
  const o = String(req.headers.origin || '');
  if (o) { try { return !!host && new URL(o).host.toLowerCase() === host; } catch { return false; } }
  const sfs = String(req.headers['sec-fetch-site'] || '').toLowerCase();
  return !sfs || sfs === 'same-origin' || sfs === 'none';
}
function originOf(req) {
  const pub = String(process.env.BYTGON_PUBLIC_URL || '').trim().replace(/\/+$/, ''); if (/^https?:\/\//i.test(pub)) return pub;
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim(); if (!/^[A-Za-z0-9.\-:[\]]{1,255}$/.test(host)) return '';
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https' || (req.socket && req.socket.encrypted) ? 'https' : 'http';
  return proto + '://' + host;
}
/** Una tarea que ya no está en memoria, reconstruida de su registro (solo para verla). */
function fromLog(LG, id) {
  const r = LG.read(id, { from: 0, limit: 2000 }); if (!r.lines.length) return null;
  const head = (r.lines.find((l) => l.ev === 'open') || {}).task || { id }; const close = r.lines.filter((l) => l.ev === 'close').pop();
  return { ...head, state: close ? close.state : 'interrupted', reason: close ? close.reason : 'El servidor se reinició mientras trabajaba.', created: r.lines[0].t, updated: r.lines[r.lines.length - 1].t,
    actions: close ? close.actions : undefined, steps: r.lines.filter((l) => l.ev === 'step').slice(-200), confirm: null, shot: LG.readShot(id) ? { seq: 0 } : null, from_log: true };
}

export function makeHandler({ auth, tasks = null, devices = null, hub = null, log = null, says = null } = {}) {
  const T = tasks || theTasks(); const DV = devices || theDevices(); const H = hub || theHub(); const LG = log || theLog();
  const cut = (id) => { try { (says || theSays()).drop(id); } catch { /* sin esa parte */ } };   /* lo que ese aparato tuviera preguntado se corta */
  return async function handler(req, res) {
    try {
      if (process.env.BYTGON_PC2_OFF === '1') return json(res, 404, { ok: false, code: 'off', error: 'Control está apagado en esta instalación.' });
      if (req.method !== 'GET' && req.method !== 'POST') return json(res, 405, { ok: false, code: 'method', error: 'GET o POST.' });
      try { await auth(req); } catch { return json(res, 401, { ok: false, code: 'auth', error: 'Hace falta la sesión del dueño.' }); }
      if (!sameHouse(req)) return json(res, 403, { ok: false, code: 'origin', error: 'Control solo se maneja desde tu propio Bytgon.' });
      const u = new URL(req.url || '/', 'http://x'); const q = u.searchParams;

      if (req.method === 'GET') {
        const action = q.get('action') || 'boot';
        if (action === 'boot') return json(res, 200, { ok: true, build: PC2_BUILD, contract: CONTRACT, ...T.snapshot(), history: LG.list({ limit: 20, alive: T.alive }), limits: { pace: Object.keys(C.PACE), trust_minutes: C.TRUST_MAX_MS / 60000, budget: C.BUDGET } });
        if (action === 'events') {
          const ac = new AbortController(); res.on('close', () => ac.abort());
          const r = await T.eventsSince({ since: Number(q.get('since')) || 0, wait_s: Math.max(0, Math.min(25, Number(q.get('wait') ?? 25))), signal: ac.signal });
          if (res.writableEnded || res.destroyed) return undefined;
          return json(res, 200, { ok: true, ...r });
        }
        if (action === 'task') { const t = T.get(q.get('id')); return json(res, 200, { ok: true, task: t ? T.view(t, { steps: 200 }) : fromLog(LG, String(q.get('id') || '')) }); }
        if (action === 'shot') {
          const s = T.shotOf(q.get('id')); if (!s) return json(res, 404, { ok: false, code: 'no_shot', error: 'Esa tarea no tiene ninguna imagen.' });
          res.statusCode = 200; res.setHeader('Content-Type', s.mime); res.setHeader('Cache-Control', 'no-store'); res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox"); res.setHeader('x-pc2-shot', String(s.seq || 0));
          return res.end(s.buf);
        }
        if (action === 'history') return json(res, 200, { ok: true, history: LG.list({ limit: Math.max(1, Math.min(200, Number(q.get('limit')) || 50)), alive: T.alive }) });
        return json(res, 400, { ok: false, code: 'bad_request', error: 'Acción desconocida.' });
      }

      /* POST: solo JSON (un formulario de otra web no puede fabricar esta petición) */
      if (!/application\/json/i.test(String(req.headers['content-type'] || ''))) return json(res, 415, { ok: false, code: 'json', error: 'Se espera JSON.' });
      const b = await readBody(req); const action = String(b.action || '');
      const taskOr404 = () => { const t = T.get(b.task); if (!t) json(res, 404, { ok: false, code: 'no_task', error: 'Esa tarea ya no está abierta.' }); return t; };

      if (action === 'pair_start') { const p = DV.pairStart({ by: 'panel', talk: b.talk === true }); const origin = originOf(req); return json(res, 200, { ok: true, ...p, link: origin ? origin + '/pc2.html#par=' + p.code : '' }); }
      if (action === 'pair_cancel') return json(res, 200, DV.pairCancel());
      if (action === 'carrier') { const br = b.bridge && typeof b.bridge === 'object' ? b.bridge : {}; const r = DV.carrier({ bridge: { host: br.host, home: br.home, os: br.os, version: br.version }, by: 'panel' }); return json(res, 200, { ok: true, ...r, channel: '/api/pc2-device', epoch: H.epoch }); }
      if (action === 'device_rename') return json(res, 200, { ok: true, device: DV.rename(b.id, b.name) });
      if (action === 'device_flags') { const d = DV.setFlags(b.id, { enabled: typeof b.enabled === 'boolean' ? b.enabled : undefined, unattended: typeof b.unattended === 'boolean' ? b.unattended : undefined, talk: typeof b.talk === 'boolean' ? b.talk : undefined }); if (d.enabled === false) T.stopAll({ device: d.id, by: 'apagado por el dueño' }); if (d.enabled === false || d.talk === false) cut(d.id); T.emit('device', null, { device: d.id }); return json(res, 200, { ok: true, device: d }); }
      if (action === 'device_revoke') { const id = String(b.id || ''); T.stopAll({ device: id, by: 'dispositivo revocado' }); cut(id); const r = DV.revoke(id); H.drop(id); T.emit('device', null, { device: id, revoked: true }); return json(res, 200, r); }
      if (action === 'confirm') return json(res, 200, T.answer(b.task, b.confirm, String(b.answer || ''), 'panel'));
      if (action === 'stop') {
        if (b.all === true) return json(res, 200, T.stopAll({ by: 'panel' }));
        if (b.device) return json(res, 200, T.stopAll({ device: String(b.device), by: 'panel' }));
        const t = taskOr404(); if (!t) return undefined; return json(res, 200, T.stop(t, 'panel'));
      }
      if (action === 'pause') { const t = taskOr404(); if (!t) return undefined; return json(res, 200, T.pause(t, 'user', { byPerson: true })); }
      if (action === 'resume') { const t = taskOr404(); if (!t) return undefined; return json(res, 200, T.resume(t, 'panel')); }
      if (action === 'finish') { const t = taskOr404(); if (!t) return undefined; return json(res, 200, T.finish(t, { reason: 'cerrada por el dueño' })); }
      if (action === 'mode') { const t = taskOr404(); if (!t) return undefined; return json(res, 200, T.setMode(t, b.mode === 'trust' ? 'trust' : 'ask', Number(b.minutes) || 30)); }
      if (action === 'pace') { const t = taskOr404(); if (!t) return undefined; return json(res, 200, T.setPace(t, String(b.pace || ''))); }
      if (action === 'note') { const t = taskOr404(); if (!t) return undefined; return json(res, 200, await T.note(t, b.text)); }
      if (action === 'voice') { const text = String(b.text || '').slice(0, 600); if (!text.trim()) return json(res, 400, { ok: false, code: 'bad_request', error: 'Falta lo dicho.' }); return json(res, 200, await T.voice(text, { conv: String(b.conv || '').slice(0, 96), by: 'voz', busy: typeof b.busy === 'boolean' ? b.busy : null, lang: b.lang === 'en' ? 'en' : 'es' })); }
      if (action === 'frames') { if (!DV.get(b.device)) return json(res, 404, { ok: false, code: 'not_found', error: 'Ese dispositivo no existe.' }); return json(res, 200, { ok: true, want: H.wantFrames(String(b.device), b.on === true ? { fps: 1, edge: 960 } : null) }); }
      return json(res, 400, { ok: false, code: 'bad_request', error: 'Acción desconocida.' });
    } catch (e) {
      const status = Number(e && e.status) || 500;
      if (status === 413) { try { res.setHeader('Connection', 'close'); } catch { /* ya enviado */ } }
      if (res.writableEnded) return undefined;
      return json(res, status, { ok: false, code: (e && e.code) || 'error', error: status === 500 ? 'No se ha podido: ' + String((e && e.message) || e).slice(0, 200) : String(e.message) });
    }
  };
}

let H0 = null;
export default async function handler(req, res) {
  if (!H0) { const { verifyFirebaseHeaderOrThrow } = await import('./_bytgon_auth.js'); H0 = makeHandler({ auth: verifyFirebaseHeaderOrThrow }); }
  return H0(req, res);
}
