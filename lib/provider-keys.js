// lib/provider-keys.js — 🐲 Bytgon · v190 · ALMACÉN DE KEYS DE PROVEEDORES (servidor · .env · varias keys por proveedor)
// =====================================================================
// Antes las keys vivían en el localStorage del navegador (bytgon_ai_keys_map): cada dispositivo tenía las suyas,
// «guardar» pisaba la anterior, «borrar» no borraba del todo y el servidor solo las veía si el panel las enviaba en
// cada petición. Ahora el SERVIDOR es la única fuente de verdad:
//   · cada proveedor guarda sus keys en el .env (`<PROVEEDOR>_API_KEY=k1,k2,…`, la primera es la principal y el resto
//     entran en rotación automática cuando una falla), con permisos 0600;
//   · los metadatos sin secreto (prefijo visible, etiqueta, fecha, última verificación) van a data/provider-keys.json;
//   · process.env se actualiza en caliente: el chat, los subagentes, el estudio de imagen/3D/música y el cron usan la
//     key nueva sin reiniciar; el panel la ve desde cualquier navegador.
// Nunca se devuelve una key entera al cliente: solo `prefix` (los primeros 10 caracteres) y `tail` (los 4 últimos).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const ROOT = () => process.env.BYTGON_PROJECT_ROOT || process.cwd();
const DOTENV = () => process.env.BYTGON_DOTENV_PATH || path.join(process.cwd(), '.env');
const META = () => path.join(ROOT(), 'data', 'provider-keys.json');

