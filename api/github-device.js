// /api/github-device.js — Bytgon · Conectar GitHub con UN botón (Device Flow) v49
// =====================================================================
// "Capa D" del arranque en capas: conectar un GitHub REAL sin fricción.
// Usa el OAuth Device Flow de GitHub:
//   · NO necesita client secret.
//   · NO necesita redirect URI / callback (ideal para Desktop, VPS y local).
//   · El usuario ve un código corto, lo pega en github.com/login/device,
//     autoriza, y Bytgon recibe el token. Nada más.
//
// El client_id de una GitHub OAuth App NO es secreto (como el del `gh` CLI):
// el mantenedor registra UNA app con "Device Flow" activado y publica su
// client_id por defecto (env GITHUB_OAUTH_CLIENT_ID). Cada instalación deja
// que su usuario autorice con su propia cuenta. También se puede pasar un
// client_id a mano en el body para usuarios avanzados.
//
// Este endpoint SOLO hace el baile OAuth + lista repos. La PERSISTENCIA del
// token/repo la hace el cliente llamando a /api/setup-save (código ya
// probado que guarda en Vercel + repo + .env local a la vez).
//
// Auth: instalador (loopback/setup token) o dueño ya reclamado (api/owner).
// =====================================================================

import fs from 'node:fs';
import path from 'node:path';
import { authorizeSetup, setCors } from './_setup-auth.js';
import { loadOwners, isOwnerRequest } from '../lib/owner-store.js';
import { isVercel } from '../lib/vps-detect.js';

export const config = { runtime: 'nodejs', maxDuration: 20 };

// Persiste claves en el proceso vivo + .env local (nunca en Vercel: allí es
// stateless). Así un dueño de VPS conecta GitHub sin necesitar setup token.
function persistLocal(keys) {
  for (const [k, v] of Object.entries(keys)) if (v != null && v !== '') process.env[k] = String(v);
  if (isVercel()) return { persisted: false, reason: 'vercel' };
  try {
    const p = process.env.BYTGON_DOTENV_PATH || path.join(process.cwd(), '.env');
    let cur = ''; try { cur = fs.readFileSync(p, 'utf8'); } catch {}
    for (const [k, v] of Object.entries(keys)) {
      if (v == null || v === '') continue;
      const line = `${k}=${String(v)}`;
      const re = new RegExp(`^\\s*(?:export\\s+)?${k}\\s*=.*$`, 'm');
      if (re.test(cur)) cur = cur.replace(re, line);
      else { if (cur && !cur.endsWith('\n')) cur += '\n'; cur += line + '\n'; }
    }
    fs.writeFileSync(p, cur, { mode: 0o600 });
    return { persisted: true, path: p };
  } catch (e) { return { persisted: false, error: String(e?.message || e) }; }
}

const DEVICE_CODE_URL = 'https://github.com/login/device/code';
const TOKEN_URL = 'https://github.com/login/oauth/access_token';
const USER_URL = 'https://api.github.com/user';
const REPOS_URL = 'https://api.github.com/user/repos?per_page=100&sort=updated&affiliation=owner,collaborator,organization_member';
const DEFAULT_SCOPE = 'repo';

function clientId(body) {
  return String(
    (body && body.client_id) ||
    process.env.GITHUB_OAUTH_CLIENT_ID ||
    process.env.BYTGON_GITHUB_CLIENT_ID ||
    ''
  ).trim();
}

function authed(req) {
  try { if (authorizeSetup(req).ok) return true; } catch {}
  try { if (isOwnerRequest(loadOwners(), req).ok) return true; } catch {}
  return false;
}

async function ghFetch(url, opts = {}) {
  const r = await fetch(url, { ...opts, headers: { Accept: 'application/json', ...(opts.headers || {}) } });
  const text = await r.text();
  let j = null; try { j = text ? JSON.parse(text) : null; } catch {}
  return { status: r.status, ok: r.ok, j, text };
}

async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') { try { return JSON.parse(req.body); } catch { return {}; } }
  try {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const raw = Buffer.concat(chunks).toString('utf8');
    return raw ? JSON.parse(raw) : {};
  } catch { return {}; }
}

