// /api/pc2-device.js — CONTROL 2 · EL CANAL DEL DISPOSITIVO (contrato `pc2-device/1`)
// =====================================================================================================================
// La única puerta por la que un aparato (el Puente de un PC, una extensión, un teléfono) habla con el servidor. Es el
// aparato quien llama; el servidor nunca abre una conexión hacia él.
//   · Solo POST con JSON. Cada petición lleva `op`.
//   · `pair` canjea un código de un solo uso por la credencial de ESE aparato. Todo lo demás exige esa credencial en la
//     cabecera `x-pc2-token` (o en `token` del cuerpo). NO es la sesión del dueño: con ella solo se puede hablar por aquí
//     y solo como ese aparato (no ve otros aparatos, ni archivos, ni memoria, ni claves, ni ajustes).
//   · hello (presencia y capacidades) · pull (pedir trabajo: 0 o 1 acción; espera larga) · watch (vigilar si hay que
//     parar mientras se ejecuta) · result (el resultado de una acción) · event (avisos).
//   · HABLAR con Bytgon sin el panel (solo si el dueño marcó «Puede hablar con Bytgon» en ESE aparato; lib/pc2-say.js):
//     say (decir algo: una orden de voz se aplica en el acto; lo demás abre un turno ACOTADO) · reply (su respuesta, por
//     espera larga) · cancel · conv (seguir una conversación) · hear (voz → texto) · confirm (lo normal, nunca lo delicado).
//     mascot (el dibujo de la mascota) no pide esa casilla.
//   · Todas las respuestas llevan `epoch`, `stop_seq` y `server_ms`.
// Un 401 tarda un poco a propósito (un aparato mal hecho que reintenta sin esperar no puede hacer un bucle rápido: es lo
// que pasó con la estación remota, auditoría R0) y el canjeo de códigos tiene tope por conexión.
// Resumen del contrato para quien escriba un Puente o una app: README_CONTROL.md.
// =====================================================================================================================
export const config = { runtime: 'nodejs', api: { bodyParser: false }, maxDuration: 60 };

import { PC2_BUILD, CONTRACT, SPEC } from '../lib/pc2-core.js';
import { devices as theDevices } from '../lib/pc2-devices.js';
import { hub as theHub } from '../lib/pc2-hub.js';
import { says as theSays } from '../lib/pc2-say.js';
import { tasks as theTasks } from '../lib/pc2-task.js';

const MAX_BODY = 12 * 1024 * 1024;
const sleep = (ms) => new Promise((r) => { const t = setTimeout(r, ms); if (t.unref) t.unref(); });
const ipOf = (req) => String(req.headers['cf-connecting-ip'] || req.headers['x-real-ip'] || req.headers['x-forwarded-for'] || (req.socket && req.socket.remoteAddress) || '').split(',')[0].trim().slice(0, 64);
const str = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, n);
async function readBody(req) {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) return req.body;
  const chunks = []; let size = 0; for await (const c of req) { size += c.length; if (size > MAX_BODY) throw Object.assign(new Error('demasiado grande'), { status: 413, code: 'too_large' }); chunks.push(c); }
  const txt = Buffer.concat(chunks).toString('utf8'); if (!txt) return {}; try { const j = JSON.parse(txt); return j && typeof j === 'object' && !Array.isArray(j) ? j : {}; } catch { throw Object.assign(new Error('el cuerpo no es JSON'), { status: 400, code: 'bad_request' }); }
}
/** Las capacidades que declara un aparato, saneadas: solo claves conocidas y acciones que existen. */
export function cleanCaps(c) {
  c = c && typeof c === 'object' ? c : {}; const out = {};
  if (Array.isArray(c.actions)) out.actions = [...new Set(c.actions.map((a) => String(a)).filter((a) => SPEC[a] && !SPEC[a].local))].slice(0, 60);
  for (const k of ['interruptible', 'idempotent_ids', 'frames', 'user_activity', 'local_stop', 'say', 'screen_region']) if (typeof c[k] === 'boolean') out[k] = c[k];
  if (c.pointer === 'mouse' || c.pointer === 'touch') out.pointer = c.pointer;
  if (c.screen && typeof c.screen === 'object' && Number(c.screen.w) > 0 && Number(c.screen.h) > 0) out.screen = { w: Math.round(+c.screen.w), h: Math.round(+c.screen.h), ox: Math.round(+c.screen.ox || 0), oy: Math.round(+c.screen.oy || 0), ...(Number(c.screen.scale) > 0 ? { scale: +c.screen.scale } : {}) };
  if (Number(c.max_image_edge) > 0) out.max_image_edge = Math.min(4096, Math.round(+c.max_image_edge));
  return out;
}
const cleanTargets = (t) => (Array.isArray(t) ? t.slice(0, 16).map((x) => ({ key: str(x && x.key, 80), kind: str(x && x.kind, 12), platform: str(x && x.platform, 12), name: str(x && x.name, 60), caps: cleanCaps(x && x.caps) })).filter((x) => x.key) : []);
const cleanState = (s) => { s = s && typeof s === 'object' ? s : {}; const o = {}; if (typeof s.locked === 'boolean') o.locked = s.locked; if (Number.isFinite(Number(s.battery))) o.battery = Math.max(0, Math.min(1, Number(s.battery))); if (s.foreground != null) o.foreground = str(s.foreground, 80); return o; };

