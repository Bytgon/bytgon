// /api/conv-sync.js — v170 «Conversaciones IMPERDIBLES 2» (base v55)
// =====================================================================
// Sincronización de conversaciones del chat admin. Toda la persistencia vive
// ahora en lib/conv-store.js (central primero, atómico, con bloqueo por
// conversación y números de secuencia); GitHub se replica en segundo plano.
//
// Endpoints:
//   POST { action:'append', id, messages, meta? }           → upsert por mid (idempotente)
//   POST { action:'save',   id, messages, summary?, meta? }  → compat: hoy equivale a append
//   POST { action:'save-full', id, messages?, la_log?, summary?, meta? } → copia fiel (marca full_save_at)
//   POST { action:'set-active', id }                         → puntero «continuar donde lo dejaste»
//   POST { action:'brain-tick', id, message }                → avisa al motor de memoria (v205; antes: línea en memory/brain.live.jsonl)
//   GET  ?action=state&id=…                                  → { count, last_seq, hash, updatedAt, full_save_at, github }
//   GET  ?action=load&id=…&since=N | &since_seq=N            → mensajes (todos / desde índice / desde seq)
//   GET  ?action=conv-index                                  → lista cross-device + activo
//   GET  ?action=read-path&path=history/….json               → abrir por ruta
//   GET  ?action=search&q=… · ?action=index                  → GitHub (si está configurado)
// Auth: Firebase / Pase de Casa (clave local) / Companion (x-bytgon-companion).
// Compat: se sigue aceptando ?t=<token> para clientes antiguos; el cliente
// v170 ya no lo usa (el token nunca viaja en la URL).
// Límite de cuerpo: 6 MB (el cliente trocea; nginx admite 200 MB).
// =====================================================================
import { verifyFirebaseHeaderOrThrow, verifyFirebaseIdToken } from './_bytgon_auth.js';

export const config = { runtime: 'nodejs', maxDuration: 60 };
const MAX_BODY_MB = Math.max(6, parseInt(process.env.BYTGON_CONV_MAX_BODY_MB, 10) || 64);   /* v187 · VPS primero: 64 MB (antes 6): un mensaje con muchos adjuntos ya no bloquea el guardado */
const MAX_BODY = MAX_BODY_MB * 1024 * 1024;

async function authCheck(req) {
  const gotCompanion = req.headers['x-bytgon-companion'] || '';
  if (gotCompanion) {
    try {
      const mod = await import('./_companion-auth.js');
      const expected = mod.getCompanionToken();
      if (expected && gotCompanion === expected) return { email: 'companion', via: 'companion' };
    } catch {}
  }
  const h = req.headers.authorization || '';
  if (/^Bearer\s+/i.test(h)) { const v = await verifyFirebaseHeaderOrThrow(req); return { email: v.email, via: v.payload?.__ownerLocal ? 'pase' : 'firebase' }; }
  // compat: token por querystring (clientes v55 con sendBeacon)
  let tok = '';
  try { const u = new URL(req.url, 'http://x'); tok = u.searchParams.get('t') || ''; } catch {}
  if (!tok) throw Object.assign(new Error('Missing bearer'), { status: 401 });
  const projectId = process.env.FIREBASE_PROJECT_ID;
  const claims = await verifyFirebaseIdToken(tok, projectId);
  const email = (claims.email || '').toLowerCase();
  if (!claims.__ownerLocal) {
    const allowed = (process.env.ADMIN_EMAILS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
    if (!claims.email_verified || (allowed.length && !allowed.includes(email))) throw Object.assign(new Error('Not allowed: ' + email), { status: 403 });
  }
  return { email, via: 'query-token' };
}
async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  const chunks = []; let n = 0;
  for await (const c of req) { n += c.length; if (n > MAX_BODY) throw Object.assign(new Error(`Cuerpo demasiado grande (máx. ${MAX_BODY_MB} MB por petición): envía los mensajes por lotes.`), { status: 413 }); chunks.push(c); }
  const raw = Buffer.concat(chunks).toString('utf8');
  if (!raw) return {};
  try { return JSON.parse(raw); } catch { return {}; }
}
const cleanId = (s) => String(s || '').replace(/[^A-Za-z0-9_\-:.]/g, '').slice(0, 80);
const cleanMsgs = (arr) => (Array.isArray(arr) ? arr : []).filter(m => m && typeof m === 'object' && m.role).slice(0, 1500);

