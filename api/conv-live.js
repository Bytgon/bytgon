// /api/conv-live.js — v170 «Conversaciones IMPERDIBLES 2» · canal en vivo multi-dispositivo
// =====================================================================
//   GET  /api/conv-live?action=stream&id=<conv>&since=<seq>&device=<id>&name=<nombre>
//        → SSE: repite lo perdido desde `since` y sigue en vivo (turn_start,
//          phase, assistant_delta, assistant, tool_start, tool_end, notice,
//          provider_error, command, done, presence, hello, message).
//   GET  /api/conv-live?action=status&id=…      → trabajos en curso, presencia, last_seq
//   GET  /api/conv-live?action=log&id=…&since=&limit= → registro de actividad persistido
//   POST { action:'pause'|'stop', id, job? }    → pausar desde cualquier dispositivo
//   POST { action:'presence', id, device, name, typing? }
//   POST { action:'settings', pause_when_no_devices }  · GET ?action=settings
//   POST { action:'notify', id, messages:[…] }  → avisa a los demás dispositivos de mensajes
//        nuevos (ya guardados por conv-sync): el otro aparato los pinta al instante.
// Auth: el mismo verificador que el resto del panel (Firebase / Pase de Casa /
// Companion). Nunca token en la URL.
// =====================================================================
import { verifyFirebaseHeaderOrThrow } from './_bytgon_auth.js';

export const config = { runtime: 'nodejs', maxDuration: 300 };

async function auth(req) {
  const gotCompanion = req.headers['x-bytgon-companion'] || '';
  if (gotCompanion) {
    try { const mod = await import('./_companion-auth.js'); const expected = mod.getCompanionToken(); if (expected && gotCompanion === expected) return { email: 'companion', via: 'companion' }; } catch {}
  }
  const v = await verifyFirebaseHeaderOrThrow(req);
  return { email: v.email, via: v.payload?.__ownerLocal ? 'pase' : 'firebase' };
}
async function readBody(req, max = 512 * 1024) {
  if (req.body && typeof req.body === 'object') return req.body;
  const chunks = []; let n = 0;
  for await (const c of req) { n += c.length; if (n > max) throw Object.assign(new Error('cuerpo demasiado grande'), { status: 413 }); chunks.push(c); }
  const raw = Buffer.concat(chunks).toString('utf8');
  if (!raw) return {};
  try { return JSON.parse(raw); } catch { return {}; }
}
const cleanId = (s) => String(s || '').replace(/[^A-Za-z0-9_\-:.]/g, '').slice(0, 80);

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'authorization,content-type,x-bytgon-companion,x-bytgon-device');
  if (req.method === 'OPTIONS') return res.status(204).end();
  let who;
  try { who = await auth(req); } catch (e) { return res.status(401).json({ ok: false, error: String(e?.message || e) }); }
  let hub;
  try { hub = (await import('../lib/conv-live.js')).default; } catch (e) { return res.status(500).json({ ok: false, error: 'conv-live no disponible: ' + String(e?.message || e) }); }
  const url = new URL(req.url || '/', 'http://x');
  const body = req.method === 'POST' ? await readBody(req).catch(e => ({ __err: e })) : {};
  if (body && body.__err) return res.status(body.__err.status || 400).json({ ok: false, error: body.__err.message });
  const action = String(url.searchParams.get('action') || body.action || '').trim();
  const id = cleanId(url.searchParams.get('id') || body.id);

  try {
    if (action === 'stream') {
      if (!id) return res.status(400).json({ ok: false, error: 'missing id' });
      const since = parseInt(url.searchParams.get('since') || '0', 10) || 0;
      const device = String(url.searchParams.get('device') || '').slice(0, 48);
      const name = String(url.searchParams.get('name') || '').slice(0, 60);
      res.statusCode = 200;
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      try { res.flushHeaders && res.flushHeaders(); } catch {}
      hub.subscribe(id, res, { since, device, name });
      const hb = setInterval(() => { try { res.write(`: ping ${Date.now()}\n\n`); } catch { clearInterval(hb); } }, 15000);
      req.on('close', () => clearInterval(hb));
      return; // la respuesta queda abierta
    }
    if (action === 'status') { if (!id) return res.status(400).json({ ok: false, error: 'missing id' }); return res.status(200).json({ ok: true, ...hub.jobStatus(id) }); }
    if (action === 'log') {
      if (!id) return res.status(400).json({ ok: false, error: 'missing id' });
      const store = (await import('../lib/conv-store.js')).default;
      const r = await store.liveRead(id, { since_seq: parseInt(url.searchParams.get('since') || '0', 10) || 0, limit: parseInt(url.searchParams.get('limit') || '400', 10) || 400 });
      return res.status(200).json({ ok: true, id, ...r });
    }
    if (action === 'settings') {
      if (req.method === 'POST') return res.status(200).json({ ok: true, settings: hub.setSettings({ pause_when_no_devices: body.pause_when_no_devices }) });
      return res.status(200).json({ ok: true, settings: hub.settings() });
    }
    if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'method' });
    if (action === 'pause' || action === 'stop') {
      if (!id) return res.status(400).json({ ok: false, error: 'missing id' });
      const r = hub.command(id, cleanId(body.job), action, String(body.device_name || body.device || who.email || '').slice(0, 60));
      return res.status(r.ok ? 200 : 409).json(r);
    }
    if (action === 'presence') {
      if (!id) return res.status(400).json({ ok: false, error: 'missing id' });
      hub.presence(id, { device: String(body.device || '').slice(0, 48), name: String(body.name || '').slice(0, 60), typing: !!body.typing, watching: body.watching !== false });
      return res.status(200).json({ ok: true });
    }
    if (action === 'notify') {
      if (!id) return res.status(400).json({ ok: false, error: 'missing id' });
      const msgs = Array.isArray(body.messages) ? body.messages.slice(-40) : [];
      const seq = hub.publish(id, 'message', { messages: msgs, from: String(body.device || '').slice(0, 48) }, { persist: false });
      return res.status(200).json({ ok: true, seq });
    }
    return res.status(400).json({ ok: false, error: 'unknown action: ' + action });
  } catch (e) {
    if (!res.headersSent) return res.status(e.status || 500).json({ ok: false, error: String(e?.message || e) });
    try { res.end(); } catch {}
  }
}