export function makeDeviceHandler({ devices = null, hub = null, says = null, tasks = null, now = Date.now, authDelayMs = 1500, pairPerMinute = 8 } = {}) {
  const DV = devices || theDevices(); const H = hub || theHub(); let SY = says; let TK = tasks;
  /* la pregunta de permiso abierta sobre ESTE aparato viaja en sus respuestas (solo si puede hablar: así puede enseñarla o decirla sin el panel) */
  const askOf = (dev) => { if (!dev || dev.talk !== true) return null; try { if (!TK && !says) TK = theTasks(); return TK && TK.confirmFor ? TK.confirmFor(dev.id) : null; } catch { return null; } };   /* con piezas inyectadas (bancos) no se toca la casa de verdad */
  const tries = new Map(); let slow = 0;
  function json(res, status, body) { if (res.writableEnded || res.destroyed) return undefined; res.statusCode = status; res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.setHeader('Cache-Control', 'no-store'); res.setHeader('x-pc2-build', PC2_BUILD); res.end(JSON.stringify({ ...body, epoch: body.epoch || H.epoch, server_ms: now() })); return undefined; }
  /* tope de canjeos por conexión: 8 por minuto (da igual que acierten o fallen) */
  function pairAllowed(ip) { const t = now(); const l = (tries.get(ip) || []).filter((x) => t - x < 60000); if (l.length >= pairPerMinute) { tries.set(ip, l); return false; } l.push(t); tries.set(ip, l); if (tries.size > 2000) for (const [k, v] of tries) if (!v.some((x) => t - x < 60000)) tries.delete(k); return true; }

  return async function handler(req, res) {
    try {
      if (process.env.BYTGON_PC2_OFF === '1') return json(res, 404, { ok: false, code: 'off', error: 'Control está apagado en esta instalación.' });
      if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return json(res, 405, { ok: false, code: 'method', error: 'Este canal solo admite POST.' }); }
      if (!/application\/json/i.test(String(req.headers['content-type'] || ''))) return json(res, 415, { ok: false, code: 'json', error: 'Se espera JSON.' });
      const b = await readBody(req); const op = String(b.op || '');
      if (b.v != null && Number(b.v) !== CONTRACT) return json(res, 400, { ok: false, code: 'bad_request', error: 'Este servidor habla la versión ' + CONTRACT + ' del contrato.' });

      if (op === 'pair') {
        if (!pairAllowed(ipOf(req))) { res.setHeader('Retry-After', '60'); return json(res, 429, { ok: false, code: 'slow_down', retry_after_s: 60, error: 'Demasiados intentos de emparejar: espera un minuto.' }); }
        const d = b.device && typeof b.device === 'object' ? b.device : {};
        const r = DV.pairRedeem({ code: b.code, device: { name: d.name, kind: d.kind, platform: d.platform, agent: d.agent, agent_version: d.agent_version } });
        return json(res, 200, { ok: true, device_id: r.device.id, token: r.token, name: r.device.name, stop_seq: 0 });
      }

      const dev = DV.verify(req.headers['x-pc2-token'] || b.token);
      if (!dev) {
        /* tarda a propósito (con tope de esperas a la vez, para no retener conexiones sin fin) */
        if (authDelayMs > 0 && slow < 40) { slow++; try { await sleep(authDelayMs); } finally { slow--; } }
        res.setHeader('Retry-After', '300');
        return json(res, 401, { ok: false, code: 'auth', error: 'Credencial de dispositivo no válida, revocada o caducada: hay que emparejar otra vez. No reintentes.' });
      }
      const id = dev.id;
      if (op === 'hello') { const r = H.hello(id, { caps: cleanCaps(b.caps), targets: cleanTargets(b.targets), state: cleanState(b.state) }); return json(res, 200, { ...r, device: { id, name: dev.name, enabled: dev.enabled, talk: dev.talk === true } }); }
      if (op === 'pull' || op === 'watch') {
        const ac = new AbortController(); res.on('close', () => ac.abort());
        const r = op === 'pull' ? await H.pull(id, { cursor: Number(b.cursor) || 0, wait_s: Number(b.wait_s) || 25, stop_seq: b.stop_seq == null ? null : Number(b.stop_seq), signal: ac.signal })
          : await H.watch(id, { stop_seq: Number(b.stop_seq) || 0, wait_s: Number(b.wait_s) || 25, signal: ac.signal });
        const status = r.status || 200; const out = { ...r }; delete out.status; const ask = op === 'pull' ? askOf(dev) : null; if (ask) out.ask = ask;
        return json(res, status, out);
      }
      if (op === 'result') { if (!b.id) return json(res, 400, { ok: false, code: 'bad_request', error: 'Falta el id de la acción.' }); return json(res, 200, H.result(id, { id: str(b.id, 80), ok: b.ok, result: b.result, error: b.error, ms: b.ms })); }
      if (op === 'event') { const r = H.event(id, b); const status = r.status || 200; const out = { ...r }; delete out.status; return json(res, status, out); }
      /* hablar con Bytgon (lib/pc2-say.js decide qué puede ESTE aparato) */
      if (['say', 'reply', 'cancel', 'conv', 'mascot', 'hear', 'confirm'].includes(op)) {
        if (!SY) SY = theSays();
        const send = (r) => { const status = (r && r.status) || 200; const out = { ...(r || { ok: false }) }; delete out.status; const ask = (op === 'reply' || op === 'say') ? askOf(dev) : null; if (ask) out.ask = ask; if (out.retry_after_s) res.setHeader('Retry-After', String(out.retry_after_s)); return json(res, status, { ...out, stop_seq: H.status(id).stop_seq }); };
        if (op === 'say') return send(await SY.say(dev, b));
        if (op === 'reply') { const ac = new AbortController(); res.on('close', () => ac.abort()); const r = await SY.reply(dev, b, { signal: ac.signal }); if (res.writableEnded || res.destroyed) return undefined; return send(r); }
        if (op === 'cancel') return send(SY.cancel(dev, b));
        if (op === 'conv') return send(await SY.conv(dev, b));
        if (op === 'mascot') return send(await SY.mascot(dev, b));
        if (op === 'hear') return send(await SY.hear(dev, b));
        return send(SY.confirm(dev, b));
      }
      return json(res, 400, { ok: false, code: 'bad_request', error: 'Operación desconocida: pair · hello · pull · watch · result · event · say · reply · cancel · conv · mascot · hear · confirm.' });
    } catch (e) {
      const status = Number(e && e.status) || 500;
      if (status === 413) { try { res.setHeader('Connection', 'close'); } catch { /* ya enviado */ } }
      return json(res, status, { ok: false, code: (e && e.code) || 'error', error: status === 500 ? 'Fallo del servidor.' : String(e.message) });
    }
  };
}

let H0 = null;
export default async function handler(req, res) { if (!H0) H0 = makeDeviceHandler(); return H0(req, res); }
