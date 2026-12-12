// lib/game-ai.js — v172 · 🐉🧠 QUÉ CEREBRO USA BYTGON DENTRO DEL JUEGO
// =====================================================================
// Antes, el puente del juego (api/game-bridge.js) llamaba a /api/admin-ai
// SIN decir proveedor → admin-ai elegía "la primera key del .env" (Gemini
// free) → se agotaba la cuota y Bytgon se quedaba mudo en el mapa.
//
// Ahora el juego usa, por este orden (el primero que exista gana):
//   1. 🧠 Nexus → Enrutado → fila «game» (modo fijo: proveedor + modelo).
//      = "proveedor fijo para el juego" desde bytgon.com/admin.html.
//   2. ⭐ El PROVEEDOR PRINCIPAL del panel (bytgon_ai_provider/model +
//      keys del panel), leído de memory/users/<uid>/state.json — la copia
//      más RECIENTE entre el repo GitHub (donde guarda admin-state.js) y el
//      disco del nodo — lo que tienes seleccionado en admin.html.
//   3. ADMIN_AI_DEFAULTS del .env ({provider, model, apiKey?, userKeys?}).
//   4. Keys del .env, prefiriendo ⭐ Bytgon API Router (BYTGON_ROUTER_API_KEY,
//      api.bytgon.com) y después anthropic → openai → openrouter → gemini…
//
// Devuelve { provider, model, apiKey, userKeys, source } listo para el body
// de /api/admin-ai. Caché 45 s (el juego pregunta cada latido). Aditivo.
// =====================================================================
import fs from 'node:fs';
import path from 'node:path';
import { readRoutingFromRepo } from '../api/admin-providers.js';

function ROOT() { return process.env.BYTGON_PROJECT_ROOT || process.cwd(); }

const ENV_ALIASES = {
  bytgon_router: ['BYTGON_ROUTER_API_KEY', 'bytgon_router', 'bytgon_router_key', 'bytgon_router_api_key'],
  anthropic: ['ANTHROPIC_API_KEY', 'CLAUDE_API_KEY', 'anthropic', 'claude'],
  openai: ['OPENAI_API_KEY', 'openai'],
  openrouter: ['OPENROUTER_API_KEY', 'openrouter'],
  gemini: ['GEMINI_API_KEY', 'GOOGLE_API_KEY', 'gemini'],
  vercelai: ['VERCELAI_API_KEY', 'VERCEL_AI_API_KEY', 'AI_GATEWAY_API_KEY', 'vercelai'],
  groq: ['GROQ_API_KEY', 'groq'],
  mistral: ['MISTRAL_API_KEY', 'mistral'],
  deepseek: ['DEEPSEEK_API_KEY', 'deepseek'],
  together: ['TOGETHER_API_KEY', 'together'],
  xai: ['XAI_API_KEY', 'xai'],
  nvidia: ['NVIDIA_API_KEY', 'nvidia'],
};
const ENV_ORDER = ['bytgon_router', 'anthropic', 'openai', 'openrouter', 'gemini', 'vercelai', 'groq', 'mistral', 'deepseek', 'together', 'xai', 'nvidia'];
const DEFAULT_MODELS = {
  bytgon_router: process.env.BYTGON_ROUTER_MODEL || 'auto', anthropic: 'claude-sonnet-4-5-20250929', openai: 'gpt-4o-mini',
  openrouter: 'deepseek/deepseek-chat-v3.1:free', gemini: 'gemini-2.5-flash', vercelai: 'openai/gpt-5-mini',
  groq: 'llama-3.3-70b-versatile', mistral: 'mistral-small-latest', deepseek: 'deepseek-chat',
  together: 'meta-llama/Llama-3.3-70B-Instruct-Turbo-Free', xai: 'grok-2', nvidia: 'nvidia/llama-3.1-nemotron-ultra-253b-v1',
};

function clean(p) {
  const s = String(p || '').trim().toLowerCase();
  if (!s || s === 'auto' || s === 'lovable' || s === 'lovableai') return '';
  if (s === 'google') return 'gemini';
  if (s === 'vercel' || s === 'vercel_ai' || s === 'aigateway') return 'vercelai';
  if (s === 'claude') return 'anthropic';
  return s.replace(/[\s-]+/g, '_');
}
function envKey(provider) {
  for (const a of (ENV_ALIASES[provider] || [provider.toUpperCase() + '_API_KEY', provider])) {
    const v = process.env[a] || process.env[String(a).toUpperCase()];
    if (v) return v;
  }
  return null;
}

