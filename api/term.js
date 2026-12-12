// /api/term.js — v219 · TERMINAL DE BYTGON: la API de la terminal de verdad (sesiones que no se cortan, en directo)
// =====================================================================================================================
// Pide la sesión del dueño en CADA petición y, si viene de un navegador, que sea de la propia casa (Origin / Sec-Fetch-Site).
//   GET  ?action=boot                         → qué hay en esta máquina (persistencia, shell, claude) y las sesiones vivas
//   GET  ?action=list                         → sesiones vivas
//   GET  ?action=stream&name=&cols=&rows=&since=   → EL DIRECTO (text/event-stream), un evento por línea `data: …`:
//          h{…}        saludo: cid (para escribir), reset (¿empezar de cero?), first (número de la primera pieza), tamaños, título
//          p<base64>   preámbulo (modos de terminal vigentes donde empieza lo guardado)        — no cuenta como pieza
//          d<base64>   salida del programa (pieza)        z[cols,rows]   cambio de tamaño (pieza)
//          e{seq}      fin de lo guardado: desde aquí es directo
//          x<código>   el programa de la sesión ha terminado          c   el enganche se cortó: vuelve a conectar con `since`
//   POST { action:'open', name?, cwd?, cols, rows, cmd? }   → crea la sesión si no existe → { name, persist }
//   POST { action:'input', cid, data? , bin?, resp?, cols?, rows? }  → lo tecleado (texto, o base64 en `bin`), y de paso el tamaño;
//          `resp` = respuesta automática del emulador a una pregunta del programa (solo cuenta la del aparato que manda)
//   POST { action:'resize', cid, cols, rows } · { action:'signal', cid, sig:'INT'|'TERM'|'HUP'|'KILL'|'QUIT' }
//   POST { action:'kill', name } · { action:'rename', name, to }
//   GET  ?action=claude                       → sesiones de Claude Code de esta máquina (y cuál vive en qué pestaña)
//   GET  ?action=claude_logs&id=              → lo último que pintó una sesión de segundo plano
//   POST { action:'claude_stop', id }
// El directo es una petición normal que no termina: no necesita WebSocket (ni tocar server.js ni nginx) y, al ir como flujo de
// eventos, ningún intermediario lo guarda ni lo comprime. Cerrar la pestaña NO cierra la sesión: sigue viva en su anfitrión.
// =====================================================================================================================
export const config = { runtime: 'nodejs', api: { bodyParser: false }, maxDuration: 3600 };

import fs from 'node:fs';
import crypto from 'node:crypto';
import { verifyFirebaseHeaderOrThrow } from './_bytgon_auth.js';
import TM, { TM_BUILD, okName } from '../lib/tm-core.js';

const MAX_CLIENTS = 16;
const clients = new Map();   // cid → { a (enganche), name, at }

function json(res, status, body) { res.statusCode = status; res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.setHeader('Cache-Control', 'no-store'); res.setHeader('x-term-build', TM_BUILD); res.end(JSON.stringify(body)); }
async function readBody(req, limit = 2 * 1024 * 1024) {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) return req.body;
  const chunks = []; let size = 0;
  for await (const c of req) { size += c.length; if (size > limit) { try { req.destroy(); } catch { /* ya */ } throw Object.assign(new Error('demasiado grande'), { status: 413 }); } chunks.push(c); }
  const txt = Buffer.concat(chunks).toString('utf8'); if (!txt) return {};
  try { const j = JSON.parse(txt); return j && typeof j === 'object' ? j : {}; } catch { throw Object.assign(new Error('el cuerpo no es JSON'), { status: 400 }); }
}
/** ¿La petición viene de la propia casa? Un navegador dice de dónde sale (Origin en los POST; Sec-Fetch-Site siempre que es moderno);
    una herramienta sin navegador no manda ninguna de las dos y pasa con su credencial. */
