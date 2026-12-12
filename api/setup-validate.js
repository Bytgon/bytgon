// /api/setup-validate.js
// POST { provider, key }  ->  { ok, valid, detail }
// Ping ligero a cada proveedor para confirmar que la API key funciona.
// Auth: local (VPS) o setup token.
import { authorizeSetup, setCors } from './_setup-auth.js';

export const config = { runtime: 'nodejs', maxDuration: 20 };

/* v171 — TRI-ESTADO: 200 = válida · 401/403 (y 400 en Gemini) = rechazada ·
   cualquier otra cosa (timeout, 404, 5xx, red) = «no se pudo comprobar»
   (valid:null) y el instalador la GUARDA IGUALMENTE. Antes un VPS lento
   (10 s de timeout) o un endpoint público (OpenRouter /models acepta
   cualquier key) daban falsos positivos/negativos y bloqueaban al usuario. */
const VALIDATE_TIMEOUT_MS = 6000;

async function ping(url, opts = {}, okStatuses = [200], badStatuses = [401, 403]) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), VALIDATE_TIMEOUT_MS);
  try {
    const r = await fetch(url, { ...opts, signal: ac.signal });
    const valid = okStatuses.includes(r.status) ? true : (badStatuses.includes(r.status) ? false : null);
    return { status: r.status, ok: valid === true, valid };
  } catch (e) {
    const timeout = e && (e.name === 'AbortError' || /abort/i.test(String(e?.message || '')));
    return { status: 0, ok: false, valid: null, error: timeout ? 'sin respuesta a tiempo' : String(e?.message || e) };
  } finally {
    clearTimeout(t);
  }
}

function routerBase() { return String(process.env.BYTGON_ROUTER_BASE_URL || 'https://api.bytgon.com/v1').trim().replace(/\/+$/, ''); }

const VALIDATORS = {
  /* v171 · ⭐ Bytgon API Router (api.bytgon.com): GET /key con Bearer → 200 válida · 401 inválida · 404/timeout no verificable */
  bytgon_router: (k) => ping(`${routerBase()}/key`, { headers: { Authorization: `Bearer ${k}`, 'x-bytgon-source': 'bytgon-setup' } }),
  gemini: (k) => ping(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(k)}`, {}, [200], [400, 401, 403]),
  groq: (k) => ping('https://api.groq.com/openai/v1/models', { headers: { Authorization: `Bearer ${k}` } }),
  /* v171 · /auth/key es el endpoint que de verdad comprueba la key (/models es público) */
  openrouter: (k) => ping('https://openrouter.ai/api/v1/auth/key', { headers: { Authorization: `Bearer ${k}` } }),
  openai: (k) => ping('https://api.openai.com/v1/models', { headers: { Authorization: `Bearer ${k}` } }),
  mistral: (k) => ping('https://api.mistral.ai/v1/models', { headers: { Authorization: `Bearer ${k}` } }),
  anthropic: (k) => ping('https://api.anthropic.com/v1/models', { headers: { 'x-api-key': k, 'anthropic-version': '2023-06-01' } }),
  together: (k) => ping('https://api.together.xyz/v1/models', { headers: { Authorization: `Bearer ${k}` } }),
  huggingface: (k) => ping('https://huggingface.co/api/whoami-v2', { headers: { Authorization: `Bearer ${k}` } }),
  resend: (k) => ping('https://api.resend.com/domains', { headers: { Authorization: `Bearer ${k}` } }),
  github: (k) => ping('https://api.github.com/user', { headers: { Authorization: `Bearer ${k}`, Accept: 'application/vnd.github+json', 'User-Agent': 'bytgon-setup' } }),
  vercel: (k) => ping('https://api.vercel.com/v2/user', { headers: { Authorization: `Bearer ${k}` } }),
};

export default async function handler(req, res) {
  setCors(res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'POST only' });

  const auth = authorizeSetup(req);
  if (!auth.ok) return res.status(401).json({ ok: false, error: 'Unauthorized', reason: auth.via });

  /* v171 — en el VPS (server.js) el cuerpo NO viene parseado en req.body (eso es
     de Vercel): antes esto devolvía 400 «provider and key required» siempre y
     ninguna key se validaba ni guardaba desde el instalador. Leemos el stream. */
  let body = req.body;
  if (body == null) { try { const chunks = []; for await (const c of req) chunks.push(c); body = Buffer.concat(chunks).toString('utf8'); } catch { body = ''; } }
  if (typeof body === 'string') { try { body = body ? JSON.parse(body) : {}; } catch { return res.status(400).json({ ok: false, error: 'invalid JSON' }); } }
  const provider = String(body?.provider || '').toLowerCase().replace(/[\s-]+/g, '_');
  const key = String(body?.key || '').trim();
  if (!provider || !key) return res.status(400).json({ ok: false, error: 'provider and key required' });

  const fn = VALIDATORS[provider] || VALIDATORS[{ 'google_gemini': 'gemini', 'google': 'gemini', 'bytgon': 'bytgon_router', 'router': 'bytgon_router', 'hf': 'huggingface' }[provider]];
  if (!fn) return res.status(200).json({ ok: true, valid: null, verifiable: false, detail: 'sin validador para este proveedor: se guarda sin comprobar' });

  const r = await fn(key);
  return res.status(200).json({
    ok: true,
    valid: r.valid,                       /* true · false · null (no verificable) */
    verifiable: r.valid !== null,
    status: r.status,
    detail: r.valid === true ? 'clave válida'
      : (r.valid === false ? `clave rechazada por el proveedor (HTTP ${r.status})`
        : `no se pudo comprobar (${r.error || 'respuesta ' + r.status}): se guarda igualmente`),
  });
}