/* ── el estado del panel (proveedor principal + mapa de keys) ─────────── */
function parseKeysMap(raw) {
  try {
    const m = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return m && typeof m === 'object' ? m : {};
  } catch { return {}; }
}
/* Marca de tiempo de un estado del panel: admin-state.js sella `_updatedAt` al
   guardar y admin.html envía `_localTs`; si no hay ninguna, la fecha del archivo. */
function stateTs(st, fallback = 0) {
  const t = Number(st?._updatedAt) || Number(st?._localTs) || 0;
  return t > 0 ? t : fallback;
}
/* Copia local (árbol del nodo, si el sync la bajó): { st, ts } o null */
function readLocalPanelState() {
  try {
    const dir = path.join(ROOT(), 'memory', 'users');
    if (!fs.existsSync(dir)) return null;
    let best = null;
    for (const f of fs.readdirSync(dir)) {
      const file = path.join(dir, f, 'state.json');
      try {
        const mtime = fs.statSync(file).mtimeMs;
        const st = JSON.parse(fs.readFileSync(file, 'utf8'));
        const ts = stateTs(st, mtime);
        if (!best || ts > best.ts) best = { st, ts };
      } catch {}
    }
    return best;
  } catch { return null; }
}
/* Copia del repo GitHub (donde admin-state.js GUARDA de verdad el panel): { st, ts } o null.
   Se mira cada usuario de memory/users/ y gana el estado más reciente. */
async function readRepoPanelState() {
  const repo = process.env.GITHUB_REPO, token = process.env.GITHUB_TOKEN, branch = process.env.GITHUB_BRANCH || 'main';
  if (!repo || !token) return null;
  const H = { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'bytgon-game-ai/172' };
  let best = null;
  try {
    const r = await fetch(`https://api.github.com/repos/${repo}/contents/memory/users?ref=${encodeURIComponent(branch)}`, { headers: H });
    if (!r.ok) return null;
    const dirs = (await r.json()).filter((e) => e && e.type === 'dir').slice(0, 12);
    for (const d of dirs) {
      try {
        const f = await fetch(`https://api.github.com/repos/${repo}/contents/memory/users/${d.name}/state.json?ref=${encodeURIComponent(branch)}`, { headers: H });
        if (!f.ok) continue;
        const j = await f.json();
        const st = JSON.parse(Buffer.from(j.content || '', 'base64').toString('utf8'));
        const ts = stateTs(st, 1);
        if (!best || ts > best.ts) best = { st, ts };
      } catch {}
    }
  } catch {}
  return best;
}
let _stateCache = { at: 0, val: null };
/* El estado del panel más RECIENTE entre la copia local y la del repo (el nodo
   principal retiene los cambios entrantes, así que la copia local puede ser vieja). */
async function panelState(fresh = false) {
  if (!fresh && Date.now() - _stateCache.at < 45_000) return _stateCache.val;
  const local = readLocalPanelState();
  const remote = await readRepoPanelState();
  let st = null;
  if (local && remote) st = remote.ts >= local.ts ? remote.st : local.st;
  else st = (remote || local)?.st || null;
  st = renameOldKeys(st);   /* v256 · un estado guardado antes de la v256 lleva las claves con el prefijo de antes */
  _stateCache = { at: Date.now(), val: st };
  return st;
}
/* v256 · los nombres de la casa: las claves del panel con el prefijo de un proyecto anterior pasan a «bytgon_» (manda la de hoy) */
const OLD_PREFIX = ['cr', 'ea', 'lo', 've', 'ty'].join('') + '_';
function renameOldKeys(st) {
  if (!st || typeof st !== 'object' || Array.isArray(st)) return st;
  const out = {};
  for (const [k, v] of Object.entries(st)) if (!k.startsWith(OLD_PREFIX)) out[k] = v;
  for (const [k, v] of Object.entries(st)) if (k.startsWith(OLD_PREFIX)) { const nk = 'bytgon_' + k.slice(OLD_PREFIX.length); if (!(nk in out)) out[nk] = v; }
  return out;
}
function keysFromState(st) {
  const map = parseKeysMap(st?.bytgon_ai_keys_map);
  const flat = {};
  for (const [prov, v] of Object.entries(map)) {
    const p = clean(prov); if (!p) continue;
    const k = v && typeof v === 'object' ? v.apiKey : v;
    if (k && typeof k === 'string') flat[p] = k;
  }
  if (st?.bytgon_ai_apikey && st?.bytgon_ai_provider) {
    const p = clean(st.bytgon_ai_provider);
    if (p && !flat[p]) flat[p] = String(st.bytgon_ai_apikey);
  }
  return { flat, map };
}

