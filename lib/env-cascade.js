// lib/env-cascade.js
// Bytgon — Resolución de variables de entorno en cascada + pull robusto desde Vercel
// ================================================================================
// Prioridad: .env local real -> process.env real -> Vercel REST decrypted ->
// Vercel runtime bridge (/api/vps-env-export) para variables "sensitive".
//
// Importante: Vercel REST devuelve las variables de tipo "encrypted" como un
// sobre cifrado base64 en el listado bulk. Esta versión detecta ese sobre y
// consulta cada variable por id para obtener el valor en claro. Las variables
// de tipo "sensitive" NO son revelables por la REST API de Vercel; para esas
// se usa el bridge runtime incluido en api/vps-env-export.js, que debe estar
// desplegado en Vercel una vez.
// ================================================================================

import fs from 'node:fs';
import path from 'node:path';
import { isVercel } from './vps-detect.js';

const DOTENV_PATH = process.env.BYTGON_DOTENV_PATH || path.join(process.cwd(), '.env');
const VERCEL_API = 'https://api.vercel.com';

const _cache = new Map();
let _dotenvCache = null;
let _dotenvMtime = 0;

function parseDotenvValue(raw = '') {
  let v = String(raw).trim();
  if (v.startsWith('export ')) v = v.slice(7).trim();
  if (v.length >= 2 && v[0] === '"' && v[v.length - 1] === '"') {
    try { return JSON.parse(v); } catch { return v.slice(1, -1); }
  }
  if (v.length >= 2 && v[0] === "'" && v[v.length - 1] === "'") return v.slice(1, -1);
  return v;
}

function formatDotenvValue(value) {
  const s = String(value ?? '');
  if (/\r|\n/.test(s) || /^\s|\s$/.test(s) || /\s+#/.test(s)) return JSON.stringify(s);
  return s;
}

export function isVercelEncryptedEnvelope(value) {
  if (typeof value !== 'string') return false;
  const s = value.trim();
  if (!s.startsWith('eyJ') || s.length < 80) return false;
  try {
    const decoded = Buffer.from(s, 'base64').toString('utf8');
    const j = JSON.parse(decoded);
    return !!(j && (j.v === 'v2' || j.v === 'v1') && typeof j.c === 'string' && Array.isArray(j.k));
  } catch {
    return false;
  }
}

export function hasUsableEnvValue(value) {
  return typeof value === 'string' && value.trim().length > 0 && !isVercelEncryptedEnvelope(value);
}

function invalidateDotenvCache() {
  _dotenvCache = null;
  _dotenvMtime = 0;
}

// ---------- .env local ----------
export function readLocalDotenv() {
  try {
    const st = fs.statSync(DOTENV_PATH);
    if (_dotenvCache && st.mtimeMs === _dotenvMtime) return _dotenvCache;
    const raw = fs.readFileSync(DOTENV_PATH, 'utf8');
    const out = {};
    for (const line of raw.split(/\r?\n/)) {
      const m = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
      if (!m) continue;
      out[m[1]] = parseDotenvValue(m[2]);
    }
    _dotenvCache = out;
    _dotenvMtime = st.mtimeMs;
    return out;
  } catch {
    _dotenvCache = {};
    return _dotenvCache;
  }
}

function mergeDotenv(updates) {
  if (!updates || Object.keys(updates).length === 0) return { wrote: 0 };
  let current = '';
  try { current = fs.readFileSync(DOTENV_PATH, 'utf8'); } catch {}

  const updateKeys = new Set(Object.keys(updates));
  const seen = new Set();
  const out = [];
  let wrote = 0;

  for (const line of current.split(/\r?\n/)) {
    const m = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/);
    if (!m || !updateKeys.has(m[1])) {
      out.push(line);
      continue;
    }

    // Replace first occurrence, drop later duplicates of keys we are repairing.
    if (!seen.has(m[1])) {
      out.push(`${m[1]}=${formatDotenvValue(updates[m[1]])}`);
      seen.add(m[1]);
      wrote++;
    }
  }

  const missing = Object.keys(updates).filter((k) => !seen.has(k));
  if (missing.length) {
    if (out.length && out[out.length - 1].trim() !== '') out.push('');
    out.push(`# --- bytgon: pulled from Vercel (${new Date().toISOString()}) ---`);
    for (const k of missing) {
      out.push(`${k}=${formatDotenvValue(updates[k])}`);
      wrote++;
    }
  }

  fs.writeFileSync(DOTENV_PATH, out.join('\n').replace(/\n*$/, '\n'), { mode: 0o600 });
  invalidateDotenvCache();
  return { wrote };
}