// ---- GitHub (solo para search/index, que siguen siendo funciones del repo) ----
async function gh(p, { token }) {
  const r = await fetch(`https://api.github.com${p}`, { headers: { 'Authorization': `Bearer ${token}`, 'Accept': 'application/vnd.github+json', 'User-Agent': 'bytgon-conv-sync', 'X-GitHub-Api-Version': '2022-11-28' }, signal: AbortSignal.timeout(25000) });
  const text = await r.text(); let data; try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!r.ok) { const err = new Error(`GH GET ${p} -> ${r.status}`); err.status = r.status; throw err; }
  return data;
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'authorization,content-type,x-bytgon-companion,x-bytgon-source,x-no-piggyback,x-bytgon-device');
  res.setHeader('Access-Control-Max-Age', '86400');
  res.setHeader('Vary', 'Origin');
  if (req.method === 'OPTIONS') return res.status(204).end();

  let auth;
  try { auth = await authCheck(req); }
  catch (e) { return res.status(e.status || 401).json({ error: e.message }); }

  let store;
  try { store = (await import('../lib/conv-store.js')).default; }
  catch (e) { return res.status(500).json({ error: 'conv-store no disponible: ' + String(e?.message || e) }); }

  const token = process.env.GITHUB_TOKEN, repo = process.env.GITHUB_REPO, branch = process.env.GITHUB_BRANCH || 'main';
  const url = new URL(req.url, 'http://x');
  const qa = url.searchParams.get('action') || '';

  try {
    /* ---------------- GET ---------------- */
    if (req.method === 'GET') {
      if (qa === 'state') {
        const id = cleanId(url.searchParams.get('id')); if (!id) return res.status(400).json({ error: 'missing id' });
        return res.status(200).json(await store.state(id));
      }
      if (qa === 'load') {
        const id = cleanId(url.searchParams.get('id')); if (!id) return res.status(400).json({ error: 'missing id' });
        const since = Math.max(0, parseInt(url.searchParams.get('since') || '0', 10) || 0);
        const ss = url.searchParams.get('since_seq');
        /* v277 · las imágenes guardadas aparte llegan como direcciones con un pase de lectura (lib/cx-slim.js); `tramo` = un tramo antiguo de una conversación muy larga */
        let tk = ''; try { tk = (await import('../lib/fl-sign.js')).default.sign('conv-media', 7 * 86400); } catch { tk = ''; }
        const tr = url.searchParams.get('tramo');
        const r = await store.load(id, { since, since_seq: ss != null && ss !== '' ? (parseInt(ss, 10) || 0) : null, tk, tramo: tr != null && tr !== '' ? (parseInt(tr, 10) || 0) : null });
        return res.status(200).json(r);
      }
      if (qa === 'conv-index') {
        const idx = await store.readIndex();
        const conversations = Object.values(idx.conversations || {}).filter(e => e && e.id).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)).slice(0, 120);
        /* v217: con la huella del último índice recibido (&h=), si nada ha cambiado se contesta una línea en vez de la lista entera */
        const out = { ok: true, active: idx.active || null, conversations, updatedAt: idx.updatedAt || 0 };
        let h = ''; try { h = (await import('node:crypto')).createHash('sha1').update(JSON.stringify(out)).digest('hex').slice(0, 16); } catch { /* sin huella: lista entera */ }
        if (h && url.searchParams.get('h') === h) return res.status(200).json({ ok: true, same: true, h });
        return res.status(200).json(h ? { ...out, h } : out);
      }
      if (qa === 'read-path') {
        const raw = String(url.searchParams.get('path') || '');
        const content = await store.readPath(raw);
        if (content == null) return res.status(404).json({ error: 'No encontrado (ni en la central ni en GitHub): ' + raw });
        let json = null; try { json = JSON.parse(content); } catch {}
        return res.status(200).json({ ok: true, path: raw.replace(/^\/+/, ''), json, raw: json ? undefined : content.slice(0, 500000) });
      }
      if (qa === 'search') {
        if (!token || !repo) return res.status(200).json({ q: url.searchParams.get('q') || '', matches: [], note: 'búsqueda en GitHub no disponible (sin repo); usa brain.html' });
        const q = (url.searchParams.get('q') || '').trim();
        if (!q || q.length < 2) return res.status(400).json({ error: 'q too short' });
        const data = await gh(`/search/code?q=${encodeURIComponent(q + ' repo:' + repo)}&per_page=30`, { token });
        const items = (data?.items || []).map(it => ({ path: it.path, name: it.name, url: it.html_url, sha: it.sha, repository: it.repository?.full_name }));
        return res.status(200).json({ q, matches: items });
      }
      if (qa === 'index') {
        if (!token || !repo) return res.status(200).json({ count: store.listLocal().length, files: store.listLocal().map(id => ({ path: `history/conv-${id}.json` })) });
        const head = await gh(`/repos/${repo}/branches/${encodeURIComponent(branch)}`, { token });
        const tree = await gh(`/repos/${repo}/git/trees/${head?.commit?.sha}?recursive=1`, { token });
        const files = (tree?.tree || []).filter(t => t.type === 'blob').map(t => ({ path: t.path, size: t.size, sha: t.sha }));
        return res.status(200).json({ count: files.length, files });
      }
      return res.status(400).json({ error: 'unknown action: ' + qa });
    }

    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
    const body = await readBody(req);
    const act = String(body.action || qa || 'save');

    if (act === 'append' || act === 'save') {
      const id = cleanId(body.id); if (!id) return res.status(400).json({ error: 'missing id' });
      const incoming = cleanMsgs(body.messages);
      if (!incoming.length) return res.status(200).json({ ok: true, skipped: 'empty' });
      const r = await store.append(id, incoming, { summary: body.summary, meta: { ...(body.meta || {}), by: auth.email } });
      try { if (globalThis.__bytgonMemory) globalThis.__bytgonMemory.noteConv(id); } catch {}   /* v205 · el índice de la memoria se pone al día en segundos */
      // aviso a los demás dispositivos (mensajes ya guardados) — best-effort
      try { const hub = (await import('../lib/conv-live.js')).default; hub.publish(id, 'message', { messages: incoming.slice(-40), from: String(body.meta?.device || ''), count: r.count, last_seq: r.last_seq }, { persist: false }); } catch {}
      return res.status(200).json({ ok: true, path: store.convRel(id), message_count: r.count, last_seq: r.last_seq, hash: r.hash, updatedAt: r.updatedAt, added: r.added, updated: r.updated, changed: r.changed, github: r.where === 'github' ? true : undefined, local: r.where === 'disk', where: r.where });
    }

    if (act === 'save-full') {
      const id = cleanId(body.id); if (!id) return res.status(400).json({ error: 'missing id' });
      const incoming = cleanMsgs(body.messages);
      const r = await store.append(id, incoming, { full: true, cap: store.caps.FULL_CAP, summary: body.summary, la_log: body.la_log ?? undefined, meta: { ...(body.meta || {}), by: auth.email } });
      return res.status(200).json({ ok: true, path: store.convRel(id), message_count: r.count, last_seq: r.last_seq, hash: r.hash, full_save_at: r.full_save_at, has_logs: !!(body.la_log), local: r.where === 'disk', github: r.where === 'github' ? true : undefined, where: r.where });
    }

    if (act === 'set-active') {
      const id = cleanId(body.id); if (!id) return res.status(400).json({ error: 'missing id' });
      await store.touchIndex({ active: { id } });
      return res.status(200).json({ ok: true, active: id });
    }

    if (act === 'brain-tick') {
      const id = cleanId(body.id) || 'anon';
      const m = body.message || {};
      const line = JSON.stringify({ t: Date.now(), id, role: m.role || 'user', text: String(m.content || '').slice(0, 4000) }) + '\n';
      const fs = await import('node:fs'); const path = await import('node:path');
      const root = process.env.BYTGON_PROJECT_ROOT || process.cwd();
      const vd = await import('../lib/vps-detect.js');
      if (!vd.isServerless()) {
        /* v205 · Memoria 2: el pulso ya no se escribe en memory/brain.live.jsonl (nadie lo leía y dejaba un archivo de 256 KB
           cada pocos días): se avisa al motor de memoria, que pone al día su índice y lo enseña en vivo en la suite. */
        try { if (globalThis.__bytgonMemory && typeof globalThis.__bytgonMemory.noteConv === 'function') globalThis.__bytgonMemory.noteConv(id); } catch {}
        return res.status(200).json({ ok: true, live: !!globalThis.__bytgonMemory });
      }
      // serverless: GitHub (como v55)
      if (!token || !repo) return res.status(200).json({ ok: false, skipped: 'no-github' });
      await store.ghPutRetry('memory/brain.live.jsonl', async (cur) => ((cur?.content) || '') + line, `conv-sync: brain-tick ${id} (${auth.email})`, 2);
      return res.status(200).json({ ok: true });
    }

    return res.status(400).json({ error: 'unknown action: ' + act });
  } catch (e) {
    if (e.status === 413) { try { res.setHeader('Connection', 'close'); req.resume(); } catch {} }   // no reutilizar el socket con cuerpo a medio leer
    return res.status(e.status || 500).json({ error: e.message });
  }
}