/* ── resolución ───────────────────────────────────────────────────────── */
let _cache = { at: 0, val: null };
export async function resolveGameAI({ fresh = false } = {}) {
  if (!fresh && _cache.val && Date.now() - _cache.at < 45_000) return _cache.val;
  const out = await _resolve(fresh);
  _cache = { at: Date.now(), val: out };
  return out;
}

async function _resolve(fresh = false) {
  const st = await panelState(fresh);
  const { flat: panelKeys, map } = keysFromState(st);
  const keyFor = (p) => panelKeys[p] || envKey(p) || null;
  const userKeys = { ...panelKeys };
  for (const p of ENV_ORDER) if (!userKeys[p]) { const k = envKey(p); if (k) userKeys[p] = k; }

  // 1 · fila «game» del Enrutado (proveedor fijo para el juego)
  try {
    const routing = await readRoutingFromRepo();
    const g = routing?.agents?.game;
    if (g && g.mode === 'fixed' && g.provider) {
      const p = clean(g.provider);
      const apiKey = keyFor(p);
      if (p && (apiKey || p === 'nvidia')) {
        return { provider: p, model: g.model && g.model !== 'auto' ? g.model : (map[p]?.model || DEFAULT_MODELS[p] || null),
                 apiKey, userKeys, ...(g.base_url ? { base_url: g.base_url } : {}), source: 'enrutado:game' };
      }
    }
  } catch {}

  // 2 · proveedor PRINCIPAL del panel
  const mainP = clean(st?.bytgon_ai_provider);
  if (mainP) {
    const apiKey = keyFor(mainP);
    if (apiKey || mainP === 'nvidia') {
      const model = st?.bytgon_ai_model || map[mainP]?.model || DEFAULT_MODELS[mainP] || null;
      return { provider: mainP, model, apiKey, userKeys, source: 'panel:principal' };
    }
  }

  // 3 · ADMIN_AI_DEFAULTS del .env
  try {
    if (process.env.ADMIN_AI_DEFAULTS) {
      const cfg = JSON.parse(process.env.ADMIN_AI_DEFAULTS);
      const p = clean(cfg.provider);
      const extra = cfg.userKeys && typeof cfg.userKeys === 'object' ? cfg.userKeys : {};
      const apiKey = cfg.apiKey || extra[p] || keyFor(p);
      if (p && apiKey) return { provider: p, model: cfg.model || DEFAULT_MODELS[p] || null, apiKey, userKeys: { ...userKeys, ...extra }, source: 'env:ADMIN_AI_DEFAULTS' };
    }
  } catch {}

  // 4 · keys del .env — ⭐ api.bytgon.com primero
  for (const p of ENV_ORDER) {
    const apiKey = envKey(p);
    if (apiKey) return { provider: p, model: DEFAULT_MODELS[p] || null, apiKey, userKeys, source: 'env:' + p };
  }
  return { provider: null, model: null, apiKey: null, userKeys, source: 'ninguno' };
}

/** resumen sin secretos (para game_bridge op:"ai_status" y el GET del puente) */
export async function describeGameAI() {
  const r = await resolveGameAI();
  return { provider: r.provider, model: r.model, source: r.source, has_key: !!r.apiKey,
    hint: !r.provider
      ? 'Sin proveedor: elige uno en admin.html (⭐ api.bytgon.com recomendado) o fija la fila «game» en Nexus → Enrutado.'
      : r.source === 'enrutado:game' ? 'Proveedor FIJO para el juego (Nexus → Enrutado → game).'
      : r.source === 'panel:principal' ? 'Usa tu proveedor PRINCIPAL del panel (cámbialo en admin.html y el juego lo sigue).'
      : 'Sin proveedor principal guardado: usa las keys del .env (' + r.source + ').' };
}