/* Proveedores conocidos: variable principal del .env + alias que también se leen (compatibilidad con .env antiguos). */
export const PROVIDERS = {
  bytgon_router: { env: 'BYTGON_ROUTER_API_KEY', label: 'Bytgon API Router', looks: /^sk-byt-[A-Za-z0-9]{16,}$/ },
  openrouter:    { env: 'OPENROUTER_API_KEY', label: 'OpenRouter', looks: /^sk-or-/ },
  gemini:        { env: 'GEMINI_API_KEY', aliases: ['GOOGLE_API_KEY'], label: 'Google Gemini', looks: /^AIza/ },
  groq:          { env: 'GROQ_API_KEY', label: 'Groq', looks: /^gsk_/ },
  openai:        { env: 'OPENAI_API_KEY', label: 'OpenAI', looks: /^sk-/ },
  anthropic:     { env: 'ANTHROPIC_API_KEY', aliases: ['CLAUDE_API_KEY'], label: 'Anthropic Claude', looks: /^sk-ant-/, extras: { workspace: 'ANTHROPIC_WORKSPACE_ID' } },   /* v190.1 · keys de organización (sin workspace) necesitan la cabecera anthropic-workspace-id */
  mistral:       { env: 'MISTRAL_API_KEY', label: 'Mistral' },
  deepseek:      { env: 'DEEPSEEK_API_KEY', label: 'DeepSeek', looks: /^sk-/ },
  together:      { env: 'TOGETHER_API_KEY', label: 'Together.ai' },
  fireworks:     { env: 'FIREWORKS_API_KEY', label: 'Fireworks.ai', looks: /^fw_/ },
  cerebras:      { env: 'CEREBRAS_API_KEY', label: 'Cerebras', looks: /^csk-/ },
  sambanova:     { env: 'SAMBANOVA_API_KEY', label: 'SambaNova' },
  xai:           { env: 'XAI_API_KEY', label: 'xAI Grok', looks: /^xai-/ },
  perplexity:    { env: 'PERPLEXITY_API_KEY', label: 'Perplexity', looks: /^pplx-/ },
  nvidia:        { env: 'NVIDIA_API_KEY', label: 'NVIDIA NIM', looks: /^nvapi-/ },
  hf:            { env: 'HF_TOKEN', aliases: ['HUGGINGFACE_API_KEY', 'HUGGING_FACE_API_KEY', 'HF_API_KEY'], label: 'Hugging Face', looks: /^hf_/ },
  /* v207 · GitHub Models: retirado (GitHub cerró el servicio el 30-jul-2026). La entrada se conserva para leer lo que hubiera en el .env,
     pero ya no toma prestado el GITHUB_TOKEN del repositorio ni aparece en los listados. */
  github:        { env: 'GITHUB_MODELS_TOKEN', label: 'GitHub Models (retirado)', looks: /^(ghp_|github_pat_|gho_)/, retired: true },
  vercelai:      { env: 'VERCELAI_API_KEY', aliases: ['AI_GATEWAY_API_KEY', 'VERCEL_AI_GATEWAY_API_KEY', 'VERCEL_AI_API_KEY'], label: 'Vercel AI Gateway', looks: /^vck_/ },
  cloudflare:    { env: 'CLOUDFLARE_API_TOKEN', label: 'Cloudflare Workers AI', extras: { account: 'CLOUDFLARE_ACCOUNT_ID' } },
  custom:        { env: 'CUSTOM_API_KEY', label: 'Custom (endpoint propio)' },
  ollama:        { env: 'OLLAMA_API_KEY', label: 'Ollama / local' },
  /* v207 · suscripciones que se usan con una key propia: Poe (gasta los puntos de tu suscripción) y Ollama Cloud (créditos de tu plan) */
  poe:           { env: 'POE_API_KEY', label: 'Poe' },
  ollama_cloud:  { env: 'OLLAMA_CLOUD_API_KEY', label: 'Ollama Cloud' },
  /* v209 · MiniMax (M Plan: texto, imagen, vídeo y voz en la cuota), NanoGPT (suscripción con modelos abiertos e imágenes) y Z.ai (GLM Flash gratuitos) */
  minimax:       { env: 'MINIMAX_API_KEY', label: 'MiniMax' },
  nanogpt:       { env: 'NANOGPT_API_KEY', label: 'NanoGPT' },
  zai:           { env: 'ZAI_API_KEY', aliases: ['Z_AI_API_KEY'], label: 'Z.ai (GLM)' },
  /* servicios auxiliares (búsqueda web, agentes, imagen pro) */
  manus:         { env: 'MANUS_API_KEY', label: 'Manus AI', aux: true },
  brave:         { env: 'BRAVE_API_KEY', aliases: ['BRAVE_SEARCH_API_KEY'], label: 'Brave Search', aux: true, looks: /^BSA/ },
  serper:        { env: 'SERPER_API_KEY', label: 'Serper', aux: true },
  tavily:        { env: 'TAVILY_API_KEY', label: 'Tavily', aux: true, looks: /^tvly-/ },
  replicate:     { env: 'REPLICATE_API_KEY', aliases: ['REPLICATE_API_TOKEN'], label: 'Replicate', aux: true, looks: /^r8_/ },
  fal:           { env: 'FAL_API_KEY', aliases: ['FAL_KEY'], label: 'fal.ai', aux: true },
  stability:     { env: 'STABILITY_API_KEY', label: 'Stability AI', aux: true, looks: /^sk-/ },
  recraft:       { env: 'RECRAFT_API_KEY', label: 'Recraft', aux: true },
  bfl:           { env: 'BFL_API_KEY', label: 'Black Forest Labs (FLUX)', aux: true },
  elevenlabs:    { env: 'ELEVENLABS_API_KEY', label: 'ElevenLabs', aux: true },
  /* v209 · medios: ByteDance por su API oficial, y vías gratuitas o muy baratas */
  byteplus:      { env: 'ARK_API_KEY', aliases: ['BYTEPLUS_API_KEY'], label: 'BytePlus (Seedream y Seedance de ByteDance)', aux: true },
  pollinations:  { env: 'POLLINATIONS_API_KEY', label: 'Pollinations (con clave)', aux: true, looks: /^sk_/ },
  aihorde:       { env: 'AIHORDE_API_KEY', label: 'AI Horde (clave gratuita propia)', aux: true },
  bigmodel:      { env: 'BIGMODEL_API_KEY', aliases: ['ZHIPU_API_KEY'], label: 'BigModel (CogView y CogVideoX gratuitos)', aux: true },
  bytgon_chat:   { env: 'BYTGON_CHAT_API_KEY', label: 'Bytgon Chat (tu chat de soporte)', aux: true, looks: /^bck_[A-Za-z0-9_-]{8,}$/ },   /* v236 · Mis plataformas */
  local_image:   { env: 'BYTGON_IMAGE_API_KEY', label: 'Tu propio servidor de imágenes (LocalAI, sd-server…)', aux: true, extras: { base: 'BYTGON_IMAGE_BASE_URL', model: 'BYTGON_IMAGE_MODEL' } },
};
const ALIAS_TO_PROVIDER = (() => { const m = {}; for (const [id, p] of Object.entries(PROVIDERS)) { m[p.env] = id; for (const a of p.aliases || []) m[a] = m[a] || id; } return m; })();

