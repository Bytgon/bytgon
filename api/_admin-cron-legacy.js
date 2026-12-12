// /api/_admin-cron-legacy.js — planificador ANTIGUO (v29…v46.9), solo para despliegues SERVERLESS (Vercel).
// En un servidor con disco (VPS / escritorio) NO se usa: ahí manda el Task Lab 2 (lib/tl-engine.js) y /api/admin-cron
// es una capa de compatibilidad sobre él. Aquí no hay proceso residente posible, así que se conserva el modelo por
// «ticks», con los arreglos imprescindibles de la v202:
//   · registro único de proveedores (lib/ai-providers.js): «bytgon_router» ya no se convierte en «bytgonrouter» ni se
//     queda sin key; entra en las tablas y es el primero del orden automático;
//   · un 200 con ok:false es un FALLO (antes se anotaba como éxito con el error por resumen);
//   · una tarea cortada tras las continuaciones queda como error «incompleta», no como hecha;
//   · reprogramar o reanudar una tarea única ya intentada la vuelve a ejecutar.
// (Cabecera original a continuación.)
//
// /api/admin-cron.js — v29 AUTONOMOUS SCHEDULER
//
// Self-triggering, persistent task scheduler that does NOT depend on Vercel Cron
// (Vercel cron is still wired as a backup safety net in vercel.json, but it's optional).
//
// How autonomy is achieved (3 independent triggers, any one keeps it alive):
//   1. PIGGYBACK: every call to /api/admin-ai fires a fire-and-forget tick after responding.
//      Active users naturally drive the scheduler.
//   2. HEARTBEAT: admin.html, when the "Tareas programadas" tab (or any tab) is open,
//      pings ?action=tick every 30s with the user's auth token. Tab can be left open
//      in the background to act as a permanent driver.
//   3. SELF-CHAIN: at the end of each tick, if there are tasks scheduled within the
//      next 90 seconds, the handler schedules an internal self-fetch (waitUntil-style)
//      so the next tick fires automatically without external triggers, as long as the
//      function pool keeps any handler warm.
//   4. (Optional) Vercel Cron: still installed as a safety net for 1 tick/min.
//
// Dedup: every tick writes `_meta.last_tick_at` into .skills/scheduled.json.
// Concurrent ticks within 25s are no-ops. This is safe because GitHub writes are
// serialized by SHA — losing-race ticks just retry next time.
//
// Storage: .skills/scheduled.json (tasks + _meta) and .skills/scheduled.log.json (last 200 runs)
//
// REST API (all under /api/admin-cron):
//   GET  ?action=tick                 → run tick (auth: cron secret / vercel cron / admin bearer)
//   GET  ?action=list                 → { tasks, meta, log }                (admin bearer)
//   GET  ?action=log                  → { log }                              (admin bearer)
//   POST ?action=create  body:Task    → create or upsert task                (admin bearer)
//   POST ?action=update  body:{id,patch} → patch task fields                 (admin bearer)
//   POST ?action=move    body:{id,run_at} → reschedule once-task             (admin bearer)
//   POST ?action=delete  body:{id}    → remove task                          (admin bearer)
//   POST ?action=pause   body:{id}    → pause                                (admin bearer)
//   POST ?action=resume  body:{id}    → resume                               (admin bearer)
//   POST ?action=run-now body:{id}    → execute on next tick                 (admin bearer)
//
// Required ENV:
//   GITHUB_TOKEN, GITHUB_REPO, GITHUB_BRANCH (optional, default "main")
//   FIREBASE_PROJECT_ID, ADMIN_EMAILS    (for admin bearer auth)
//   CRON_SECRET                          (recommended — used by piggyback + self-chain)
//   ADMIN_AI_DEFAULTS                    (optional JSON: { provider, model, userKeys:{...} })


// v46.9 — Ledger de uso compartido (Provider Nexus)
import { appendUsageEvents as nexusAppendUsage } from './admin-providers.js';
import AIP from '../lib/ai-providers.js';   /* v202 · alias explícitos → id canónico */

/* ═══ v145 · CENTRAL-LOCAL: en el VPS/Desktop este módulo lee y escribe en el ÁRBOL LOCAL.
   Cero llamadas a GitHub aquí — GitHub queda SOLO para el volcado manual de Conexiones.
   En Vercel (env VERCEL) todo sigue como antes. */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import { join as _pjoin, dirname as _pdir } from 'node:path';
const _LROOT = process.env.BYTGON_LOCAL_ROOT || process.cwd();
const IS_LOCAL_TREE = (() => { try {
  if (process.env.VERCEL) return false;
  return process.env.BYTGON_LOCAL_MODE === '1' || !!process.env.BYTGON_LOCAL_ROOT || fs.existsSync(_pjoin(_LROOT, 'server.js'));
} catch { return false; } })();
const _labs = (p) => _pjoin(_LROOT, String(p).replace(/^\/+/, ''));

export const config = { runtime: 'nodejs', maxDuration: 300 };

const SCHED_PATH = '.skills/scheduled.json';
const LOG_PATH   = '.skills/scheduled.log.json';
const TICK_DEDUP_SECONDS = 25;        // skip ticks closer than this
const SELF_CHAIN_HORIZON_SECONDS = 90; // self-trigger if any task is due within this
const MAX_PER_TICK = parseInt(process.env.CRON_MAX_PER_TICK || '4', 10);
const LOG_CAP = 400;
const DEBUG = (req) => process.env.CRON_DEBUG === '1' || req?.query?.debug === '1';
// Vercel Deployment Protection bypass — required when admin-cron calls /api/admin-ai
// on a protected deployment. Set VERCEL_AUTOMATION_BYPASS_SECRET in Vercel project settings
// (Settings -> Deployment Protection -> Protection Bypass for Automation).
const VERCEL_BYPASS = process.env.VERCEL_AUTOMATION_BYPASS_SECRET || '';

/* ============================================================================
 * Firebase admin token verify (mirrors admin-ai.js)
 * ========================================================================== */
let _keysCache = { at: 0, keys: null };
async function getGoogleKeys() {
  const now = Date.now();
  if (_keysCache.keys && now - _keysCache.at < 60 * 60 * 1000) return _keysCache.keys;
  const r = await fetch('https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com');
  if (!r.ok) throw new Error('Cannot fetch Google public keys');
  const keys = await r.json();
  _keysCache = { at: now, keys };
  return keys;
}
function b64urlToBuf(s) {
  s = s.replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  return Buffer.from(s, 'base64');
}
async function verifyFirebaseIdToken(idToken, projectId) {
  const parts = idToken.split('.');
  if (parts.length !== 3) throw new Error('Malformed token');
  const header = JSON.parse(b64urlToBuf(parts[0]).toString('utf8'));
  const payload = JSON.parse(b64urlToBuf(parts[1]).toString('utf8'));
  const sig = b64urlToBuf(parts[2]);
  const keys = await getGoogleKeys();
  const certPem = keys[header.kid];
  if (!certPem) throw new Error('Unknown key id');
  const { createPublicKey, createVerify } = await import('node:crypto');
  const pub = createPublicKey(certPem);
  const v = createVerify('RSA-SHA256');
  v.update(parts[0] + '.' + parts[1]);
  v.end();
  if (!v.verify(pub, sig)) throw new Error('Bad signature');
  const now = Math.floor(Date.now() / 1000);
  if (payload.exp < now) throw new Error('Token expired');
  if (payload.aud !== projectId) throw new Error('Bad audience');
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) throw new Error('Bad issuer');
  return payload;
}

/* ============================================================================
 * GitHub helpers
 * ========================================================================== */