// ---------- Vercel helpers ----------
function vercelCreds() {
  const local = readLocalDotenv();
  const token = process.env.VERCEL_TOKEN || process.env.VERCEL_API_TOKEN || local.VERCEL_TOKEN || local.VERCEL_API_TOKEN;
  const project = process.env.VERCEL_PROJECT_ID || local.VERCEL_PROJECT_ID;
  const team = process.env.VERCEL_TEAM_ID || local.VERCEL_TEAM_ID || '';
  return { token, project, team };
}

function teamQS(team, extra = {}) {
  const qs = new URLSearchParams();
  if (team) qs.set('teamId', team);
  if (typeof extra === 'string') {
    for (const [k, v] of new URLSearchParams(extra)) qs.set(k, v);
  } else {
    for (const [k, v] of Object.entries(extra || {})) if (v !== undefined && v !== null && v !== '') qs.set(k, String(v));
  }
  const s = qs.toString();
  return s ? `?${s}` : '';
}

async function vercelFetch(pathname, { token, team, method = 'GET', body, timeoutMs = 12000 } = {}) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const r = await fetch(`${VERCEL_API}${pathname}${pathname.includes('?') ? '&' : teamQS(team).replace(/^\?/, '?')}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: ac.signal,
    });
    const text = await r.text();
    let data;
    try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text }; }
    return { ok: r.ok, status: r.status, data, text };
  } finally {
    clearTimeout(t);
  }
}

async function listVercelEnvs() {
  const { token, project, team } = vercelCreds();
  if (!token || !project) return { ok: false, error: 'VERCEL_TOKEN/VERCEL_API_TOKEN o VERCEL_PROJECT_ID no definidos' };
  const r = await vercelFetch(`/v9/projects/${encodeURIComponent(project)}/env${teamQS(team, { decrypt: 'true' })}`, { token, team: '' });
  if (!r.ok) return { ok: false, error: `Vercel env list ${r.status}: ${(r.text || '').slice(0, 240)}` };
  return { ok: true, envs: r.data?.envs || [], token, project, team };
}

function normalizeListedValue(e) {
  const v = e?.value;
  return hasUsableEnvValue(v) ? String(v) : undefined;
}

async function fetchOneFromVercel(key, item) {
  const { token, project, team } = vercelCreds();
  if (!token || !project) return undefined;

  let envItem = item;
  if (!envItem?.id) {
    const listed = await listVercelEnvs();
    if (!listed.ok) return undefined;
    envItem = (listed.envs || []).find((e) => e.key === key);
  }
  if (!envItem) return undefined;

  const listedValue = normalizeListedValue(envItem);
  if (listedValue) return listedValue;

  // Vercel only returns plaintext for encrypted vars through the individual endpoint.
  for (const version of ['v10', 'v1', 'v9']) {
    const r = await vercelFetch(`/${version}/projects/${encodeURIComponent(project)}/env/${encodeURIComponent(envItem.id)}${teamQS(team, { decrypt: 'true' })}`, { token, team: '' });
    const value = r.data?.value;
    if (r.ok && hasUsableEnvValue(value)) return String(value);
  }
  return undefined;
}

function targetScore(e) {
  const prio = { production: 40, preview: 30, development: 20 };
  const targets = Array.isArray(e?.target) ? e.target : [e?.target];
  let score = 0;
  for (const t of targets) score = Math.max(score, prio[t] || 0);
  return score || 1;
}

function dedupeByKey(envs) {
  const byKey = new Map();
  for (const e of envs || []) {
    if (!e?.key) continue;
    const cur = byKey.get(e.key);
    const score = targetScore(e);
    if (!cur || score > cur.score) byKey.set(e.key, { item: e, score });
  }
  return byKey;
}

async function getProjectUrls({ token, project, team }) {
  const manual = process.env.BYTGON_VERCEL_ENV_EXPORT_URL || readLocalDotenv().BYTGON_VERCEL_ENV_EXPORT_URL;
  const urls = new Set();
  if (manual) urls.add(manual);

  const r = await vercelFetch(`/v9/projects/${encodeURIComponent(project)}`, { token, team });
  if (!r.ok) return [...urls];
  const p = r.data || {};
  const prod = p.targets?.production;
  for (const a of prod?.alias || []) urls.add(`https://${a}`);
  if (prod?.url) urls.add(`https://${prod.url}`);
  if (prod?.deploymentHostname) urls.add(`https://${prod.deploymentHostname}.vercel.app`);
  for (const d of p.latestDeployments || []) {
    if (d?.target === 'production' && d.url) urls.add(`https://${d.url}`);
  }
  return [...urls].map((u) => u.replace(/\/+$/, ''));
}

async function postJsonWithTimeout(url, body, headers = {}, timeoutMs = 10000) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: ac.signal,
    });
    const text = await r.text();
    let data;
    try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text }; }
    return { ok: r.ok, status: r.status, data, text };
  } finally {
    clearTimeout(t);
  }
}