function sameHouse(req) {
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim().toLowerCase();
  const extra = String(process.env.BYTGON_TERM_ORIGINS || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  const o = String(req.headers.origin || '');
  if (o) { try { const oh = new URL(o).host.toLowerCase(); return (!!host && oh === host) || extra.includes(oh) || extra.includes(o.toLowerCase()); } catch { return false; } }
  const sfs = String(req.headers['sec-fetch-site'] || '').toLowerCase();
  return !sfs || sfs === 'same-origin' || sfs === 'none';
}
async function serverless() { try { const vd = await import('../lib/vps-detect.js'); return !!(vd.isServerless && vd.isServerless()); } catch { return false; } }
const ipOf = (req) => String(req.headers['x-forwarded-for'] || (req.socket && req.socket.remoteAddress) || '').split(',')[0].trim();
/** ¿De qué sesión de terminal cuelga un proceso? (para saber en qué pestaña vive una sesión de Claude Code) */
function ancestors(pid) { const out = new Set(); let p = Number(pid) || 0; for (let i = 0; i < 24 && p > 1; i++) { out.add(p); try { const st = fs.readFileSync('/proc/' + p + '/stat', 'utf8'); p = Number(st.slice(st.lastIndexOf(')') + 2).split(' ')[1]) || 0; } catch { break; } } return out; }

export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'POST') return json(res, 405, { ok: false, error: 'GET o POST' });
  let who;
  try { who = await verifyFirebaseHeaderOrThrow(req); } catch (e) { return json(res, 401, { ok: false, code: 'unauthorized', error: String((e && e.message) || e) }); }
  if (!sameHouse(req)) return json(res, 403, { ok: false, code: 'origin', error: 'La terminal solo se abre desde tu propio Bytgon.' });
  if (await serverless()) return json(res, 200, { ok: false, code: 'not_local', error: 'La terminal necesita un servidor o un ordenador de verdad: aquí no hay máquina donde abrirla.' });
  const q = req.query || {}; const me = who.email || 'dueño';
  try {
    if (req.method === 'GET') {
      const action = String(q.action || 'boot');
      if (action === 'boot') { const c = await TM.caps({ fresh: q.fresh === '1' }); return json(res, 200, { ok: true, build: TM_BUILD, caps: { ok: c.ok, python: c.python, persist: c.persist, shell: c.shell, home: c.home, user: c.user, host: c.host, claude: c.claude, platform: c.platform, root: c.root, project: c.project, max: TM.MAX_SESSIONS }, sessions: c.ok ? await TM.list() : [], clients: clients.size }); }
      if (action === 'list') return json(res, 200, { ok: true, sessions: await TM.list() });
      if (action === 'claude') {
        const c = await TM.caps(); if (!c.claude) return json(res, 200, { ok: true, installed: false, sessions: [] });
        const [agents, sessions] = await Promise.all([TM.claude.list({ all: q.all !== '0' }), TM.list()]);
        for (const a of agents) { if (!a.pid) continue; const up = ancestors(a.pid); const s = sessions.find((x) => up.has(x.pid)); if (s) a.term = s.name; }
        return json(res, 200, { ok: true, installed: true, sessions: agents });
      }
      if (action === 'claude_logs') return json(res, 200, await TM.claude.logs(String(q.id || '')));
      if (action === 'stream') {
        const name = String(q.name || ''); if (!okName(name)) return json(res, 400, { ok: false, error: 'sesión no válida' });
        if (clients.size >= MAX_CLIENTS) return json(res, 429, { ok: false, code: 'too_many', error: 'Hay demasiadas terminales abiertas a la vez (' + MAX_CLIENTS + '): cierra alguna pestaña.' });
        const cid = crypto.randomBytes(9).toString('base64url'); let ended = false, ka = null, a = null, started = false; const early = [];
        const ev = (line) => res.write('data: ' + line + '\n\n');
        const end = (last) => { if (ended) return; ended = true; clearInterval(ka); clients.delete(cid); try { if (last && started) ev(last); } catch { /* ya cerrada */ } try { if (started) res.end(); } catch { /* ya */ } try { if (a) a.close(); } catch { /* ya */ } };
        const emit = (t, p) => {
          if (ended) return; let ok = true;
          if (t === 'D') ok = ev('d' + p.toString('base64')); else if (t === 'Z') ok = ev('z' + p.toString('utf8')); else if (t === 'P') ok = ev('p' + p.toString('base64'));
          else if (t === 'H') { let h = {}; try { h = JSON.parse(p.toString('utf8')); } catch { /* saludo raro */ } ok = ev('h' + JSON.stringify({ ...h, cid, name })); }
          else if (t === 'E') ok = ev('e' + p.toString('utf8'));
          else if (t === 'X') { let code = 0; try { code = JSON.parse(p.toString('utf8')).code; } catch { /* sin código */ } end('x' + code); return; }
          if (!ok && a) { a.pause(); res.once('drain', () => { if (!ended) a.resume(); }); }
        };
        const since = q.since != null && /^\d{1,15}$/.test(String(q.since)) ? Number(q.since) : undefined;
        try { a = await TM.attach({ name, cols: q.cols, rows: q.rows, since, onFrame: (t, p) => { if (!started) early.push([t, Buffer.from(p)]); else emit(t, p); }, onClose: () => end('c') }); }
        catch (e) { ended = true; return json(res, e.status || 500, { ok: false, code: e.code || 'error', error: e.message }); }
        res.statusCode = 200; res.setHeader('Content-Type', 'text/event-stream; charset=utf-8'); res.setHeader('Cache-Control', 'no-store, no-transform'); res.setHeader('X-Accel-Buffering', 'no'); res.setHeader('x-term-build', TM_BUILD); res.setHeader('Connection', 'keep-alive');
        if (typeof res.flushHeaders === 'function') res.flushHeaders();
        started = true; clients.set(cid, { a, name, at: Date.now() });
        for (const [t, p] of early) emit(t, p);
        ka = setInterval(() => { try { res.write(': k\n\n'); } catch { /* cerrada */ } }, 20000);
        TM.audit('abre ' + name + ' · ' + me + ' · ' + ipOf(req));
        const hang = () => end(); req.on('close', hang); req.on('aborted', hang); res.on('close', hang);
        return undefined;
      }
      return json(res, 400, { ok: false, error: 'acción desconocida' });
    }
    const body = await readBody(req); const action = String(body.action || q.action || '');
    if (action === 'open') { const out = await TM.create({ name: body.name ? String(body.name) : '', cwd: body.cwd ? String(body.cwd) : '', cols: body.cols, rows: body.rows, cmd: body.cmd ? String(body.cmd) : '' }); if (!out.existed) TM.audit('crea ' + out.name + (body.cmd ? ' (' + String(body.cmd).slice(0, 80) + ')' : '') + ' · ' + me + ' · ' + ipOf(req)); return json(res, 200, { ok: true, ...out }); }
    if (action === 'input' || action === 'resize' || action === 'signal') {
      const c = clients.get(String(body.cid || '')); if (!c) return json(res, 410, { ok: false, code: 'gone', error: 'Esa conexión ya no existe: la terminal se vuelve a conectar sola.' });
      if (action === 'signal') { const sig = ['INT', 'TERM', 'HUP', 'KILL', 'QUIT'].includes(body.sig) ? body.sig : ''; if (!sig) return json(res, 400, { ok: false, error: 'señal no válida' }); c.a.signal(sig); return json(res, 200, { ok: true }); }
      if (body.cols && body.rows) c.a.resize(body.cols, body.rows);
      if (action === 'input') { if (typeof body.data === 'string' && body.data) c.a.write(Buffer.from(body.data, 'utf8')); if (typeof body.bin === 'string' && body.bin) c.a.write(Buffer.from(body.bin, 'base64')); if (typeof body.resp === 'string' && body.resp) c.a.reply(Buffer.from(body.resp, 'utf8')); }
      return json(res, 200, { ok: true });
    }
    if (action === 'kill') { const r = await TM.kill(String(body.name || '')); TM.audit('cierra ' + String(body.name || '').slice(0, 40) + ' · ' + me); return json(res, 200, { ok: true, ...r }); }
    if (action === 'rename') return json(res, 200, await TM.rename(String(body.name || ''), String(body.to || '')));
    if (action === 'claude_stop') { const r = await TM.claude.stop(String(body.id || '')); TM.audit('para la sesión de Claude Code ' + String(body.id || '').slice(0, 40) + ' · ' + me); return json(res, 200, r); }
    return json(res, 400, { ok: false, error: 'acción desconocida' });
  } catch (e) { return json(res, e && e.status ? e.status : 500, { ok: false, code: (e && e.code) || 'error', error: String((e && e.message) || e).slice(0, 240) }); }
}