async function ghRequest(path, { method = 'GET', body, token } = {}) {
  const r = await fetch(`https://api.github.com${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Accept': 'application/vnd.github+json',
      'User-Agent': 'bytgon-admin-cron/29',
      'Content-Type': 'application/json'
    },
    body: body ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined
  });
  if (!r.ok) {
    const text = await r.text().catch(() => '');
    const err = new Error(`GitHub ${method} ${path} -> ${r.status} ${text.slice(0, 400)}`);
    err.status = r.status; throw err;
  }
  return r.json();
}
async function ghReadFile(repo, branch, p, token) {
  if (IS_LOCAL_TREE) {
    try { const c = await fsp.readFile(_labs(p), 'utf8'); return { content: c, sha: 'local' }; }
    catch { return { content: '', sha: null, notFound: true }; }
  }
  try {
    const data = await ghRequest(
      `/repos/${repo}/contents/${encodeURIComponent(p).replace(/%2F/g, '/')}?ref=${encodeURIComponent(branch)}`,
      { token }
    );
    /* v123 — BLINDAJE >1MB: la API contents OMITE el content inline para
       archivos grandes → antes devolvíamos '' EN SILENCIO y readSchedule
       veía «0 tareas» (y el claim de exclusividad podría MACHACAR el
       scheduled.json real). Ahora: sin content pero con tamaño → se lee el
       blob COMPLETO por su sha. Con la autocompactación v117 no debería
       llegar a 1MB jamás, pero este corredor ya no puede perder tareas. */
    let content = Buffer.from(data.content || '', 'base64').toString('utf8');
    if (!content && (data.size > 0) && data.sha) {
      const blob = await ghRequest(`/repos/${repo}/git/blobs/${data.sha}`, { token });
      content = Buffer.from(blob.content || '', 'base64').toString('utf8');
    }
    return { content, sha: data.sha };
  } catch (e) { if (e.status === 404) return { content: '', sha: null, notFound: true }; throw e; }
}
async function ghWriteFile(repo, branch, p, content, message, token, expectedSha) {
  if (IS_LOCAL_TREE) {
    const abs = _labs(p);
    await fsp.mkdir(_pdir(abs), { recursive: true });
    await fsp.writeFile(abs, typeof content === 'string' ? content : String(content));
    return { ok: true, local: true, content: { sha: 'local' }, commit: { sha: 'local' } };
  }
  let sha = expectedSha;
  if (sha === undefined) {
    try {
      const cur = await ghRequest(
        `/repos/${repo}/contents/${encodeURIComponent(p).replace(/%2F/g, '/')}?ref=${encodeURIComponent(branch)}`,
        { token }
      );
      sha = cur.sha;
    } catch (e) { if (e.status !== 404) throw e; sha = null; }
  }
  return ghRequest(
    `/repos/${repo}/contents/${encodeURIComponent(p).replace(/%2F/g, '/')}`,
    { method: 'PUT', token, body: { message, branch, sha: sha || undefined, content: Buffer.from(content, 'utf8').toString('base64') } }
  );
}
async function readSchedule(repo, branch, token) {
  const f = await ghReadFile(repo, branch, SCHED_PATH, token);
  if (f.notFound || !f.content) return { tasks: [], meta: { last_tick_at: null }, sha: null };
  try {
    const parsed = JSON.parse(f.content);
    const rawTasks = Array.isArray(parsed) ? parsed
      : (Array.isArray(parsed.tasks) ? parsed.tasks : []);
    const meta = Array.isArray(parsed) ? { last_tick_at: null }
      : (parsed._meta || parsed.meta || { last_tick_at: null });
    // v28 -> v29 migration: lift flat {cron, run_at, interval_seconds} into schedule:{...}
    const tasks = rawTasks.map((t) => migrateTask(t)).filter(Boolean);
    return { tasks, meta, sha: f.sha };
  } catch { return { tasks: [], meta: { last_tick_at: null }, sha: f.sha }; }
}
function migrateTask(t) {
  if (!t || typeof t !== 'object') return null;
  const out = { ...t };
  if (!out.id) out.id = 'task_' + Math.random().toString(36).slice(2, 10);
  if (!out.schedule || typeof out.schedule !== 'object') {
    if (out.cron) out.schedule = { kind: 'cron', cron: out.cron };
    else if (out.interval_seconds) out.schedule = { kind: 'interval', interval_seconds: Number(out.interval_seconds) };
    else if (out.run_at) out.schedule = { kind: 'once', run_at: out.run_at };
    else out.schedule = { kind: 'once', run_at: new Date(Date.now() + 60_000).toISOString() };
  }
  delete out.cron; delete out.interval_seconds; delete out.run_at;
  if (typeof out.enabled !== 'boolean') out.enabled = true;
  if (!out.status) out.status = 'idle';
  if (typeof out.run_count !== 'number') out.run_count = 0;
  return out;
}
async function writeSchedule(repo, branch, token, tasks, meta, message, sha) {
  const body = { _meta: meta, tasks };
  return ghWriteFile(repo, branch, SCHED_PATH, JSON.stringify(body, null, 2), message, token, sha);
}
async function readLog(repo, branch, token) {
  const f = await ghReadFile(repo, branch, LOG_PATH, token);
  if (f.notFound || !f.content) return [];
  try { const j = JSON.parse(f.content); return Array.isArray(j) ? j : []; } catch { return []; }
}
async function ensureLogFile(repo, branch, token) {
  const f = await ghReadFile(repo, branch, LOG_PATH, token);
  if (f.notFound) {
    try { await ghWriteFile(repo, branch, LOG_PATH, '[]', 'init scheduled.log.json', token); } catch {}
  }
}
async function appendLog(repo, branch, token, entries) {
  if (!entries.length) return;
  try {
    const cur = await readLog(repo, branch, token);
    const next = [...entries, ...cur].slice(0, LOG_CAP);
    await ghWriteFile(repo, branch, LOG_PATH, JSON.stringify(next, null, 2), `cron log +${entries.length}`, token);
  } catch (e) { console.warn('appendLog failed', e.message); }
}

/* ============================================================================
 * 5-field UTC cron parser
 * ========================================================================== */
function parseCronField(expr, min, max) {
  if (expr === '*' || expr === '?') return null;
  const out = new Set();
  for (const part of String(expr).split(',')) {
    let step = 1, range = part;
    const m = part.match(/^(.*)\/(\d+)$/);
    if (m) { range = m[1] || '*'; step = parseInt(m[2], 10); }
    let lo, hi;
    if (range === '*' || range === '?') { lo = min; hi = max; }
    else if (range.includes('-')) { const [a, b] = range.split('-'); lo = parseInt(a, 10); hi = parseInt(b, 10); }
    else { lo = hi = parseInt(range, 10); }
    if (Number.isNaN(lo) || Number.isNaN(hi)) throw new Error('Bad cron field: ' + part);
    for (let v = lo; v <= hi; v += step) out.add(v);
  }
  return out;
}
function cronMatches(cronExpr, date) {
  const parts = String(cronExpr).trim().split(/\s+/);
  if (parts.length !== 5) throw new Error('Cron must have 5 fields: ' + cronExpr);
  const [mn, hr, dom, mo, dow] = parts.map((p, i) => parseCronField(p, [0, 0, 1, 1, 0][i], [59, 23, 31, 12, 6][i]));
  if (mn && !mn.has(date.getUTCMinutes())) return false;
  if (hr && !hr.has(date.getUTCHours())) return false;
  if (mo && !mo.has(date.getUTCMonth() + 1)) return false;
  const dRestricted = dom !== null, wRestricted = dow !== null;
  const dOk = !dRestricted || dom.has(date.getUTCDate());
  const wOk = !wRestricted || dow.has(date.getUTCDay());
  if (dRestricted && wRestricted) return dOk || wOk;
  return dOk && wOk;
}
function nextCronAfter(cronExpr, from) {
  const d = new Date(Math.floor(from.getTime() / 60000) * 60000 + 60000);
  for (let i = 0; i < 366 * 24 * 60; i++) {
    if (cronMatches(cronExpr, d)) return d.toISOString();
    d.setUTCMinutes(d.getUTCMinutes() + 1);
  }
  return null;
}

/* ============================================================================
 * Task helpers
 * ========================================================================== */
function computeNextRun(task, after = new Date()) {
  const s = task.schedule || {};
  if (s.kind === 'once') return s.run_at || after.toISOString();
  if (s.kind === 'interval') {
    const sec = Math.max(60, Number(s.interval_seconds || 0));
    return new Date(after.getTime() + sec * 1000).toISOString();
  }
  if (s.kind === 'cron' && s.cron) {
    try { return nextCronAfter(s.cron, after); } catch { return null; }
  }
  return null;
}
function shouldRetire(task) {
  if (task.max_runs && task.run_count >= task.max_runs) return true;
  if (task.until && new Date(task.until).getTime() < Date.now()) return true;
  if (task.schedule?.kind === 'once' && task.run_count >= 1 && !task.last_error) return true;   /* v202 · un intento fallido no «consume» la tarea */
  return false;
}
function normalizeNewTask(input, createdBy) {
  const now = new Date();
  const id = input.id || ('task_' + Math.random().toString(36).slice(2, 10));
  const sched = input.schedule || {};
  if (!['once', 'interval', 'cron'].includes(sched.kind)) {
    throw new Error('schedule.kind must be once|interval|cron');
  }
  if (sched.kind === 'once') {
    if (!sched.run_at) throw new Error('schedule.run_at (ISO) required for kind="once"');
    sched.run_at = new Date(sched.run_at).toISOString();
  } else if (sched.kind === 'interval') {
    sched.interval_seconds = Math.max(60, Number(sched.interval_seconds || 0));
    if (!sched.interval_seconds) throw new Error('schedule.interval_seconds (>=60) required');
  } else if (sched.kind === 'cron') {
    if (!sched.cron) throw new Error('schedule.cron required');
    nextCronAfter(sched.cron, now); // validate
  }
  const max_runs = input.max_runs ? Math.max(1, Number(input.max_runs)) : null;
  const until = input.until ? new Date(input.until).toISOString() : null;
  // Reject dead-on-arrival tasks (until already in the past, etc.) so we don't
  // create rows that the tick will immediately mark enabled:false / status:done.
  if (until && new Date(until).getTime() <= now.getTime()) {
    throw new Error('until is already in the past: ' + until);
  }
  if (sched.kind === 'once' && new Date(sched.run_at).getTime() < now.getTime() - 60_000) {
    // Allow ~1 minute slack; otherwise reject so the task can't be born "done".
    throw new Error('schedule.run_at is in the past: ' + sched.run_at);
  }
  // v29.2 + v29.3: persist provider/model/apiKey/userKeys/timezone on the task itself so
  // scheduled executions DO NOT silently fall back to Lovable (which causes the
  // "401 Lovable" errors when the user actually selected another provider).
  // The UI should send these at create-time copying the current chat state.
  const provider = cleanProviderName(input.provider || input.ai?.provider || input.providerConfig?.provider) || null;
  const model    = input.model || input.ai?.model || input.providerConfig?.model || null;
  const apiKey   = input.apiKey || input.ai?.apiKey || input.providerConfig?.apiKey || null;
  const userKeys = (input.userKeys && typeof input.userKeys === 'object') ? input.userKeys
                 : (input.ai?.userKeys && typeof input.ai.userKeys === 'object') ? input.ai.userKeys
                 : {};
  const timezone = input.timezone || null;
  // v38.2 — Direct social publishing (no AI call when enabled)
  let social_publish = null;
  const spIn = input.social_publish;
  if (spIn && typeof spIn === 'object' && spIn.enabled) {
    const nets = Array.isArray(spIn.networks) ? spIn.networks.filter(n => ['youtube','facebook','instagram','tiktok'].includes(String(n).toLowerCase())) : [];
    if (!nets.length) throw new Error('social_publish.networks requires at least one of: youtube|facebook|instagram|tiktok');
    const mtype = String(spIn.media_type || 'video').toLowerCase();
    if (mtype !== 'text' && !spIn.media_url) throw new Error('social_publish.media_url required (unless media_type="text")');
    social_publish = {
      enabled: true,
      networks: nets.map(s => String(s).toLowerCase()),
      media_type: mtype,
      media_url: spIn.media_url || null,
      title: spIn.title || null,
      caption: spIn.caption || null,
      privacy: spIn.privacy || 'public'
    };
  } else if (spIn && typeof spIn === 'object') {
    social_publish = { enabled: false };
  }
  return {
    id,
    name: String(input.name || '').slice(0, 200) || 'Untitled task',
    prompt: String(input.prompt || ''),
    schedule: sched,
    chain: Array.isArray(input.chain) ? input.chain.filter(s => s && s.prompt) : [],
    max_runs,
    until,
    enabled: input.enabled !== false,
    status: 'idle',
    next_run: computeNextRun({ schedule: sched }, now),
    run_count: 0,
    last_run: null,
    last_result_summary: null,
    last_error: null,
    color: input.color || null,
    provider, model, apiKey, userKeys, timezone,
    social_publish,
    disableLovable: input.disableLovable !== false,
    created_at: now.toISOString(),
    created_by: createdBy,
    updated_at: now.toISOString()
  };
}

/* ============================================================================
 * Task executor — calls /api/admin-ai with cron secret bypass
 * ========================================================================== */
/* === v29.3: NO-LOVABLE provider resolution ================================ */
const NON_LOVABLE_PROVIDER_DEFAULTS = {
  gemini: 'gemini-2.5-flash',
  openrouter: 'deepseek/deepseek-chat-v3.1:free',
  nvidia: 'nvidia/llama-3.1-nemotron-ultra-253b-v1',
  vercelai: 'openai/gpt-5-mini',
  groq: 'llama-3.3-70b-versatile',
  mistral: 'mistral-small-latest',
  together: 'meta-llama/Llama-3.3-70B-Instruct-Turbo-Free',
  deepseek: 'deepseek-chat',
  cerebras: 'llama-3.3-70b',
  sambanova: 'Meta-Llama-3.3-70B-Instruct',
  fireworks: 'accounts/fireworks/models/llama-v3p3-70b-instruct',
  xai: 'grok-2',
  perplexity: 'sonar',
  github: 'openai/gpt-4o-mini',
  hf: 'meta-llama/Llama-3.3-70B-Instruct',
  huggingface: 'meta-llama/Llama-3.3-70B-Instruct',
  custom: null,
  bytgon_router: null,   /* v202 · el modelo del Router lo elige la tarea o el registro (no hay uno fijo que no caduque) */
  openai: 'gpt-4o-mini',
  anthropic: 'claude-sonnet-4-5-20250929'
};
const PROVIDER_KEY_ALIASES = {
  bytgon_router: ['bytgon_router', 'bytgon_router_key', 'bytgon_router_api_key', 'BYTGON_ROUTER_API_KEY'],   /* v202 */
  gemini: ['gemini', 'google_api_key', 'GOOGLE_API_KEY', 'gemini_api_key', 'GEMINI_API_KEY'],
  openrouter: ['openrouter', 'openrouter_api_key', 'OPENROUTER_API_KEY'],
  nvidia: ['nvidia', 'nvidia_api_key', 'NVIDIA_API_KEY'],
  vercelai: ['vercelai', 'vercel_ai', 'vercelai_api_key', 'VERCELAI_API_KEY', 'VERCEL_AI_API_KEY', 'AI_GATEWAY_API_KEY', 'VERCEL_AI_GATEWAY_API_KEY'],
  groq: ['groq', 'groq_api_key', 'GROQ_API_KEY'],
  openai: ['openai', 'openai_api_key', 'OPENAI_API_KEY'],
  anthropic: ['anthropic', 'claude', 'anthropic_api_key', 'ANTHROPIC_API_KEY'],
  mistral: ['mistral', 'mistral_api_key', 'MISTRAL_API_KEY'],
  together: ['together', 'together_api_key', 'TOGETHER_API_KEY'],
  deepseek: ['deepseek', 'deepseek_api_key', 'DEEPSEEK_API_KEY'],
  cerebras: ['cerebras', 'cerebras_api_key', 'CEREBRAS_API_KEY'],
  sambanova: ['sambanova', 'sambanova_api_key', 'SAMBANOVA_API_KEY'],
  fireworks: ['fireworks', 'fireworks_api_key', 'FIREWORKS_API_KEY'],
  xai: ['xai', 'xai_api_key', 'XAI_API_KEY'],
  perplexity: ['perplexity', 'perplexity_api_key', 'PERPLEXITY_API_KEY'],
  github: ['github', 'github_token', 'GITHUB_TOKEN', 'github_api_key', 'GITHUB_API_KEY'],
  hf: ['hf', 'huggingface', 'huggingface_api_key', 'HUGGINGFACE_API_KEY', 'hf_token', 'HF_TOKEN'],
  huggingface: ['hf', 'huggingface', 'huggingface_api_key', 'HUGGINGFACE_API_KEY', 'hf_token', 'HF_TOKEN'],
  custom: ['custom', 'custom_api_key', 'CUSTOM_API_KEY']
};
function cleanProviderName(provider) {
  /* v202 · antes se «aplastaba» el nombre (bytgon_router → bytgonrouter) y después se buscaba la key con ese nombre mutilado */
  return AIP.canonical(provider);
}
function pickKeyFromMap(map, provider) {
  if (!map || !provider) return null;
  const aliases = PROVIDER_KEY_ALIASES[provider] || [provider, provider + '_api_key', provider.toUpperCase() + '_API_KEY'];
  for (const a of aliases) {
    const v = map[a];
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return null;
}
function pickKeyFromEnv(provider) {
  if (!provider) return null;
  const aliases = PROVIDER_KEY_ALIASES[provider] || [provider.toUpperCase() + '_API_KEY'];
  for (const a of aliases) {
    const v = process.env[a] || process.env[String(a).toUpperCase()];
    if (v) return v;
  }
  return null;
}
function defaultsFromEnv() {
  // v29.3 — Server-side fallback NEVER returns Lovable. Used when a legacy task
  // (pre-per-task-provider) is executed and has no stored provider.
  try {
    if (process.env.ADMIN_AI_DEFAULTS) {
      const cfg = JSON.parse(process.env.ADMIN_AI_DEFAULTS);
      const provider = cleanProviderName(cfg.provider);
      if (provider) {
        const userKeys = cfg.userKeys && typeof cfg.userKeys === 'object' ? cfg.userKeys : {};
        const apiKey = cfg.apiKey || pickKeyFromMap(userKeys, provider) || pickKeyFromEnv(provider);
        return { provider, model: cfg.model || NON_LOVABLE_PROVIDER_DEFAULTS[provider], apiKey, userKeys };
      }
    }
  } catch {}
  const envOrder = ['bytgon_router', 'gemini', 'openrouter', 'nvidia', 'vercelai', 'groq', 'openai', 'anthropic', 'mistral', 'together', 'deepseek', 'cerebras', 'sambanova', 'fireworks', 'xai', 'perplexity', 'github', 'hf'];
  for (const provider of envOrder) {
    const apiKey = pickKeyFromEnv(provider);
    if (apiKey) return { provider, model: NON_LOVABLE_PROVIDER_DEFAULTS[provider], apiKey, userKeys: { [provider]: apiKey } };
  }
  return null;
}
function resolveTaskAIConfig(task) {
  const raw = task?.ai || task?.providerConfig || task?.agent || task || {};
  const taskKeys = { ...(task?.userKeys || {}), ...(raw.userKeys || {}) };
  let provider = cleanProviderName(raw.provider || task?.provider);
  if (!provider) {
    for (const p of Object.keys(PROVIDER_KEY_ALIASES)) {
      if (pickKeyFromMap(taskKeys, p) || pickKeyFromEnv(p)) { provider = p; break; }
    }
  }
  const envCfg = defaultsFromEnv();
  if (!provider && envCfg?.provider) provider = envCfg.provider;
  if (!provider) throw new Error('No hay proveedor AI no-Lovable configurado para esta tarea. Guarda la tarea desde el agente con Gemini/OpenRouter/NVIDIA/Vercel AI seleccionado o configura GEMINI_API_KEY, OPENROUTER_API_KEY, NVIDIA_API_KEY o VERCELAI_API_KEY en Vercel.');
  const apiKey = raw.apiKey || task?.apiKey || pickKeyFromMap(taskKeys, provider) || pickKeyFromEnv(provider) || (envCfg?.provider === provider ? envCfg.apiKey : null);
  if (!apiKey) throw new Error(`Falta API key para ${provider}. Configúrala en la tarea o como variable de Vercel.`);
  const userKeys = { ...(envCfg?.userKeys || {}), ...taskKeys, [provider]: apiKey };
  delete userKeys.lovable; delete userKeys.lovable_api_key; delete userKeys.LOVABLE_API_KEY;
  for (const a of (PROVIDER_KEY_ALIASES[provider] || [])) userKeys[a] = userKeys[a] || apiKey;
  return { provider, model: raw.model || task?.model || (envCfg?.provider === provider ? envCfg.model : null) || NON_LOVABLE_PROVIDER_DEFAULTS[provider], apiKey, userKeys };
}
/* ============================================================================
 * v38.2 — Direct social-publish executor (no AI hop).
 * Calls /api/social-publish for each selected network, aggregates results into
 * a single short summary. A failure on one network does NOT abort the others.
 * ========================================================================== */
async function runSocialPublishTask(task, req) {
  const sp = task.social_publish || {};
  const url = baseUrl(req) + '/api/social-publish';
  const targetUrl = VERCEL_BYPASS ? url + (url.includes('?')?'&':'?') + 'x-vercel-protection-bypass=' + encodeURIComponent(VERCEL_BYPASS) : url;
  const headers = {
    'Content-Type': 'application/json',
    'x-cron-secret': process.env.CRON_SECRET || '',
    'User-Agent': 'bytgon-admin-cron/38.2'
  };
  if (VERCEL_BYPASS) headers['x-vercel-protection-bypass'] = VERCEL_BYPASS;
  const out = [];
  for (const net of sp.networks) {
    const body = {
      network: net,
      media_url: sp.media_url || undefined,
      media_type: sp.media_type || 'video',
      title: sp.title || undefined,
      caption: sp.caption || undefined,
      privacy: sp.privacy || (net === 'tiktok' ? 'SELF_ONLY' : 'public')
    };
    try {
      const r = await fetch(targetUrl, { method:'POST', headers, body: JSON.stringify(body) });
      const txt = await r.text();
      let j; try { j = JSON.parse(txt); } catch { j = { raw: txt }; }
      if (!r.ok || j.ok === false) {
        out.push(`✗ ${net}: ${(j.error || txt || r.status).toString().slice(0,180)}`);
      } else {
        out.push(`✓ ${net}: ${j.url || j.id || 'ok'}`);
      }
    } catch (e) {
      out.push(`✗ ${net}: ${String(e.message||e).slice(0,180)}`);
    }
  }
  const summary = `[social-publish] ${sp.media_type||'video'}\n` + out.join('\n');
  if (out.every(l => l.startsWith('✗'))) throw new Error(summary);
  return summary.slice(0, 4000);
}
function baseUrl(req) {
  const fromEnv = process.env.PUBLIC_URL || (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : '');
  if (fromEnv) return fromEnv.replace(/\/+$/, '');
  const host = req?.headers?.host;
  const proto = (req?.headers?.['x-forwarded-proto']) || 'https';
  return host ? `${proto}://${host}` : '';
}
async function runOneTask(task, req) {
  // v38.2 — Direct social publishing branch (no AI call).
  if (task.social_publish && task.social_publish.enabled && Array.isArray(task.social_publish.networks) && task.social_publish.networks.length) {
    return await runSocialPublishTask(task, req);
  }
  const url = baseUrl(req) + '/api/admin-ai';
  // v29.3 — Per-task provider/model/apiKey/userKeys win over env defaults so the
  // scheduler executes with the EXACT provider the user picked when creating
  // the task. NEVER falls back to Lovable. Throws a clear error if no key.
  const cfg = resolveTaskAIConfig(task);
  const sys = {
    role: 'system',
    content:
      'You are running as a SCHEDULED TASK executed by the internal scheduler tick. ' +
      'Be concise and decisive, finish in as few tool calls as possible. ' +
      'If the user asked for a recurring report/email/post, COMPLETE it now without asking for confirmation. ' +
      'When done, output a short SUMMARY (max 800 chars) of what you accomplished. ' +
      `Task name: "${task.name}". Run #${(task.run_count || 0) + 1}.` +
      (task.timezone ? ` User timezone: ${task.timezone}.` : '')
  };
  const userMsg = {
    role: 'user',
    content: task.chain_prev_result
      ? `Resultado del paso anterior de esta cadena:\n"""\n${task.chain_prev_result}\n"""\n\nAhora ejecuta:\n${task.prompt}`
      : task.prompt
  };

  // v46.8 — steps del agente → mensajes reanudables (emparejando tool_calls
  // con resultados y sintetizando {interrupted:true} para los pendientes),
  // para que las tareas programadas largas CONTINÚEN en vez de quedarse a medias.
  const stepsToMessages = (steps) => {
    const out = [];
    let pending = new Map();
    const flush = () => {
      for (const [id, nm] of pending) out.push({ role:'tool', tool_call_id:id, name:nm||'tool', content: JSON.stringify({ interrupted:true, note:'Sin resultado en el turno anterior: reintenta esta llamada si sigue pendiente.' }) });
      pending = new Map();
    };
    for (const st of (steps || [])) {
      if (st.type === 'assistant') {
        flush();
        const tcs = (st.toolCalls || []).map(t => ({ id:t.id, name:t.name, args:t.args, ...(t.thoughtSignature?{thoughtSignature:t.thoughtSignature}:{}), ...(t.extra_content?{extra_content:t.extra_content}:{}) }));
        out.push({ role:'assistant', content: st.text || '', ...(tcs.length ? { tool_calls: tcs } : {}) });
        for (const t of tcs) if (t.id) pending.set(t.id, t.name);
      } else if (st.type === 'tool_result') {
        if (st.toolCallId && pending.has(st.toolCallId)) {
          pending.delete(st.toolCallId);
          let c; try { c = typeof st.result === 'string' ? st.result : JSON.stringify(st.result || {}); } catch { c = '{}'; }
          if (c.length > 6000) c = c.slice(0, 6000) + '…[recortado]';
          out.push({ role:'tool', tool_call_id: st.toolCallId, name: st.name, content: c });
        }
      }
    }
    flush();
    return out;
  };

  const headers = {
    'Content-Type': 'application/json',
    'x-cron-secret': process.env.CRON_SECRET || '',
    'x-cron-task-id': task.id || '',
    'x-no-piggyback': '1',
    'User-Agent': 'bytgon-admin-cron/46.8'
  };
  if (VERCEL_BYPASS) headers['x-vercel-protection-bypass'] = VERCEL_BYPASS;
  const targetUrl = VERCEL_BYPASS
    ? url + (url.includes('?') ? '&' : '?') + 'x-vercel-protection-bypass=' + encodeURIComponent(VERCEL_BYPASS)
    : url;

  let messages = [sys, userMsg];
  let parsed = null;
  let rounds = 0;
  const MAX_CONT_ROUNDS = 2; // 1 turno + hasta 2 continuaciones automáticas
  while (true) {
    const payload = {
      provider: cfg.provider,
      model: cfg.model,
      apiKey: cfg.apiKey,
      userKeys: cfg.userKeys || {},
      disableLovable: true,
      maxSteps: 24,
      messages,
      _cron: { taskId: task.id, taskName: task.name, runCount: (task.run_count || 0) + 1, contRound: rounds }
    };
    const r = await fetch(targetUrl, { method: 'POST', headers, body: JSON.stringify(payload) });
    const text = await r.text();
    try { parsed = JSON.parse(text); } catch { parsed = { raw: text }; }
    if (!r.ok) throw new Error(`admin-ai ${r.status} [provider=${cfg.provider}]: ${text.slice(0, 600)}`);
    /* v202 · un 200 con ok:false NO es un éxito: el agente devolvió un error del proveedor (cuota, key, modelo…) */
    if (parsed && parsed.ok === false && !parsed.stopped) throw new Error(`[${parsed.error_kind || parsed.stopped_reason || 'error'}] ${String(parsed.finalText || parsed.error || 'el agente no pudo completar la tarea').slice(0, 600)}`);
    // v46.9 — Persistir el gasto de esta ronda en el ledger (mejor esfuerzo).
    try { if (Array.isArray(parsed?.usage_events) && parsed.usage_events.length) await nexusAppendUsage(parsed.usage_events.map(ev => ({ ...ev, src: 'cron' }))); } catch (e) { console.warn('usage append failed', e.message); }
    const needsCont = parsed && parsed.ok !== false && (parsed.truncated === true || parsed.stopped_reason === 'iteration_limit' || parsed.stopped_reason === 'time_limit');
    if (!needsCont || rounds >= MAX_CONT_ROUNDS) break;
    rounds++;
    messages = [
      sys, userMsg,
      ...stepsToMessages(parsed.steps),
      { role:'user', content:'Continúa exactamente donde te quedaste: revisa el log de herramientas anterior, identifica el último paso completado y sigue desde el siguiente SIN repetir pasos ya confirmados. Cuando termines, emite el SUMMARY final.' }
    ];
  }
  let summary = '';
  if (parsed?.finalText) summary = String(parsed.finalText);
  else if (parsed?.message?.content) summary = String(parsed.message.content);
  else if (parsed?.reply) summary = String(parsed.reply);
  else if (Array.isArray(parsed?.messages)) {
    const last = parsed.messages.filter(m => m.role === 'assistant').pop();
    if (last?.content) summary = typeof last.content === 'string' ? last.content : JSON.stringify(last.content);
  }
  if (rounds) summary = `[auto-continuada x${rounds}] ` + summary;
  /* v202 · sigue cortada tras las continuaciones: es un trabajo INCOMPLETO, no un éxito */
  if (parsed && parsed.truncated === true) throw new Error('[incompleta] La tarea no terminó tras las continuaciones automáticas. Último avance: ' + summary.slice(0, 500));
  return summary.slice(0, 4000) || '(sin texto final)';
}

/* ============================================================================
 * Self-chain: fire-and-forget self-fetch when a task is due within ~90s.
 * Vercel's runtime keeps the response-stream open until the parent returns; we
 * intentionally do NOT await this so it acts as a background trigger.
 * ========================================================================== */
function scheduleSelfChain(req, delayMs) {
  let url = baseUrl(req) + '/api/admin-cron?action=tick&src=self-chain';
  const secret = process.env.CRON_SECRET || '';
  const headers = { 'x-cron-secret': secret, 'User-Agent': 'bytgon-self-chain/29' };
  if (VERCEL_BYPASS) {
    url += '&x-vercel-protection-bypass=' + encodeURIComponent(VERCEL_BYPASS);
    headers['x-vercel-protection-bypass'] = VERCEL_BYPASS;
  }
  setTimeout(() => {
    fetch(url, { method: 'GET', headers }).catch(() => {});
  }, Math.max(1000, Math.min(120000, delayMs))).unref?.();
}

/* ============================================================================
 * Tick — the core scheduler step
 * ========================================================================== */
async function doTick(req, opts = {}) {
  const ghToken = process.env.GITHUB_TOKEN;
  const repo = process.env.GITHUB_REPO;
  const branch = process.env.GITHUB_BRANCH || 'main';
  if (!ghToken || !repo) throw new Error('Missing GITHUB_TOKEN/GITHUB_REPO');

  const now = new Date();
  const state = await readSchedule(repo, branch, ghToken);
  const tasks = state.tasks;
  const meta = state.meta || {};

  // Dedup against rapid-fire concurrent triggers.
  // v29.2: dedup window respects opts.minGapSeconds (from heartbeat config) so
  // background ticks coalesce. Self-chain / manual / run-now bypass with opts.force.
  const minGap = Number(opts.minGapSeconds || TICK_DEDUP_SECONDS);
  const lastTick = meta.last_tick_at ? new Date(meta.last_tick_at).getTime() : 0;
  if (!opts.force && lastTick && (now.getTime() - lastTick) < minGap * 1000) {
    return { ok: true, skipped: 'dedup', last_tick_at: meta.last_tick_at, now: now.toISOString(), min_gap: minGap };
  }

  // v29.2 — SNAPSHOT for dirty detection. We only persist scheduled.json (which
  // triggers a Vercel rebuild on every commit!) when tasks ACTUALLY changed.
  // Pure heartbeat ticks with no due tasks now produce ZERO git writes.
  const snapshotBefore = JSON.stringify(tasks);

  // Ensure log file exists (so the UI never gets a 404 on first deploy).
  // This is a one-shot — ghReadFile is cached server-side after the first hit.
  await ensureLogFile(repo, branch, ghToken);


  // Determine due tasks + initialize next_run for newly-created ones
  const due = [];
  const debugRows = [];
  const dbg = DEBUG(req);
  // Hard cap on how long a task can stay "running" before we consider it stuck
  // and allow re-pickup. Must be >= max function duration (300s) + grace.
  const RUNNING_TTL_MS = 8 * 60_000; // 8 minutes
  for (const t of tasks) {
    if (!t) continue;
    if (t.enabled === false) { if (dbg) debugRows.push({ id: t.id, skip: 'disabled' }); continue; }
    if (t.status === 'paused') { if (dbg) debugRows.push({ id: t.id, skip: 'paused' }); continue; }
    // v31.1 — CRITICAL: skip tasks already marked running unless they're clearly stuck.
    // This is the root cause of duplicate executions: when a tick locked + pre-marked
    // a task as 'running' but its final persist failed (SHA race / timeout / 5xx),
    // the next tick re-picked the same task. Now we only re-pick if the running
    // marker is older than RUNNING_TTL_MS (task crashed/timed out).
    if (t.status === 'running') {
      const stamp = t.updated_at ? new Date(t.updated_at).getTime() : 0;
      const age = now.getTime() - stamp;
      if (!stamp || age < RUNNING_TTL_MS) {
        if (dbg) debugRows.push({ id: t.id, skip: 'running', age_ms: age });
        continue;
      }
      if (dbg) debugRows.push({ id: t.id, requeue: 'running-stale', age_ms: age });
    }
    if (shouldRetire(t)) {
      // Tarea expirada por until/max_runs: marcar terminada y limpiar next_run
      // (de lo contrario la UI seguiría dibujando ocurrencias futuras "fantasma").
      const reason = (t.max_runs && t.run_count >= t.max_runs) ? 'max_runs'
        : (t.until && new Date(t.until).getTime() < Date.now()) ? 'until'
        : 'once-completed';
      t.enabled = false;
      t.status = (reason === 'until' && (t.run_count || 0) === 0) ? 'expired' : 'done';
      t.next_run = null;
      if (dbg) debugRows.push({ id: t.id, retire: reason });
      continue;
    }
    if (!t.next_run) {
      const s = t.schedule || {};
      if (s.kind === 'once' && s.run_at) t.next_run = s.run_at;
      else if (s.kind === 'interval') t.next_run = new Date(now.getTime() + Math.max(60, Number(s.interval_seconds || 60)) * 1000).toISOString();
      else if (s.kind === 'cron' && s.cron) { try { t.next_run = nextCronAfter(s.cron, now); } catch {} }
    }
    if (t.next_run && new Date(t.next_run).getTime() <= now.getTime()) {
      due.push(t);
      if (dbg) debugRows.push({ id: t.id, due_at: t.next_run });
    } else if (dbg) {
      debugRows.push({ id: t.id, waiting_until: t.next_run });
    }
  }
  const toRun = due.slice(0, MAX_PER_TICK);

  // v30 — ATOMIC SHA LOCK
  // Prior to executing ANY task, claim exclusivity by writing scheduled.json
  // with a tick_lock + the tasks pre-marked as `running`, using the SHA we
  // read. GitHub's PUT-by-sha guarantees that only one concurrent tick wins;
  // the rest get 409/422 and exit cleanly without executing.
  // This eliminates the race where heartbeat + manual + self-chain all read
  // the same JSON, all see run_count=0, and all execute the same task.
  let lockedSha = state.sha;
  if (toRun.length > 0) {
    const existingLock = meta.tick_lock;
    if (existingLock && existingLock.expires_at && new Date(existingLock.expires_at).getTime() > now.getTime()) {
      // Active lock owned by another tick — abort cleanly.
      return {
        ok: true, skipped: 'locked',
        lock_owner: existingLock.uuid, lock_expires_at: existingLock.expires_at,
        now: now.toISOString()
      };
    }
    const lockUuid = (globalThis.crypto?.randomUUID?.() || ('lock_' + Math.random().toString(36).slice(2) + Date.now().toString(36)));
    const lockMeta = {
      ...meta,
      tick_lock: {
        uuid: lockUuid,
        at: now.toISOString(),
        expires_at: new Date(now.getTime() + 8 * 60_000).toISOString(), // v31.1: match RUNNING_TTL_MS
        src: opts.src || 'tick',
        claimed_task_ids: toRun.map(t => t.id)
      },
      last_tick_at: now.toISOString(),
      last_tick_src: opts.src || 'tick'
    };
    // Pre-mark claimed tasks as running so any tick that DOES win a later race
    // sees them as in-flight and won't double-execute.
    for (const t of toRun) {
      t.status = 'running';
      t.lock_owner = lockUuid;
      t.updated_at = now.toISOString();
    }
    try {
      const writeResp = await writeSchedule(repo, branch, ghToken, tasks, lockMeta,
        `cron lock: claim ${toRun.length} task(s) [${lockUuid.slice(0,8)}] src=${opts.src||'tick'}`,
        state.sha);
      lockedSha = writeResp?.content?.sha || null;
      Object.assign(meta, lockMeta);
    } catch (e) {
      if (e.status === 409 || e.status === 422) {
        return { ok: true, skipped: 'lock-lost', reason: 'sha-conflict', now: now.toISOString() };
      }
      throw e;
    }
  }

  const ranLog = [];
  for (const task of toRun) {
    let summary = '', error = null;
    try { summary = await runOneTask(task, req); }
    catch (e) { error = String(e?.message || e); }
    task.run_count = (task.run_count || 0) + 1;
    task.last_run = now.toISOString();
    delete task.lock_owner;
    if (error) {
      task.last_error = error; task.status = 'error';
      if (task.schedule?.kind === 'once') task.enabled = false;
    } else {
      task.last_error = null; task.last_result_summary = summary; task.status = 'idle';
    }
    // Chain handling
    if (!error && Array.isArray(task.chain) && task.chain.length > 0 && !task.parent_id) {
      const [head, ...rest] = task.chain;
      const delay = Math.max(0, Number(head.delay_seconds || 0));
      tasks.push({
        id: 'task_' + Math.random().toString(36).slice(2, 10),
        name: `${task.name} → step ${(task.chain_step || 0) + 1}`,
        prompt: head.prompt,
        schedule: { kind: 'once', run_at: new Date(now.getTime() + delay * 1000).toISOString() },
        chain: rest, enabled: true, status: 'idle',
        provider: task.provider || null, model: task.model || null, apiKey: task.apiKey || null,
        userKeys: task.userKeys && typeof task.userKeys === 'object' ? task.userKeys : {},
        timezone: task.timezone || null, disableLovable: true,
        next_run: new Date(now.getTime() + delay * 1000).toISOString(),
        run_count: 0, created_at: now.toISOString(), created_by: 'cron@chain',
        parent_id: task.id, chain_step: (task.chain_step || 0) + 1,
        chain_prev_result: summary
      });
    }
    if (!shouldRetire(task) && task.enabled !== false) {
      const nxt = computeNextRun(task, now);
      if (nxt) task.next_run = nxt;
      else if (task.schedule?.kind === 'once') { task.enabled = false; task.next_run = null; }
    } else {
      task.enabled = false;
      task.next_run = null;
      if (!error) task.status = 'done';
    }
    ranLog.push({
      id: task.id, name: task.name, at: now.toISOString(),
      ok: !error, error, summary: summary?.slice(0, 300) || null,
      next_run: task.next_run || null, run_count: task.run_count,
      src: opts.src || 'tick'
    });
  }

  // v29.2 — Persist ONLY when tasks actually changed (or a real run happened).
  // v30 — When we held a lock, ALWAYS persist (to clear it) using the locked sha.
  const snapshotAfter = JSON.stringify(tasks);
  const tasksDirty = snapshotAfter !== snapshotBefore;
  const shouldPersistTasks = tasksDirty || toRun.length > 0;

  if (shouldPersistTasks) {
    meta.last_tick_at = now.toISOString();
    meta.last_tick_src = opts.src || 'tick';
    meta.last_ran_count = toRun.length;
    meta.last_tick_total_tasks = tasks.length;
    meta.last_tick_due = due.length;
    if (dbg) meta.last_tick_debug = debugRows;
    delete meta.tick_lock; // release lock
    // v31.1 — CRITICAL: persisting run_count/status MUST succeed, otherwise the
    // next tick will see run_count=0 and re-execute the same task (the original
    // duplicate-execution bug). On SHA conflict, refetch and retry up to 3x.
    let persistShaCandidate = lockedSha !== undefined ? lockedSha : state.sha;
    let persisted = false;
    for (let attempt = 0; attempt < 3 && !persisted; attempt++) {
      try {
        await writeSchedule(repo, branch, ghToken, tasks, meta,
          `cron tick: ran ${toRun.length} (src=${meta.last_tick_src})${attempt ? ` retry${attempt}` : ''}`,
          persistShaCandidate);
        persisted = true;
      } catch (e) {
        if (e.status !== 409 && e.status !== 422) throw e;
        // Refetch the head SHA and try again so completed run_count is not lost.
        try {
          const fresh = await readSchedule(repo, branch, ghToken);
          persistShaCandidate = fresh.sha;
          // Merge: keep our updated tasks (we executed them), but preserve any
          // new tasks the user may have added concurrently.
          const ourIds = new Set(tasks.map(t => t?.id).filter(Boolean));
          for (const ft of fresh.tasks || []) {
            if (ft && !ourIds.has(ft.id)) tasks.push(ft);
          }
        } catch (_) { break; }
      }
    }
    if (!persisted) {
      // Last-resort: log the loss so the operator notices instead of silently
      // letting the task re-execute next tick.
      try { await appendLog(repo, branch, ghToken, [{
        id: '_persist_lost', name: '(persist failed)', at: now.toISOString(), ok: false,
        error: 'Could not persist tick results after retries — possible duplicate risk',
        summary: `ran=${toRun.length} ids=${toRun.map(t=>t.id).join(',')}`,
        next_run: null, run_count: 0, src: meta.last_tick_src
      }]); } catch(_) {}
    }
  } else {
    // Idle tick: just remember "we ran" in memory for the response, but DO NOT
    // commit. UI will see fresh last_tick_at the next time a real change occurs.
    meta.last_tick_at = now.toISOString();
    meta.last_tick_src = opts.src || 'tick';
    meta.last_idle_ticks = (meta.last_idle_ticks || 0) + 1;
  }
  // Logs: only append when we actually ran a task. Debug mode keeps verbose logs.
  if (ranLog.length) await appendLog(repo, branch, ghToken, ranLog);
  else if (dbg) await appendLog(repo, branch, ghToken, [{
    id: '_tick', name: '(tick debug)', at: now.toISOString(), ok: true,
    error: null, summary: `due=${due.length} ran=0 total=${tasks.length} persisted=${shouldPersistTasks}`,
    next_run: null, run_count: 0, src: meta.last_tick_src, debug: debugRows
  }]);


  // SELF-CHAIN: keep ticks flowing without external triggers when work is imminent.
  let nextDueSoon = null;
  for (const t of tasks) {
    if (!t || t.enabled === false || t.status === 'paused' || !t.next_run) continue;
    const ms = new Date(t.next_run).getTime() - now.getTime();
    if (ms <= SELF_CHAIN_HORIZON_SECONDS * 1000 && (nextDueSoon === null || ms < nextDueSoon)) {
      nextDueSoon = ms;
    }
  }
  if (nextDueSoon !== null && opts.src !== 'self-chain-disabled') {
    // Wait until just past the next task's deadline (min 5s to avoid hammering).
    scheduleSelfChain(req, Math.max(5000, nextDueSoon + 1500));
  }

  return {
    ok: true, now: now.toISOString(),
    total_tasks: tasks.length, due: due.length, ran: toRun.length,
    self_chain_in_ms: nextDueSoon, results: ranLog
  };
}

/* ============================================================================
 * Auth helpers
 * ========================================================================== */
async function authAdmin(req) {
  const projectId = process.env.FIREBASE_PROJECT_ID;
  const allowed = (process.env.ADMIN_EMAILS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
  if (!projectId || !allowed.length) throw new Error('Server not configured (FIREBASE_PROJECT_ID / ADMIN_EMAILS)');
  const authH = req.headers.authorization || '';
  const m = authH.match(/^Bearer\s+(.+)$/i);
  if (!m) { const e = new Error('Missing bearer token'); e.status = 401; throw e; }
  const claims = await verifyFirebaseIdToken(m[1], projectId);
  const email = (claims.email || '').toLowerCase();
  if (!claims.email_verified || !allowed.includes(email)) {
    const e = new Error('Not allowed: ' + email); e.status = 403; throw e;
  }
  return { email, claims };
}
function isAuthorizedTick(req) {
  const cs = process.env.CRON_SECRET || '';
  const got = req.headers['x-cron-secret']
    || (req.headers.authorization || '').replace(/^Bearer\s+/i, '')
    || req.query?.s || '';
  if (cs && got === cs) return true;
  if (process.env.VERCEL && (req.headers['x-vercel-cron'] || req.headers['x-vercel-signature'])) return true;   /* v202 · fuera de Vercel cualquiera podía enviar esa cabecera */
  return false;
}

/* ============================================================================
 * Body parser
 * ========================================================================== */
async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  try {
    const chunks = []; for await (const c of req) chunks.push(c);
    const s = Buffer.concat(chunks).toString('utf8');
    return s ? JSON.parse(s) : {};
  } catch { return {}; }
}

/* ============================================================================
 * Handler
 * ========================================================================== */
export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'authorization,content-type,x-cron-secret');
    return res.status(204).end();
  }

  const action = (req.query?.action || '').toString().toLowerCase() || (req.method === 'GET' ? 'tick' : '');
  const ghToken = process.env.GITHUB_TOKEN;
  const repo = process.env.GITHUB_REPO;
  const branch = process.env.GITHUB_BRANCH || 'main';
  if (!ghToken || !repo) return res.status(500).json({ error: 'Missing GITHUB_TOKEN/GITHUB_REPO' });

  try {
    // ---------------- TICK ----------------
    if (action === 'tick' || action === '') {
      // Auth: cron-secret OR vercel cron OR admin bearer
      let authed = isAuthorizedTick(req);
      if (!authed) {
        try { await authAdmin(req); authed = true; }
        catch { /* fall through to 401 */ }
      }
      if (!authed) return res.status(401).json({ error: 'Unauthorized tick' });
      const src = req.query?.src || (req.headers['x-vercel-cron'] ? 'vercel-cron' : 'manual');
      const out = await doTick(req, { src });
      return res.status(200).json(out);
    }

    // All remaining actions require admin auth
    let actor;
    try { actor = await authAdmin(req); }
    catch (e) { return res.status(e.status || 401).json({ error: e.message }); }

    if (action === 'list') {
      const state = await readSchedule(repo, branch, ghToken);
      const log = await readLog(repo, branch, ghToken);
      return res.status(200).json({ ok: true, tasks: state.tasks, meta: state.meta, log });
    }
    if (action === 'log') {
      const log = await readLog(repo, branch, ghToken);
      return res.status(200).json({ ok: true, log });
    }

    if (req.method !== 'POST') return res.status(405).json({ error: 'POST required for ' + action });
    const body = await readBody(req);
    const state = await readSchedule(repo, branch, ghToken);
    const tasks = state.tasks;
    const meta = state.meta || {};
    const findIdx = (id) => tasks.findIndex(t => t.id === id);
    const now = new Date();

    if (action === 'create') {
      const task = normalizeNewTask(body, actor.email);
      // Upsert by id, or replace by exact name if no id supplied (matches schedule_task tool semantics)
      let idx = findIdx(task.id);
      if (idx < 0 && body.upsert_by_name !== false) idx = tasks.findIndex(t => t.name === task.name);
      if (idx >= 0) {
        // On upsert, schedule / limits typically change — reset run_count and
        // last_run so until/max_runs are honored against the new definition.
        const prev = tasks[idx];
        task.created_at = prev.created_at || task.created_at;
        task.id = prev.id;
        task.run_count = 0;
        task.last_run = null;
        task.last_error = null;
        task.last_result_summary = null;
        task.status = 'idle';
        tasks[idx] = task;
      } else tasks.push(task);
      await writeSchedule(repo, branch, ghToken, tasks, meta, `panel: create task ${task.name}`, state.sha);
      return res.status(200).json({ ok: true, task });
    }

    if (action === 'update') {
      const idx = findIdx(body.id);
      if (idx < 0) return res.status(404).json({ error: 'Task not found' });
      const cur = tasks[idx];
      const patch = body.patch || {};
      const next = { ...cur };
      let scheduleChanged = false;
      let limitsChanged = false;
      for (const k of ['name', 'prompt', 'enabled', 'max_runs', 'until', 'chain', 'color', 'provider', 'model', 'apiKey', 'userKeys', 'timezone', 'disableLovable', 'social_publish']) {
        if (k in patch) {
          if ((k === 'max_runs' || k === 'until') && patch[k] !== cur[k]) limitsChanged = true;
          next[k] = patch[k];
        }
      }
      if (patch.schedule) {
        // Validate via normalizeNewTask (also rejects past until/run_at)
        const tmp = normalizeNewTask({ ...next, schedule: patch.schedule }, cur.created_by || actor.email);
        next.schedule = tmp.schedule;
        scheduleChanged = true;
      }
      // Re-enabling a previously disabled/done task counts as a reset.
      const reEnabled = patch.enabled === true && cur.enabled === false;
      if (scheduleChanged || reEnabled) {
        // Reset run history so until/max_runs are evaluated from a clean slate.
        next.run_count = 0;
        next.last_run = null;
        next.last_error = null;
        next.last_result_summary = null;
        next.status = 'idle';
      }
      // Recalculate next_run whenever schedule/limits/enabled changed.
      if (scheduleChanged || reEnabled || limitsChanged) {
        next.next_run = computeNextRun(next, now);
      }
      // Enforce consistency: if disabled, no next_run; if past until, mark done.
      if (next.enabled === false) {
        next.next_run = null;
        if (next.status !== 'paused' && next.status !== 'done' && next.status !== 'expired') next.status = 'paused';
      } else if (next.until && new Date(next.until).getTime() <= now.getTime()) {
        next.enabled = false; next.status = 'expired'; next.next_run = null;
      }
      next.updated_at = now.toISOString();
      tasks[idx] = next;
      await writeSchedule(repo, branch, ghToken, tasks, meta, `panel: update task ${next.name}`, state.sha);
      return res.status(200).json({ ok: true, task: next });
    }

    if (action === 'move') {
      const idx = findIdx(body.id);
      if (idx < 0) return res.status(404).json({ error: 'Task not found' });
      const cur = tasks[idx];
      if (!body.run_at) return res.status(400).json({ error: 'run_at required' });
      const newIso = new Date(body.run_at).toISOString();
      // v35.3: drag-and-drop reschedule supported for any task kind.
      //  - once    -> shift schedule.run_at (full move).
      //  - interval/cron -> shift only next_run (single-occurrence shift, keep cadence).
      if (cur.schedule?.kind === 'once') {
        cur.schedule = { ...(cur.schedule || {}), run_at: newIso };
      }
      cur.next_run = newIso;
      cur.enabled = true;
      if (cur.schedule?.kind === 'once') { cur.last_error = null; }                       /* v202 · reprogramar = volver a intentarlo */
      if (cur.status === 'done' || cur.status === 'expired' || cur.status === 'error') cur.status = 'idle';
      cur.updated_at = now.toISOString();
      await writeSchedule(repo, branch, ghToken, tasks, meta, `panel: move task ${cur.name}`, state.sha);
      return res.status(200).json({ ok: true, task: cur });
    }

    if (action === 'delete') {
      const idx = findIdx(body.id);
      if (idx < 0) return res.status(404).json({ error: 'Task not found' });
      const [removed] = tasks.splice(idx, 1);
      await writeSchedule(repo, branch, ghToken, tasks, meta, `panel: delete task ${removed.name}`, state.sha);
      return res.status(200).json({ ok: true, removed });
    }
    if (action === 'pause' || action === 'resume') {
      const idx = findIdx(body.id);
      if (idx < 0) return res.status(404).json({ error: 'Task not found' });
      const cur = tasks[idx];
      if (action === 'pause') {
        cur.enabled = false; cur.status = 'paused'; cur.next_run = null;
      } else {
        // Resume = clean reset of run history so until/max_runs are honored fresh.
        if (cur.until && new Date(cur.until).getTime() <= now.getTime()) {
          return res.status(400).json({ error: 'Cannot resume: until is in the past. Edit "until" first.' });
        }
        if (cur.max_runs && (cur.run_count || 0) >= cur.max_runs) {
          // Reset run_count so the user can re-run; keeps semantics predictable.
          cur.run_count = 0;
        }
        cur.enabled = true;
        cur.status = 'idle';
        cur.last_error = null;
        cur.next_run = computeNextRun(cur, now);
      }
      cur.updated_at = now.toISOString();
      await writeSchedule(repo, branch, ghToken, tasks, meta, `panel: ${action} task ${cur.name}`, state.sha);
      return res.status(200).json({ ok: true, task: cur });
    }
    if (action === 'run-now') {
      const idx = findIdx(body.id);
      if (idx < 0) return res.status(404).json({ error: 'Task not found' });
      const cur = tasks[idx];
      cur.next_run = now.toISOString();
      cur.enabled = true;
      cur.status = 'idle';
      cur.last_error = null;
      if (cur.schedule?.kind === 'once' && (cur.run_count || 0) >= 1) cur.run_count = 0;   /* v202 · «ejecutar ya» de una tarea única ya intentada */
      cur.updated_at = cur.next_run;
      await writeSchedule(repo, branch, ghToken, tasks, meta, `panel: run-now ${cur.name}`, state.sha);
      // Immediately trigger a tick so it runs now (don't wait for next heartbeat)
      scheduleSelfChain(req, 1000);
      return res.status(200).json({ ok: true, task: cur });
    }

    return res.status(400).json({ error: 'Unknown action: ' + action });
  } catch (e) {
    console.error('admin-cron error', e);
    return res.status(e.status || 500).json({ error: e.message || String(e) });
  }
}