async function pullSensitiveFromVercelRuntime(keys) {
  const wanted = [...new Set((keys || []).filter(Boolean))];
  if (!wanted.length) return { values: {}, missing: [], warning: '' };
  const { token, project, team } = vercelCreds();
  if (!token || !project) return { values: {}, missing: wanted, warning: 'no Vercel credentials for runtime bridge' };

  // Prefer an explicit bridge token. Otherwise use the VERCEL_API_TOKEN that was
  // just decrypted from Vercel, then the local VERCEL_TOKEN as last resort.
  const local = readLocalDotenv();
  const bridgeToken = process.env.BYTGON_VPS_ENV_EXPORT_TOKEN
    || local.BYTGON_VPS_ENV_EXPORT_TOKEN
    || process.env.VERCEL_API_TOKEN
    || local.VERCEL_API_TOKEN
    || process.env.VERCEL_TOKEN
    || local.VERCEL_TOKEN;
  if (!hasUsableEnvValue(bridgeToken)) {
    return { values: {}, missing: wanted, warning: 'no token available for /api/vps-env-export' };
  }

  const urls = await getProjectUrls({ token, project, team });
  const bypass = process.env.VERCEL_AUTOMATION_BYPASS_SECRET || local.VERCEL_AUTOMATION_BYPASS_SECRET;
  let lastError = '';
  for (const base of urls) {
    try {
      const r = await postJsonWithTimeout(`${base}/api/vps-env-export`, { keys: wanted }, {
        'x-vps-env-token': bridgeToken,
        ...(hasUsableEnvValue(bypass) ? { 'x-vercel-protection-bypass': bypass } : {}),
      });
      if (r.ok && r.data?.ok && r.data.env && typeof r.data.env === 'object') {
        const values = {};
        for (const [k, v] of Object.entries(r.data.env)) if (hasUsableEnvValue(v)) values[k] = String(v);
        return { values, missing: wanted.filter((k) => !values[k]), warning: '' };
      }
      lastError = `${base} -> HTTP ${r.status}`;
    } catch (e) {
      lastError = `${base} -> ${e?.message || e}`;
    }
  }
  return {
    values: {},
    missing: wanted,
    warning: `Vercel runtime bridge unavailable (${lastError || 'no production URL'}). Deploy api/vps-env-export.js once or convert Vercel sensitive envs to encrypted/re-add them in VPS .env.`,
  };
}

// ---------- Public resolver ----------
export async function getEnv(key, opts = {}) {
  if (!opts.refresh && _cache.has(key)) return _cache.get(key);

  const local = readLocalDotenv();
  if (hasUsableEnvValue(local[key])) { _cache.set(key, local[key]); return local[key]; }
  if (hasUsableEnvValue(process.env[key])) { _cache.set(key, process.env[key]); return process.env[key]; }

  /* v205 — opts.vercel / opts.github = false: el usuario tiene ese servicio apagado y no se le pregunta nada */
  if (opts.vercel !== false) {
    try {
      const v = await fetchOneFromVercel(key);
      if (hasUsableEnvValue(v)) { process.env[key] = v; _cache.set(key, v); return v; }
    } catch { /* silent */ }

    try {
      const bridge = await pullSensitiveFromVercelRuntime([key]);
      const v = bridge.values?.[key];
      if (hasUsableEnvValue(v)) { process.env[key] = v; _cache.set(key, v); return v; }
    } catch { /* silent */ }
  }

  if (opts.github !== false) {
    try {
      const v = await fetchFromGitHub(key);
      if (hasUsableEnvValue(v)) { process.env[key] = v; _cache.set(key, v); return v; }
    } catch { /* silent */ }
  }

  return undefined;
}

export function getEnvSync(key) {
  const local = readLocalDotenv();
  if (hasUsableEnvValue(local[key])) return local[key];
  if (hasUsableEnvValue(process.env[key])) return process.env[key];
  return undefined;
}