export default async function handler(req, res) {
  setCors(res);
  if (req.method === 'OPTIONS') return res.status(204).end();

  const body = req.method === 'POST' ? await readBody(req) : {};
  const action = String((req.query && req.query.action) || body.action || 'start');

  if (!authed(req)) {
    return res.status(401).json({ ok: false, error: 'no autorizado (abre el instalador en local o reclama este Bytgon primero)' });
  }

  const cid = clientId(body);
  if (!cid) {
    return res.status(400).json({
      ok: false, need_client_id: true,
      hint: 'Falta GITHUB_OAUTH_CLIENT_ID. Crea una GitHub OAuth App (Settings → Developer settings → OAuth Apps), activa "Enable Device Flow", y define GITHUB_OAUTH_CLIENT_ID con su Client ID (no es secreto). Luego vuelve a pulsar Conectar.',
      docs: 'https://docs.github.com/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps#device-flow',
    });
  }

  try {
    // ---- 1) Pedir el código de dispositivo ----
    if (action === 'start') {
      const scope = String(body.scope || DEFAULT_SCOPE);
      const r = await ghFetch(DEVICE_CODE_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ client_id: cid, scope }),
      });
      if (!r.ok || !r.j || !r.j.device_code) {
        return res.status(502).json({ ok: false, error: 'GitHub no devolvió device_code', detail: r.j || r.text });
      }
      return res.status(200).json({
        ok: true,
        device_code: r.j.device_code,
        user_code: r.j.user_code,
        verification_uri: r.j.verification_uri,
        verification_uri_complete: r.j.verification_uri_complete || null,
        interval: r.j.interval || 5,
        expires_in: r.j.expires_in || 900,
      });
    }

    // ---- 2) Sondear si el usuario ya autorizó ----
    if (action === 'poll') {
      const device_code = String(body.device_code || '');
      if (!device_code) return res.status(400).json({ ok: false, error: 'falta device_code' });
      const r = await ghFetch(TOKEN_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client_id: cid,
          device_code,
          grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
        }),
      });
      const j = r.j || {};
      if (j.access_token) {
        // ¿Quién es? (para mostrar login y sugerir repo "login/bytgon")
        let login = '';
        try {
          const u = await ghFetch(USER_URL, { headers: { Authorization: 'token ' + j.access_token, 'User-Agent': 'bytgon' } });
          login = (u.j && u.j.login) || '';
        } catch {}
        // Persistimos el token en el nodo (VPS/Desktop). En Vercel se devuelve
        // access_token para que el cliente lo guarde vía /api/setup-save.
        const saved = persistLocal({ GITHUB_TOKEN: j.access_token });
        return res.status(200).json({
          ok: true, connected: true,
          access_token: saved.persisted ? undefined : j.access_token,
          persisted: saved.persisted,
          scope: j.scope || '',
          login,
          suggested_repo: login ? `${login}/bytgon` : '',
        });
      }
      // Estados normales de espera del device flow.
      if (j.error === 'authorization_pending') return res.status(200).json({ ok: false, pending: true });
      if (j.error === 'slow_down') return res.status(200).json({ ok: false, pending: true, slow_down: true, interval: j.interval || 10 });
      if (j.error === 'expired_token') return res.status(200).json({ ok: false, expired: true, error: 'El código expiró. Pulsa Conectar de nuevo.' });
      if (j.error === 'access_denied') return res.status(200).json({ ok: false, denied: true, error: 'Autorización cancelada en GitHub.' });
      return res.status(200).json({ ok: false, error: j.error_description || j.error || 'respuesta inesperada', detail: j });
    }

    // ---- 3) Listar repos (para elegir dónde vivirá Bytgon) ----
    if (action === 'repos') {
      const token = String(body.access_token || process.env.GITHUB_TOKEN || '');
      if (!token || token === 'bytgon-local') return res.status(400).json({ ok: false, error: 'sin token de GitHub' });
      const r = await ghFetch(REPOS_URL, { headers: { Authorization: 'token ' + token, 'User-Agent': 'bytgon' } });
      if (!r.ok || !Array.isArray(r.j)) return res.status(502).json({ ok: false, error: 'no se pudieron listar repos', detail: r.j || r.text });
      const repos = r.j.map((x) => ({ full_name: x.full_name, private: x.private, default_branch: x.default_branch, pushed_at: x.pushed_at, permissions: x.permissions }))
        .filter((x) => !x.permissions || x.permissions.push);
      return res.status(200).json({ ok: true, repos });
    }

    // ---- 4) Fijar el repo donde vivirá Bytgon ----
    if (action === 'set-repo') {
      const full = String(body.full_name || body.repo || '').trim();
      if (!/^[\w.-]+\/[\w.-]+$/.test(full)) return res.status(400).json({ ok: false, error: 'formato repo inválido (usuario/repo)' });
      const keys = { GITHUB_REPO: full };
      if (body.branch) keys.GITHUB_BRANCH = String(body.branch);
      else if (!process.env.GITHUB_BRANCH) keys.GITHUB_BRANCH = 'main';
      const saved = persistLocal(keys);
      return res.status(200).json({ ok: true, repo: full, persisted: saved.persisted, keys: saved.persisted ? undefined : keys });
    }

    return res.status(400).json({ ok: false, error: 'acción no reconocida: ' + action });
  } catch (e) {
    return res.status(500).json({ ok: false, error: String(e?.message || e) });
  }
}