export function envNameFor(provider) {
  const p = String(provider || '').toLowerCase().replace(/-/g, '_');
  if (PROVIDERS[p]) return PROVIDERS[p].env;
  if (!/^[a-z][a-z0-9_]{1,40}$/.test(p)) return null;
  return p.toUpperCase() + '_API_KEY';   /* proveedor desconocido (p. ej. uno del catálogo futuro): convención <ID>_API_KEY */
}
export function providerOfEnv(name) { const n = String(name || ''); return ALIAS_TO_PROVIDER[n] || (/^([A-Z0-9_]+)_API_KEY$/.test(n) ? RegExp.$1.toLowerCase() : null); }

/* ---------- .env (parser propio: conserva comentarios, orden y líneas ajenas) ---------- */
function unquote(v) {
  let s = String(v ?? '').trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) s = s.slice(1, -1);
  return s.replace(/\\n/g, '\n');
}
function quoteIfNeeded(v) { const s = String(v ?? ''); return /[\s#"']/.test(s) ? JSON.stringify(s) : s; }
export function readDotenvRaw() { try { return fs.readFileSync(DOTENV(), 'utf8'); } catch { return ''; } }
export function readDotenv() {
  const out = {};
  for (const line of readDotenvRaw().split(/\r?\n/)) {
    const m = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (m && !(m[1] in out)) out[m[1]] = unquote(m[2]);
  }
  return out;
}
/** Escribe variables en el .env: valor string = fijar · null = borrar la línea. Actualiza process.env en caliente. */
export function writeDotenv(updates) {
  const names = Object.keys(updates || {}); if (!names.length) return { wrote: 0 };
  const file = DOTENV();
  const lines = readDotenvRaw().split(/\r?\n/);
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  const seen = new Set(); const out = [];
  for (const line of lines) {
    const m = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/);
    if (!m || !(m[1] in updates)) { out.push(line); continue; }
    if (seen.has(m[1])) continue;                 /* duplicados antiguos: fuera */
    seen.add(m[1]);
    if (updates[m[1]] === null) continue;         /* borrar */
    out.push(`${m[1]}=${quoteIfNeeded(updates[m[1]])}`);
  }
  const missing = names.filter((k) => !seen.has(k) && updates[k] !== null);
  if (missing.length) {
    if (out.length && out[out.length - 1].trim() !== '') out.push('');
    out.push(`# --- bytgon · keys de proveedores (${new Date().toISOString()}) ---`);
    for (const k of missing) out.push(`${k}=${quoteIfNeeded(updates[k])}`);
  }
  let own = null; try { const st = fs.statSync(file); own = { uid: st.uid, gid: st.gid }; } catch {}
  const tmp = file + '.tmp-' + process.pid;
  fs.writeFileSync(tmp, out.join('\n') + '\n', { mode: 0o600 });
  fs.renameSync(tmp, file);
  try { fs.chmodSync(file, 0o600); } catch {}
  /* el servicio corre como root: el .env sigue siendo del usuario que lo creó (bytgon) para que sus scripts y git lo sigan leyendo */
  if (own) { try { fs.chownSync(file, own.uid, own.gid); } catch {} }
  for (const k of names) { if (updates[k] === null) delete process.env[k]; else process.env[k] = String(updates[k]); }
  return { wrote: names.length, path: file };
}

/* ---------- metadatos (sin secretos) ---------- */
function readMeta() { try { const j = JSON.parse(fs.readFileSync(META(), 'utf8')); return j && typeof j === 'object' && j.keys ? j : { version: 1, keys: {} }; } catch { return { version: 1, keys: {} }; } }
function writeMeta(m) { const f = META(); fs.mkdirSync(path.dirname(f), { recursive: true }); const tmp = f + '.tmp-' + process.pid; fs.writeFileSync(tmp, JSON.stringify(m, null, 2), { mode: 0o600 }); fs.renameSync(tmp, f); }

/* ---------- helpers ---------- */
export function splitKeys(value) {
  const list = Array.isArray(value) ? value : String(value || '').split(/[\n,;]+/);
  const seen = new Set(); const out = [];
  for (const raw of list) { const k = String(raw || '').trim(); if (k && !seen.has(k)) { seen.add(k); out.push(k); } }
  return out;
}
export function idOf(key) { return crypto.createHash('sha256').update(String(key)).digest('hex').slice(0, 12); }
export function maskKey(key) {
  const k = String(key || ''); if (!k) return '';
  if (k.length <= 10) return k.slice(0, 3) + '…';
  return k.slice(0, Math.min(10, k.length - 4)) + '…' + k.slice(-4);
}
export function validateKey(key) {
  const k = String(key || '').trim();
  if (!k) return 'Key vacía';
  if (k.length < 8) return 'Key demasiado corta';
  if (k.length > 4096) return 'Key demasiado larga';
  if (/[\s,;]/.test(k)) return 'La key no puede contener espacios, comas ni punto y coma';
  if (/^(sk-|AIza|gsk_|hf_|xai-|pplx-|nvapi-|vck_|r8_|tvly-|csk-|fw_)?(tu[-_ ]?api[-_ ]?key|TU_API_KEY|xxx+|your[-_]key|CHANGE_?ME|placeholder)$/i.test(k)) return 'Eso es un ejemplo, no una key real';
  return null;
}
function normProvider(p) { return String(p || '').toLowerCase().replace(/-/g, '_'); }

/** Keys VIVAS de un proveedor (texto claro, para uso del servidor): .env (variable principal) → process.env → alias. */
export function keysOf(provider) {
  const p = normProvider(provider); const def = PROVIDERS[p]; const name = envNameFor(p); if (!name) return [];
  const env = readDotenv();
  const primary = splitKeys(env[name] ?? process.env[name] ?? '');
  if (primary.length) return primary;
  for (const a of (def && def.aliases) || []) { const v = splitKeys(env[a] ?? process.env[a] ?? ''); if (v.length) return v; }
  return [];
}
export function firstKey(provider) { return keysOf(provider)[0] || null; }
function sourceOf(provider) {
  const p = normProvider(provider); const def = PROVIDERS[p]; const name = envNameFor(p); const env = readDotenv();
  if (splitKeys(env[name] ?? process.env[name] ?? '').length) return name;
  for (const a of (def && def.aliases) || []) if (splitKeys(env[a] ?? process.env[a] ?? '').length) return a;
  return name;
}

/** Lista pública (sin secretos) de las keys de un proveedor. */
export function list(provider) {
  const p = normProvider(provider); const keys = keysOf(p); const meta = readMeta(); const via = sourceOf(p); const name = envNameFor(p);
  return keys.map((k, i) => {
    const id = idOf(k); const m = meta.keys[id] || {};
    return { id, pos: i, primary: i === 0, prefix: maskKey(k), len: k.length, label: m.label || '', added_at: m.added_at || null, by: m.by || null,
      last_verified_at: m.last_verified_at || null, last_ok: m.last_ok ?? null, last_error: m.last_error || null, sso: !!m.sso, account: m.account || null,
      env: name, ...(via !== name ? { via } : {}), looks_ok: def_looks(p, k) };
  });
}
function def_looks(p, k) { const d = PROVIDERS[p]; return d && d.looks ? d.looks.test(k) : null; }

function persist(provider, keys, touchMeta) {
  const p = normProvider(provider); const name = envNameFor(p); if (!name) throw new Error('Proveedor no válido: ' + provider);
  const upd = { [name]: keys.length ? keys.join(',') : null };
  /* si las keys venían por un alias (p. ej. GOOGLE_API_KEY), el alias queda tal cual: la variable principal manda a partir de ahora */
  writeDotenv(upd);
  const meta = readMeta(); const live = new Set(keys.map(idOf));
  for (const [id, m] of Object.entries(meta.keys)) if (m.provider === p && !live.has(id)) delete meta.keys[id];
  if (touchMeta) touchMeta(meta);
  writeMeta(meta);
}

/** Añade una key (dedupe por valor). Devuelve la entrada pública. `replace_sso` retira antes las keys marcadas como SSO. */
export function add(provider, key, { label = '', by = '', sso = false, account = null, primary = false, replace_sso = false } = {}) {
  const p = normProvider(provider); const k = String(key || '').trim();
  const bad = validateKey(k); if (bad) throw Object.assign(new Error(bad), { status: 400 });
  const def = PROVIDERS[p]; if (def && def.looks && !def.looks.test(k)) { /* aviso, no bloqueo: hay proveedores con formatos nuevos */ }
  let keys = keysOf(p);
  const meta0 = readMeta();
  if (replace_sso) keys = keys.filter((x) => !(meta0.keys[idOf(x)] && meta0.keys[idOf(x)].sso));
  const id = idOf(k);
  const exists = keys.includes(k);
  if (exists && !primary) {
    /* ya estaba: ni se mueve ni se pierde su etiqueta; solo se completa lo que falte */
    persist(p, keys, (meta) => { const m = meta.keys[id] || {}; meta.keys[id] = { ...m, provider: p, prefix: maskKey(k), label: m.label || String(label || '').slice(0, 60), by: m.by || String(by || '').slice(0, 120), added_at: m.added_at || new Date().toISOString(), ...(sso ? { sso: true, account } : {}) }; });
    return list(p).find((e) => e.id === id);
  }
  keys = keys.filter((x) => x !== k);
  if (primary) keys.unshift(k); else keys.push(k);
  persist(p, keys, (meta) => { const m = meta.keys[id] || {}; meta.keys[id] = { ...m, provider: p, prefix: maskKey(k), label: String(label || '').slice(0, 60) || m.label || '', by: String(by || '').slice(0, 120) || m.by || '', added_at: m.added_at || new Date().toISOString(), ...(sso ? { sso: true, account } : {}) }; });
  return list(p).find((e) => e.id === id);
}
export function remove(provider, id) {
  const p = normProvider(provider); const keys = keysOf(p); const next = keys.filter((k) => idOf(k) !== String(id));
  if (next.length === keys.length) throw Object.assign(new Error('Esa key ya no existe'), { status: 404 });
  persist(p, next); return { removed: 1, left: next.length };
}
export function removeAll(provider) { const p = normProvider(provider); persist(p, []); return { ok: true }; }
export function setPrimary(provider, id) {
  const p = normProvider(provider); const keys = keysOf(p); const k = keys.find((x) => idOf(x) === String(id));
  if (!k) throw Object.assign(new Error('Esa key no existe'), { status: 404 });
  persist(p, [k, ...keys.filter((x) => x !== k)]); return list(p);
}
export function noteVerify(provider, id, ok, error) {
  const meta = readMeta(); const m = meta.keys[String(id)]; if (!m) return;
  m.last_verified_at = new Date().toISOString(); m.last_ok = !!ok; m.last_error = ok ? null : String(error || '').slice(0, 200); writeMeta(meta);
}
/** Variables auxiliares del proveedor (p. ej. CLOUDFLARE_ACCOUNT_ID). */
export function setExtra(provider, name, value) {
  const p = normProvider(provider); const def = PROVIDERS[p]; const envName = def && def.extras && def.extras[name];
  if (!envName) throw Object.assign(new Error('Variable auxiliar desconocida: ' + name), { status: 400 });
  const v = String(value || '').trim(); writeDotenv({ [envName]: v || null }); return { ok: true, name: envName, present: !!v };
}
export function extrasOf(provider) {
  const p = normProvider(provider); const def = PROVIDERS[p]; const out = {}; const env = readDotenv();
  for (const [k, envName] of Object.entries((def && def.extras) || {})) { const v = env[envName] ?? process.env[envName] ?? ''; out[k] = v ? { present: true, prefix: maskKey(v) } : { present: false }; }
  return out;
}
/** Resumen de todos los proveedores conocidos + los que aparezcan en el .env por convención <ID>_API_KEY. */
export function summary() {
  const out = {}; const env = readDotenv();
  const ids = new Set(Object.keys(PROVIDERS));
  for (const n of Object.keys(env)) { const p = providerOfEnv(n); if (p && !/^(setup|cron|session|admin|resend|cloud_publish|stripe|vercel|firebase|vite)/.test(p)) ids.add(p); }
  for (const p of ids) { const def = PROVIDERS[p] || {}; if (def.retired) continue;   /* v207 */ const keys = list(p); out[p] = { label: def.label || p, env: envNameFor(p), aux: !!def.aux, count: keys.length, keys, extras: extrasOf(p) }; }
  return out;
}
/** Importación masiva (migración desde el localStorage del panel): {provider: 'k1\nk2' | [..]} → {added, skipped, errors}. */
export function importMap(map, { by = '' } = {}) {
  const r = { added: 0, skipped: 0, errors: [] };
  for (const [prov, val] of Object.entries(map || {})) {
    const p = normProvider(prov); if (!envNameFor(p)) { r.errors.push(`${prov}: id no válido`); continue; }
    for (const k of splitKeys(val)) {
      try { const before = keysOf(p).length; add(p, k, { by }); if (keysOf(p).length > before) r.added++; else r.skipped++; }
      catch (e) { r.errors.push(`${p}: ${e.message}`); }
    }
  }
  return r;
}
export default { PROVIDERS, envNameFor, providerOfEnv, readDotenv, writeDotenv, splitKeys, idOf, maskKey, validateKey, keysOf, firstKey, list, add, remove, removeAll, setPrimary, noteVerify, setExtra, extrasOf, summary, importMap };