// ---------- Bulk pull ----------
export async function pullAllFromVercel({ writeDotenv = true } = {}) {
  if (isVercel()) return { ok: true, skipped: true, reason: 'running on Vercel', added: 0, replaced: 0, kept: 0, total: 0, missing: [] };

  const listed = await listVercelEnvs();
  if (!listed.ok) return { ok: false, added: 0, replaced: 0, kept: 0, total: 0, missing: [], error: listed.error };

  const byKey = dedupeByKey(listed.envs);
  const local = readLocalDotenv();
  const updates = {};
  const unresolvedSensitive = [];
  let added = 0;
  let replaced = 0;
  let kept = 0;
  let decrypted = 0;

  for (const [key, { item }] of byKey) {
    if (hasUsableEnvValue(local[key])) { kept++; continue; }
    if (hasUsableEnvValue(process.env[key])) {
      if (writeDotenv && !hasUsableEnvValue(local[key])) updates[key] = process.env[key];
      kept++;
      continue;
    }

    let value = normalizeListedValue(item);
    if (!value) value = await fetchOneFromVercel(key, item).catch(() => undefined);

    if (hasUsableEnvValue(value)) {
      process.env[key] = value;
      updates[key] = value;
      _cache.set(key, value);
      decrypted++;
      if (local[key] !== undefined) replaced++; else added++;
      continue;
    }

    if (item?.type === 'sensitive') unresolvedSensitive.push(key);
  }

  // If VERCEL_API_TOKEN was decrypted above, use it to ask the deployed Vercel
  // runtime for sensitive vars that the REST API intentionally hides.
  let bridgeWarning = '';
  if (unresolvedSensitive.length) {
    const bridge = await pullSensitiveFromVercelRuntime(unresolvedSensitive);
    bridgeWarning = bridge.warning || '';
    for (const [key, value] of Object.entries(bridge.values || {})) {
      if (!hasUsableEnvValue(value)) continue;
      process.env[key] = value;
      updates[key] = value;
      _cache.set(key, value);
      if (local[key] !== undefined) replaced++; else added++;
    }
  }

  let writeWarning = '';
  if (writeDotenv && Object.keys(updates).length) {
    try { mergeDotenv(updates); }
    catch (e) { writeWarning = `.env not writable: ${e?.message || e}`; }
  }

  const finalMissing = [...byKey.keys()].filter((key) => !hasUsableEnvValue(process.env[key]) && !hasUsableEnvValue(readLocalDotenv()[key]));
  const warning = [bridgeWarning, writeWarning].filter(Boolean).join(' | ');

  return {
    ok: true,
    added,
    replaced,
    kept,
    decrypted,
    total: byKey.size,
    missing: finalMissing,
    sensitive_unresolved: finalMissing.filter((k) => unresolvedSensitive.includes(k)),
    warning: warning || undefined,
  };
}

// ---------- GitHub (.env del repo) fallback ----------
async function fetchFromGitHub(key) {
  const env = readLocalDotenv();
  const token = process.env.GITHUB_TOKEN || env.GITHUB_TOKEN;
  const repo = process.env.GITHUB_REPO || env.GITHUB_REPO;
  const branch = process.env.GITHUB_BRANCH || env.GITHUB_BRANCH || 'main';
  if (!hasUsableEnvValue(token) || !hasUsableEnvValue(repo)) return undefined;

  const r = await fetch(`https://api.github.com/repos/${repo}/contents/.env?ref=${encodeURIComponent(branch)}`, {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' },
  });
  if (!r.ok) return undefined;
  const j = await r.json();
  const raw = Buffer.from(j.content || '', 'base64').toString('utf8');
  for (const line of raw.split(/\r?\n/)) {
    const m = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (m && m[1] === key) return parseDotenvValue(m[2]);
  }
  return undefined;
}

// ---------- Compat con server.js antiguo ----------
export async function syncMissingFromRemote(requiredKeys = [], { vercel = true, github = true } = {}) {
  /* v205 — respeta los interruptores de Conexiones. Antes, con Vercel APAGADO, el arranque caía aquí… y se traía igualmente
     todas las variables de Vercel (el registro decía «Vercel APAGADO» y, en la línea siguiente, «mode: vercel-bulk»). */
  if (!vercel && !github) return { mode: 'local-only', skipped: true, reason: 'GitHub y Vercel apagados en Conexiones' };
  const { token, project } = vercelCreds();
  if (vercel && token && project) return { mode: 'vercel-bulk', ...(await pullAllFromVercel()) };

  if (isVercel()) return { skipped: true, reason: 'running on Vercel' };
  const local = readLocalDotenv();
  const toFetch = requiredKeys.filter((k) => !hasUsableEnvValue(local[k]) && !hasUsableEnvValue(process.env[k]));
  if (toFetch.length === 0) return { mode: 'github-only', synced: 0, kept: requiredKeys.length };

  const additions = {};
  await Promise.allSettled(toFetch.map(async (k) => {
    const v = await getEnv(k, { refresh: true, vercel, github });
    if (hasUsableEnvValue(v)) additions[k] = v;
  }));

  for (const [k, v] of Object.entries(additions)) process.env[k] = v;
  if (Object.keys(additions).length) {
    try { mergeDotenv(additions); } catch {}
  }
  return { mode: 'github-only', synced: Object.keys(additions).length, missing: toFetch.filter((k) => !additions[k]) };
}

export const __test__ = { fetchOneFromVercel, fetchFromGitHub, vercelCreds, pullSensitiveFromVercelRuntime };
