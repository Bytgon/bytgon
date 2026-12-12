// api/admin-mcp.js
// Bytgon MCP Connectors — native client + connector CRUD + OAuth 2.1 (DCR+PKCE)
// Exposes a single Vercel serverless endpoint and also exports helper
// functions so api/admin-ai.js can call MCP tools server-side from the agent
// loop without having to round-trip HTTP.
//
// Persistence (in the GitHub repo, branch = current):
//   .skills/mcp_connectors/<id>.json   → public connector config
//   .skills/mcp_tokens/<id>.json       → encrypted OAuth/api_key material
//   .skills/mcp_oauth_state/<state>.json → short-lived OAuth state (PKCE)
//
// Auth: same Firebase bearer + ADMIN_EMAILS allow-list as admin-ai.js
//
// Endpoints (POST /api/admin-mcp, JSON body):
//   { action:"list_connectors" }
//   { action:"get_connector", id }
//   { action:"add_connector", config:{...} }            → returns { ok, id }
//   { action:"update_connector", id, patch:{...} }
//   { action:"remove_connector", id }
//   { action:"connect", id }                            → initialize + tools/list
//   { action:"list_tools", id, force?:bool }            → cached tools/list
//   { action:"call_tool", id, tool_name, tool_args }
//   { action:"get_auth_url", id, redirect_origin? }     → OAuth 2.1 url
//   { action:"add_external_platform", platform, api_key }
//   { action:"refresh_token", id }
//   { action:"ping" }                                   → health
//   { action:"diag_connector", id }                     → live probe + reasons
//   { action:"composio_status" }                        → keys/MCP/REST health
//   ---- Connections Hub (v47.2) ----
//   { action:"hub_catalog", query? }                    → catalog+packs+suites+state
//   { action:"hub_install", catalog_id, method_index?, api_key?, url?, redirect_origin? }
//   { action:"hub_install_pack", pack_id, keys?, redirect_origin? }
//   { action:"hub_import_json", json, auto_connect? }   → bulk import mcpServers JSON
//   { action:"hub_export" }                             → portable mcpServers JSON
//   { action:"hub_search_smithery", q, api_key? }       → search Smithery registry
//   { action:"hub_research", catalog_id?|name, provider?, model?, user_keys? }
//   { action:"hub_apply_research", catalog_id }         → apply pending suggestion
//
// GET /api/admin-mcp?action=oauth_callback&code=...&state=...  also works
// (mirrors api/admin-mcp-oauth-callback.js for convenience).
//
// v47.2 SESSION FIX (root cause of "Composio conectado pero las tools no van"):
//   MCP Streamable-HTTP sessions (Mcp-Session-Id) are TRANSPORT-scoped and
//   short-lived. The old code persisted `_session_id` inside the connector
//   JSON in the repo and reused it forever, and skipped `initialize` whenever
//   tools_cache was warm → every fresh serverless invocation talked to the
//   server with a dead session (→ "Server already initialized", 404s, silent
//   tool failures). Now sessions live ONLY in memory, `initialize` always runs
//   when needed, stale-session errors trigger one automatic re-init + retry,
//   and `_`-prefixed runtime keys are stripped before persisting connectors.

import crypto from 'node:crypto';
import {
  CATALOG, PACKS, SUITES, OVERRIDES_DIR,
  searchCatalog, buildConnectorFromCatalog, parseImportedJson,
  sanitizeResearchSuggestion, buildResearchPrompt, extractJsonObject, fetchPageText
} from './_mcp_catalog.js';

/* ====================== Firebase token verifier (mirrors admin-ai.js) */
const JWKS_URL = 'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
let _jwksCache = { at: 0, keys: {} };
async function _getJwks() {
  if (Date.now() - _jwksCache.at < 60*60*1000 && Object.keys(_jwksCache.keys).length) return _jwksCache.keys;
  const r = await fetch(JWKS_URL); const k = await r.json();
  _jwksCache = { at: Date.now(), keys: k }; return k;
}
function _b64uDecode(s){ s = s.replace(/-/g,'+').replace(/_/g,'/'); while (s.length % 4) s += '='; return Buffer.from(s, 'base64'); }
async function verifyFirebaseIdToken(idToken, projectId) {
  const [h, p, s] = String(idToken||'').split('.');
  if (!h || !p || !s) throw new Error('Bad token');
  const head = JSON.parse(_b64uDecode(h).toString('utf8'));
  const payload = JSON.parse(_b64uDecode(p).toString('utf8'));
  const jwks = await _getJwks(); const cert = jwks[head.kid];
  if (!cert) throw new Error('No matching key');
  const pubKey = crypto.createPublicKey(cert);
  const ok = crypto.verify('RSA-SHA256', Buffer.from(`${h}.${p}`), pubKey, _b64uDecode(s));
  if (!ok) throw new Error('Bad signature');
  if (payload.aud !== projectId) throw new Error('Bad audience');
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) throw new Error('Bad issuer');
  if (Math.floor(Date.now()/1000) > payload.exp) throw new Error('Token expired');
  return payload;
}

/* ====================== Minimal GitHub helpers (self-contained) */
async function gh(path, { method='GET', body, token, accept } = {}) {
  const r = await fetch(`https://api.github.com${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Accept': accept || 'application/vnd.github+json',
      'User-Agent': 'bytgon-mcp',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(body ? { 'Content-Type': 'application/json' } : {})
    },
    body: body ? JSON.stringify(body) : undefined
  });
  const text = await r.text();
  let data; try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!r.ok) {
    const msg = typeof data==='string' ? data.slice(0,300) : (data?.message || JSON.stringify(data).slice(0,300));
    const e = new Error(`GitHub ${method} ${path} -> ${r.status}: ${msg}`);
    e.status = r.status; e.ghData = data;
    throw e;
  }
  return data;
}
const ghEnc = p => encodeURIComponent(p).replace(/%2F/g,'/');

// Cache the repo's actual default branch so users misconfiguring
// GITHUB_BRANCH (e.g. "main" vs "master") don't get a confusing
// "Not Found" when GitHub rejects a PUT against a non-existent branch.
const _defaultBranchCache = new Map();
async function ghResolveBranch(repo, branch, token) {
  if (branch) {
    try {
      await gh(`/repos/${repo}/branches/${encodeURIComponent(branch)}`, { token });
      return branch;
    } catch (e) { if (e.status !== 404) throw e; }
  }
  if (_defaultBranchCache.has(repo)) return _defaultBranchCache.get(repo);
  const info = await gh(`/repos/${repo}`, { token });
  const def = info.default_branch || 'main';
  _defaultBranchCache.set(repo, def);
  return def;
}

async function ghGetSha(repo, branch, path, token) {
  try {
    const d = await gh(`/repos/${repo}/contents/${ghEnc(path)}?ref=${encodeURIComponent(branch)}`, { token });
    return d.sha || null;
  } catch (e) {
    if (e.status === 404) {
      // Distinguish "file not found" (OK → sha=null) from "branch not found" (need fallback).
      const msg = String(e.message || '');
      if (/No commit found for the ref/i.test(msg) || /branch/i.test(msg)) { e._branchMissing = true; throw e; }
      return null;
    }
    throw e;
  }
}
async function ghReadFile(repo, branch, path, token) {
  const d = await gh(`/repos/${repo}/contents/${ghEnc(path)}?ref=${encodeURIComponent(branch)}`, { token });
  if (Array.isArray(d)) throw new Error('dir');
  return d.encoding === 'base64' ? Buffer.from(d.content,'base64').toString('utf8') : (d.content || '');
}
// Verify the repo + branch combo before any write. Surfaces the real reason
// (bad token / wrong repo / wrong branch) instead of a bare "Not Found".
async function ghAssertRepoBranch(repo, branch, token) {
  try { await gh(`/repos/${repo}`, { token }); }
  catch (e) {
    if (e.status === 404) throw new Error(`GitHub repo no encontrado o sin permisos: "${repo}". Revisa GITHUB_REPO y que el token tenga acceso (scope contents:write).`);
    if (e.status === 401) throw new Error('GITHUB_TOKEN inválido o caducado.');
    throw e;
  }
  const real = await ghResolveBranch(repo, branch, token);
  return real;
}
async function ghWriteFile(repo, branch, path, content, msg, token) {
  // Pre-resolve branch so we never PUT against a non-existent ref.
  const useBranch = await ghAssertRepoBranch(repo, branch, token);
  let sha = null;
  try { sha = await ghGetSha(repo, useBranch, path, token); }
  catch (e) { if (!e._branchMissing) throw e; /* shouldn't happen post-assert */ }
  try {
    return await gh(`/repos/${repo}/contents/${ghEnc(path)}`, { method:'PUT', token, body: {
      message: msg, branch: useBranch, content: Buffer.from(content,'utf8').toString('base64'), ...(sha?{sha}:{})
    }});
  } catch (e) {
    if (e.status === 404) {
      throw new Error(`No se pudo guardar en ${repo}@${useBranch}:${path}. Causa probable: el token GITHUB_TOKEN no tiene permisos de escritura sobre este repo (necesita scope 'contents:write' o ser instalación de la GitHub App con acceso a este repositorio).`);
    }
    if (e.status === 409) throw new Error(`Conflicto al escribir ${path}: el fichero cambió. Reintenta.`);
    if (e.status === 422) throw new Error(`Datos inválidos al escribir ${path}: ${e.message}`);
    throw e;
  }
}
async function ghDeleteFile(repo, branch, path, msg, token) {
  const sha = await ghGetSha(repo, branch, path, token); if (!sha) return { ok:true };
  return gh(`/repos/${repo}/contents/${ghEnc(path)}`, { method:'DELETE', token, body: { message: msg, branch, sha }});
}
async function ghListDir(repo, branch, dir, token) {
  try { const d = await gh(`/repos/${repo}/contents/${ghEnc(dir)}?ref=${encodeURIComponent(branch)}`, { token });
    return Array.isArray(d) ? d : []; } catch (e) { if (e.status===404) return []; throw e; }
}
async function readJson(repo, branch, path, token, def=null) {
  try { return JSON.parse(await ghReadFile(repo, branch, path, token) || 'null') ?? def; }
  catch (e) { if (e.status === 404) return def; throw e; }
}
async function writeJson(repo, branch, path, obj, msg, token) {
  return ghWriteFile(repo, branch, path, JSON.stringify(obj, null, 2), msg, token);
}

/* ====================== Encryption (AES-256-GCM) */
function _encKey() {
  const k = process.env.MCP_ENCRYPTION_KEY
        || process.env.SESSION_SECRET
        || process.env.GITHUB_TOKEN
        || 'bytgon-mcp-fallback-key';
  return crypto.createHash('sha256').update(String(k)).digest();
}
function encryptSecret(plain) {
  if (plain == null) return null;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', _encKey(), iv);
  const ct = Buffer.concat([cipher.update(String(plain),'utf8'), cipher.final()]);
  return { v:1, iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), ct: ct.toString('base64') };
}
function decryptSecret(blob) {
  if (!blob || typeof blob !== 'object' || !blob.iv || !blob.ct) return null;
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', _encKey(), Buffer.from(blob.iv,'base64'));
    decipher.setAuthTag(Buffer.from(blob.tag,'base64'));
    return Buffer.concat([decipher.update(Buffer.from(blob.ct,'base64')), decipher.final()]).toString('utf8');
  } catch { return null; }
}
function maskKey(s) { if (!s) return ''; s = String(s); if (s.length <= 8) return '••••'; return s.slice(0,4)+'…'+s.slice(-4); }

/* ====================== Storage paths */
const DIR_CONNECTORS = '.skills/mcp_connectors';
const DIR_TOKENS     = '.skills/mcp_tokens';
const DIR_OAUTH_STATE= '.skills/mcp_oauth_state';

function safeId(s) {
  return String(s||'').toLowerCase().trim().replace(/[^a-z0-9_-]+/g,'_').replace(/^_+|_+$/g,'').slice(0, 64) || ('cn_'+crypto.randomBytes(4).toString('hex'));
}

/* ====================== MCP session store (v47.2)
   Sessions are per-transport and short-lived → keep them ONLY in memory
   (valid within a warm lambda; cold starts simply re-initialize). NEVER
   persist them: a stale Mcp-Session-Id makes servers reject every call. */
const MCP_PROTOCOL_LATEST = '2025-06-18';
const MCP_SESSION_TTL_MS = 20 * 60 * 1000;
const _mcpSessions = new Map(); // connectorId -> { sid, protocolVersion, initialized, at }
function _sessGet(id) {
  const s = _mcpSessions.get(id);
  if (!s) return null;
  if (Date.now() - s.at > MCP_SESSION_TTL_MS) { _mcpSessions.delete(id); return null; }
  return s;
}
function _sessSet(id, patch) {
  const s = _mcpSessions.get(id) || {};
  Object.assign(s, patch, { at: Date.now() });
  _mcpSessions.set(id, s);
  return s;
}
function _sessDrop(id) { _mcpSessions.delete(id); }

// Strip runtime/private keys (anything starting with "_") before persisting.
function _stripPrivate(cfg) {
  const out = {};
  for (const [k, v] of Object.entries(cfg || {})) if (!k.startsWith('_')) out[k] = v;
  return out;
}
async function writeConnectorJson(repo, branch, cfg, msg, token) {
  return writeJson(repo, branch, `${DIR_CONNECTORS}/${cfg.id}.json`, _stripPrivate(cfg), msg, token);
}
// Throttle "last_used" bookkeeping commits: one git commit per tool call is
// wasteful and slow. Only persist if the previous stamp is old or state changed.
const LAST_USED_WRITE_MS = 15 * 60 * 1000;
async function _touchConnector(repo, branch, token, cfg, { force = false, reason = 'used' } = {}) {
  const prev = Date.parse(cfg.last_used || 0) || 0;
  cfg.last_used = new Date().toISOString();
  if (!force && Date.now() - prev < LAST_USED_WRITE_MS) return;
  try { await writeConnectorJson(repo, branch, cfg, `mcp: ${reason} ${cfg.id}`, token); } catch {}
}

/* ====================== Connector CRUD */
async function listConnectors(repo, branch, token) {
  const entries = await ghListDir(repo, branch, DIR_CONNECTORS, token);
  const out = [];
  for (const e of entries) {
    if (e.type !== 'file' || !/\.json$/i.test(e.name)) continue;
    try {
      const cfg = await readJson(repo, branch, `${DIR_CONNECTORS}/${e.name}`, token);
      if (cfg) out.push(_publicConnector(cfg));
    } catch {}
  }
  return out;
}
function _publicConnector(cfg) {
  const c = { ...cfg };
  if (c.auth) {
    c.auth = { ...c.auth };
    if (c.auth.api_key_value) c.auth.api_key_masked = maskKey(c.auth.api_key_value);
    delete c.auth.api_key_value;
    if (c.auth.oauth) {
      c.auth.oauth = { ...c.auth.oauth };
      delete c.auth.oauth.client_secret;
    }
  }
  return c;
}
async function getConnector(repo, branch, token, id) {
  return readJson(repo, branch, `${DIR_CONNECTORS}/${safeId(id)}.json`, token);
}
async function saveConnector(repo, branch, token, cfg, msg) {
  cfg = _stripPrivate(cfg); // never persist runtime keys like _session_id
  cfg.id = safeId(cfg.id || cfg.name || ('cn_'+Date.now()));
  cfg.updated_at = new Date().toISOString();
  cfg.created_at = cfg.created_at || cfg.updated_at;
  // sanitize: api_key_value stays only here; tokens go to DIR_TOKENS encrypted
  if (cfg.auth?.api_key_value) {
    const tok = await readJson(repo, branch, `${DIR_TOKENS}/${cfg.id}.json`, token, {}) || {};
    tok.api_key_enc = encryptSecret(cfg.auth.api_key_value);
    await writeJson(repo, branch, `${DIR_TOKENS}/${cfg.id}.json`, tok, `mcp: store api key for ${cfg.id}`, token);
    cfg.auth.api_key_masked = maskKey(cfg.auth.api_key_value);
    delete cfg.auth.api_key_value;
  }
  await writeJson(repo, branch, `${DIR_CONNECTORS}/${cfg.id}.json`, cfg, msg || `mcp: save connector ${cfg.id}`, token);
  return cfg;
}
async function removeConnector(repo, branch, token, id) {
  id = safeId(id);
  try { await ghDeleteFile(repo, branch, `${DIR_CONNECTORS}/${id}.json`, `mcp: remove ${id}`, token); } catch {}
  try { await ghDeleteFile(repo, branch, `${DIR_TOKENS}/${id}.json`, `mcp: remove tokens ${id}`, token); } catch {}
  return { ok:true };
}

/* ====================== Auth header resolution */
async function _resolveAuthHeaders(repo, branch, token, cfg) {
  const headers = { 'Accept': 'application/json, text/event-stream', 'Content-Type': 'application/json', 'User-Agent': 'bytgon-mcp/1.0' };
  const queryAdd = {};
  if (!cfg.auth || cfg.auth.type === 'none') return { headers, queryAdd };
  const tokFile = await readJson(repo, branch, `${DIR_TOKENS}/${cfg.id}.json`, token, {}) || {};
  if (cfg.auth.type === 'api_key_header') {
    const name = cfg.auth.api_key_header_name || 'Authorization';
    const val = (cfg.id === 'composio' ? await _composioConsumerApiKey(repo, branch, token) : null)
      || decryptSecret(tokFile.api_key_enc) || _envExpand(cfg.auth.api_key_value);
    if (!val) throw new Error('Missing API key for connector ' + cfg.id);
    headers[name] = name.toLowerCase() === 'authorization' && !/^bearer /i.test(val) ? `Bearer ${val}` : val;
    return { headers, queryAdd };
  }
  if (cfg.auth.type === 'api_key_query') {
    const param = cfg.auth.api_key_query_name || 'key';
    const val = decryptSecret(tokFile.api_key_enc) || _envExpand(cfg.auth.api_key_value);
    if (!val) throw new Error('Missing API key for connector ' + cfg.id);
    queryAdd[param] = val;
    return { headers, queryAdd };
  }
  if (cfg.auth.type === 'oauth2') {
    let access = decryptSecret(tokFile.access_token_enc);
    const expires_at = tokFile.expires_at || 0;
    if (!access || Date.now() > expires_at - 30_000) {
      // try refresh
      access = await _oauthRefresh(repo, branch, token, cfg, tokFile);
      if (!access) throw new Error('OAuth token expired or missing. Reconnect connector ' + cfg.id);
    }
    headers['Authorization'] = `Bearer ${access}`;
    return { headers, queryAdd };
  }
  return { headers, queryAdd };
}
function _envExpand(v) {
  if (!v || typeof v !== 'string') return v || null;
  const m = v.match(/^\$\{(\w+)\}$/);
  if (m) return process.env[m[1]] || null;
  return v;
}

/* ====================== OAuth 2.1 with DCR + PKCE */
function _pkce() {
  const verifier = crypto.randomBytes(48).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}
async function _discoverOAuth(cfg, mcpUrl) {
  // 1) If user already provided endpoints in cfg.auth.oauth, trust them.
  const o = cfg.auth?.oauth || {};
  if (o.authorization_endpoint && o.token_endpoint) return o;
  // 2) Try MCP spec discovery: <origin>/.well-known/oauth-authorization-server
  const origin = new URL(mcpUrl).origin;
  for (const path of ['/.well-known/oauth-authorization-server', '/.well-known/openid-configuration']) {
    try {
      const r = await fetch(origin + path, { headers: { 'Accept': 'application/json' } });
      if (r.ok) {
        const meta = await r.json();
        return { ...o, ...meta };
      }
    } catch {}
  }
  // 3) Try MCP protected-resource hint
  try {
    const r = await fetch(origin + '/.well-known/oauth-protected-resource', { headers: { 'Accept': 'application/json' } });
    if (r.ok) {
      const meta = await r.json();
      if (meta.authorization_servers && meta.authorization_servers[0]) {
        const asUrl = meta.authorization_servers[0];
        try {
          const r2 = await fetch(asUrl.replace(/\/$/,'') + '/.well-known/oauth-authorization-server');
          if (r2.ok) return { ...o, ...(await r2.json()) };
        } catch {}
      }
    }
  } catch {}
  return o;
}
async function _dynamicRegister(meta, redirect_uri, clientName) {
  if (!meta.registration_endpoint) return null;
  try {
    const r = await fetch(meta.registration_endpoint, {
      method: 'POST', headers: { 'Content-Type':'application/json' },
      body: JSON.stringify({
        client_name: clientName || 'Bytgon MCP Client',
        redirect_uris: [redirect_uri],
        grant_types: ['authorization_code','refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none', // public client + PKCE
        application_type: 'web'
      })
    });
    if (!r.ok) return null;
    return await r.json();
  } catch { return null; }
}
async function getAuthUrl(repo, branch, token, cfg, redirect_origin) {
  if (!cfg.mcp_url) throw new Error('connector has no mcp_url');
  const redirect_uri = (redirect_origin || _baseUrl()).replace(/\/$/,'') + '/api/admin-mcp-oauth-callback';
  let meta = await _discoverOAuth(cfg, cfg.mcp_url);
  if (!meta.authorization_endpoint || !meta.token_endpoint) {
    throw new Error('OAuth metadata not discoverable for this MCP. Provide auth.oauth.authorization_endpoint & token_endpoint manually.');
  }
  // DCR if no client_id
  let client_id = cfg.auth?.oauth?.client_id;
  let client_secret;
  const tokFile = await readJson(repo, branch, `${DIR_TOKENS}/${cfg.id}.json`, token, {}) || {};
  if (!client_id) {
    const reg = await _dynamicRegister(meta, redirect_uri, `Bytgon (${cfg.name||cfg.id})`);
    if (reg && reg.client_id) {
      client_id = reg.client_id;
      client_secret = reg.client_secret || null;
      tokFile.dcr = { client_id, client_secret, registered_at: Date.now() };
      cfg.auth = { ...(cfg.auth||{}), type:'oauth2', oauth: { ...(cfg.auth?.oauth||{}), client_id, ...meta } };
      await writeConnectorJson(repo, branch, cfg, `mcp: DCR for ${cfg.id}`, token);
    } else {
      throw new Error('No client_id and dynamic client registration failed. Provide oauth.client_id manually.');
    }
  }
  const pkce = _pkce();
  const state = crypto.randomBytes(16).toString('hex');
  const scopes = (cfg.auth?.oauth?.scopes || meta.scopes_supported || []).join(' ');
  const authUrl = new URL(meta.authorization_endpoint);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('client_id', client_id);
  authUrl.searchParams.set('redirect_uri', redirect_uri);
  authUrl.searchParams.set('code_challenge', pkce.challenge);
  authUrl.searchParams.set('code_challenge_method', 'S256');
  authUrl.searchParams.set('state', state);
  if (scopes) authUrl.searchParams.set('scope', scopes);
  // persist state
  await writeJson(repo, branch, `${DIR_OAUTH_STATE}/${state}.json`, {
    connector_id: cfg.id, code_verifier: pkce.verifier, redirect_uri,
    token_endpoint: meta.token_endpoint, client_id, client_secret_enc: client_secret ? encryptSecret(client_secret) : null,
    created_at: Date.now()
  }, `mcp: oauth state ${state.slice(0,6)}`, token);
  // also persist dcr to tokens file
  if (tokFile.dcr) await writeJson(repo, branch, `${DIR_TOKENS}/${cfg.id}.json`, tokFile, `mcp: dcr token ${cfg.id}`, token);
  return { auth_url: authUrl.toString(), state };
}

async function completeOAuthCallback(repo, branch, token, code, state) {
  const st = await readJson(repo, branch, `${DIR_OAUTH_STATE}/${state}.json`, token, null);
  if (!st) throw new Error('Unknown or expired OAuth state');
  const cfg = await getConnector(repo, branch, token, st.connector_id);
  if (!cfg) throw new Error('Connector vanished');
  const params = new URLSearchParams();
  params.set('grant_type', 'authorization_code');
  params.set('code', code);
  params.set('redirect_uri', st.redirect_uri);
  params.set('client_id', st.client_id);
  params.set('code_verifier', st.code_verifier);
  const cs = decryptSecret(st.client_secret_enc);
  if (cs) params.set('client_secret', cs);
  const r = await fetch(st.token_endpoint, {
    method:'POST',
    headers: { 'Content-Type':'application/x-www-form-urlencoded', 'Accept':'application/json' },
    body: params.toString()
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error('Token exchange failed: ' + (data.error_description || data.error || r.status));
  const tokFile = await readJson(repo, branch, `${DIR_TOKENS}/${cfg.id}.json`, token, {}) || {};
  tokFile.access_token_enc = encryptSecret(data.access_token);
  if (data.refresh_token) tokFile.refresh_token_enc = encryptSecret(data.refresh_token);
  tokFile.expires_at = Date.now() + ((Number(data.expires_in) || 3600) * 1000);
  tokFile.token_type = data.token_type || 'Bearer';
  tokFile.scope = data.scope || '';
  await writeJson(repo, branch, `${DIR_TOKENS}/${cfg.id}.json`, tokFile, `mcp: oauth tokens ${cfg.id}`, token);
  cfg.status = 'connected';
  cfg.last_connected = new Date().toISOString();
  await writeConnectorJson(repo, branch, cfg, `mcp: connected ${cfg.id}`, token);
  try { await ghDeleteFile(repo, branch, `${DIR_OAUTH_STATE}/${state}.json`, `mcp: consume state`, token); } catch {}
  return { ok:true, connector_id: cfg.id };
}

async function _oauthRefresh(repo, branch, token, cfg, tokFile) {
  const refresh = decryptSecret(tokFile.refresh_token_enc);
  if (!refresh) return null;
  const tokenEndpoint = cfg.auth?.oauth?.token_endpoint;
  const client_id = cfg.auth?.oauth?.client_id || tokFile.dcr?.client_id;
  if (!tokenEndpoint || !client_id) return null;
  const params = new URLSearchParams();
  params.set('grant_type','refresh_token');
  params.set('refresh_token', refresh);
  params.set('client_id', client_id);
  const cs = decryptSecret(tokFile.dcr?.client_secret_enc);
  if (cs) params.set('client_secret', cs);
  const r = await fetch(tokenEndpoint, {
    method:'POST',
    headers: { 'Content-Type':'application/x-www-form-urlencoded','Accept':'application/json' },
    body: params.toString()
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) return null;
  tokFile.access_token_enc = encryptSecret(data.access_token);
  if (data.refresh_token) tokFile.refresh_token_enc = encryptSecret(data.refresh_token);
  tokFile.expires_at = Date.now() + ((Number(data.expires_in)||3600)*1000);
  await writeJson(repo, branch, `${DIR_TOKENS}/${cfg.id}.json`, tokFile, `mcp: refresh ${cfg.id}`, token);
  return data.access_token;
}

/* ====================== MCP JSON-RPC client (Streamable HTTP, v47.2) */
let _rpcId = 1;
function _isSessionError(e, hadSession) {
  const msg = String(e?.message || '');
  if (e?.mcpHttpStatus === 404) return true;                       // spec: session expired → re-init
  if (e?.mcpHttpStatus === 400 && hadSession) return true;         // bad/missing session
  if (/session/i.test(msg) && /(not found|expired|invalid|unknown|missing|terminated)/i.test(msg)) return true;
  if (/already initialized/i.test(msg)) return true;               // stale session id reused on initialize
  if (/not initialized|initialize first|before initialization/i.test(msg)) return true;
  if (/-32600/.test(msg) && /invalid request/i.test(msg)) return true;
  return false;
}
async function mcpRpc(repo, branch, token, cfg, method, params, opts = {}) {
  const { headers, queryAdd } = await _resolveAuthHeaders(repo, branch, token, cfg);
  const url = new URL(cfg.mcp_url);
  for (const [k,v] of Object.entries(queryAdd)) url.searchParams.set(k, v);
  // Session + protocol version live ONLY in the in-memory store (never from
  // the persisted JSON: old files may still carry a dead `_session_id`).
  const sess = _sessGet(cfg.id);
  if (sess?.sid && !opts.noSession) headers['Mcp-Session-Id'] = sess.sid;
  if (sess?.protocolVersion) headers['MCP-Protocol-Version'] = sess.protocolVersion;
  const isNotification = !!opts.notification;
  const id = isNotification ? undefined : _rpcId++;
  const body = { jsonrpc:'2.0', ...(isNotification ? {} : { id }), method, ...(params !== undefined ? { params } : {}) };
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), opts.timeout || 30000);
  let r;
  try {
    r = await fetch(url.toString(), { method:'POST', headers, body: JSON.stringify(body), signal: ctl.signal });
  } catch (err) {
    clearTimeout(timer);
    if (err?.name === 'AbortError') throw new Error(`MCP timeout (${opts.timeout || 30000}ms) llamando a ${method} en ${cfg.id}`);
    throw err;
  } finally { clearTimeout(timer); }
  // capture session id from server response (MCP spec)
  const sid = r.headers.get('mcp-session-id');
  if (sid) _sessSet(cfg.id, { sid });
  if (isNotification) {
    // 202/200/204 are all fine for notifications; ignore body.
    try { await r.text(); } catch {}
    return null;
  }
  const ct = (r.headers.get('content-type') || '').toLowerCase();
  let payload = null;
  if (ct.includes('text/event-stream')) {
    // simple SSE assemble: read body, parse `data: {...}` lines, pick the JSON-RPC reply with matching id
    const text = await r.text();
    const events = text.split(/\n\n/).map(chunk => {
      const lines = chunk.split('\n').filter(l => l.startsWith('data:')).map(l => l.slice(5).trim()).join('');
      if (!lines) return null;
      try { return JSON.parse(lines); } catch { return null; }
    }).filter(Boolean);
    payload = events.find(e => e.id === id) || events[events.length-1] || null;
  } else {
    const text = await r.text();
    try { payload = text ? JSON.parse(text) : null; } catch {
      const e = new Error(`Bad MCP response (${r.status}): ${text.slice(0,200)}`);
      e.mcpHttpStatus = r.status;
      throw e;
    }
  }
  if (!r.ok && !payload) {
    const e = new Error(r.status === 401 || r.status === 403
      ? `MCP HTTP ${r.status}: credenciales rechazadas por ${url.hostname}. Revisa la API key / OAuth del conector "${cfg.id}".`
      : `MCP HTTP ${r.status}`);
    e.mcpHttpStatus = r.status;
    throw e;
  }
  if (payload && payload.error) {
    const e = new Error(`MCP error ${payload.error.code}: ${payload.error.message || ''}`);
    e.data = payload.error; e.mcpHttpStatus = r.status;
    throw e;
  }
  return payload?.result;
}

// Full initialize handshake → stores session + negotiated protocol version in memory.
async function mcpInitialize(repo, branch, token, cfg, { fresh = false } = {}) {
  if (fresh) _sessDrop(cfg.id);
  try {
    const result = await mcpRpc(repo, branch, token, cfg, 'initialize', {
      protocolVersion: MCP_PROTOCOL_LATEST,
      capabilities: { tools: {}, sampling: {} },
      clientInfo: { name: 'Bytgon SuperAgent', version: '47.2' }
    }, { noSession: true });
    const negotiated = result?.protocolVersion || MCP_PROTOCOL_LATEST;
    _sessSet(cfg.id, { initialized: true, protocolVersion: negotiated });
    // notification: initialized (proper JSON-RPC notification, no id)
    try { await mcpRpc(repo, branch, token, cfg, 'notifications/initialized', undefined, { timeout: 5000, notification: true }); } catch {}
    return result;
  } catch (e) {
    // Some servers key the session to the API key/connection and answer
    // "already initialized": that means the session IS live server-side.
    if (/already initialized/i.test(String(e.message || ''))) {
      _sessSet(cfg.id, { initialized: true, protocolVersion: _sessGet(cfg.id)?.protocolVersion || MCP_PROTOCOL_LATEST });
      return { note: 'already initialized' };
    }
    _sessDrop(cfg.id);
    throw e;
  }
}

// Make sure there is a live (in-memory) session before tool traffic.
async function ensureInitialized(repo, branch, token, cfg, { force = false } = {}) {
  if (!force && _sessGet(cfg.id)?.initialized) return;
  await mcpInitialize(repo, branch, token, cfg, { fresh: force });
}

// Run an MCP request with automatic stale-session recovery:
// ensure init → try → on session-type error: drop session, re-init, retry once.
async function withMcpRecovery(repo, branch, token, cfg, fn) {
  await ensureInitialized(repo, branch, token, cfg);
  const hadSession = !!_sessGet(cfg.id)?.sid;
  try {
    return await fn();
  } catch (e) {
    if (!_isSessionError(e, hadSession)) throw e;
    _sessDrop(cfg.id);
    await ensureInitialized(repo, branch, token, cfg, { force: true });
    return await fn();
  }
}

async function mcpListTools(repo, branch, token, cfg) {
  const result = await withMcpRecovery(repo, branch, token, cfg, () =>
    mcpRpc(repo, branch, token, cfg, 'tools/list', {}));
  return result?.tools || [];
}

async function mcpCallTool(repo, branch, token, cfg, name, args) {
  return withMcpRecovery(repo, branch, token, cfg, () =>
    mcpRpc(repo, branch, token, cfg, 'tools/call', { name, arguments: args || {} }));
}

/* ====================== Composio bridge (virtual MCP + live app dashboard) */
const COMPOSIO_REST_BASE = 'https://backend.composio.dev';
const COMPOSIO_CONNECT_MCP_URL = 'https://connect.composio.dev/mcp';
const COMPOSIO_CONNECT_HEADER = 'x-consumer-api-key';
const COMPOSIO_API_VERSIONS = ['v3.1', 'v3'];
const COMPOSIO_CONNECT_META_TOOLS = [
  { name:'COMPOSIO_SEARCH_TOOLS', description:'Search the Composio catalog and return relevant upstream tools with an execution plan.', inputSchema:{ type:'object', properties:{ query:{ type:'string' } }, required:['query'] } },
  { name:'COMPOSIO_GET_TOOL_SCHEMAS', description:'Fetch complete input schemas for Composio tool slugs returned by search.', inputSchema:{ type:'object', properties:{ tool_slugs:{ type:'array', items:{ type:'string' } } }, required:['tool_slugs'] } },
  { name:'COMPOSIO_MULTI_EXECUTE_TOOL', description:'Execute one or more Composio tools in parallel across connected apps.', inputSchema:{ type:'object', properties:{ tools:{ type:'array', items:{ type:'object' } } }, required:['tools'] } },
  { name:'COMPOSIO_MANAGE_CONNECTIONS', description:'Create, list, rename, reconnect or remove OAuth connections to upstream apps.', inputSchema:{ type:'object', properties:{ action:{ type:'string' }, toolkit:{ type:'string' } }, required:['action'] } },
  { name:'COMPOSIO_WAIT_FOR_CONNECTIONS', description:'Wait until a user completes a Composio OAuth connection flow.', inputSchema:{ type:'object', properties:{ connected_account_id:{ type:'string' }, timeout_ms:{ type:'number' } } } },
  { name:'COMPOSIO_REMOTE_WORKBENCH', description:'Run Python in a remote Composio sandbox for bulk processing and large tool responses.', inputSchema:{ type:'object', properties:{ code:{ type:'string' } }, required:['code'] } },
  { name:'COMPOSIO_REMOTE_BASH_TOOL', description:'Run bash in a remote Composio sandbox for file processing and large data handling.', inputSchema:{ type:'object', properties:{ command:{ type:'string' } }, required:['command'] } }
];

function _composioKeyKind(key) {
  const k = String(key || '').trim();
  if (/^ck_/i.test(k)) return 'consumer';      // AI Clients / Composio Connect MCP key
  if (/^ak_/i.test(k)) return 'project';       // Dashboard / REST project API key
  return k ? 'unknown' : 'missing';
}
async function _composioTokenFile(repo, branch, token) {
  return await readJson(repo, branch, `${DIR_TOKENS}/composio.json`, token, {}) || {};
}
async function _composioApiKey(repo, branch, token) {
  // REST/dashboard API key. ck_ consumer keys are valid for connect.composio.dev/mcp,
  // but Composio rejects them on backend.composio.dev REST endpoints.
  try {
    const tokFile = await _composioTokenFile(repo, branch, token);
    for (const blob of [tokFile.rest_api_key_enc, tokFile.project_api_key_enc, tokFile.api_key_enc]) {
      const k = decryptSecret(blob);
      if (k && _composioKeyKind(k) !== 'consumer') return String(k).trim();
    }
  } catch {}
  for (const envName of ['COMPOSIO_PROJECT_API_KEY','COMPOSIO_REST_API_KEY','COMPOSIO_API_KEY']) {
    const k = process.env[envName];
    if (k && _composioKeyKind(k) !== 'consumer') return String(k).trim();
  }
  return null;
}
async function _composioConsumerApiKey(repo, branch, token) {
  // MCP consumer key. Prefer ck_, but keep ak_/unknown fallback for older setups
  // that already worked through x-consumer-api-key.
  try {
    const tokFile = await _composioTokenFile(repo, branch, token);
    for (const blob of [tokFile.consumer_api_key_enc, tokFile.connect_api_key_enc, tokFile.api_key_enc, tokFile.rest_api_key_enc]) {
      const k = decryptSecret(blob);
      if (k) return String(k).trim();
    }
  } catch {}
  for (const envName of ['COMPOSIO_CONSUMER_API_KEY','COMPOSIO_CONNECT_API_KEY','COMPOSIO_API_KEY','COMPOSIO_PROJECT_API_KEY']) {
    const k = process.env[envName];
    if (k) return String(k).trim();
  }
  return null;
}
async function _composioApi(path, { method='GET', body, apiKey } = {}) {
  // Current Composio REST host. Send exactly one API-key header; duplicate
  // x-api-key/X-API-Key values get merged by fetch and Composio rejects them.
  if (!apiKey) throw new Error('Composio API key missing');
  const url = path.startsWith('http') ? path : COMPOSIO_REST_BASE + path;
  const r = await fetch(url, {
    method,
    headers: {
      'x-api-key': String(apiKey || '').trim(),
      'Content-Type': 'application/json',
      'Accept': 'application/json'
    },
    body: body ? JSON.stringify(body) : undefined
  });
  const text = await r.text();
  let data; try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text }; }
  if (!r.ok) {
    const errObj = data?.error && typeof data.error === 'object' ? data.error : null;
    const msg = errObj?.message || data?.message || errObj?.slug || data?.error || data?.raw || JSON.stringify(data || {}).slice(0,180);
    const fix = errObj?.suggested_fix || data?.suggested_fix;
    const e = new Error(`HTTP ${r.status} ${url}: ${msg}${fix ? ` · ${fix}` : ''}`);
    e.status = r.status; e.composioData = data; e.url = url;
    throw e;
  }
  return data;
}
async function _composioTryVersioned(pathFactory, opts = {}) {
  const errors = [];
  for (const version of COMPOSIO_API_VERSIONS) {
    const path = typeof pathFactory === 'function' ? pathFactory(version) : String(pathFactory).replace('{v}', version);
    try { return { data: await _composioApi(path, opts), path, version }; }
    catch (e) { errors.push(`${path}: ${e.message || e}`); }
  }
  throw new Error(errors.join(' | '));
}
function _composioPickItems(res) {
  return Array.isArray(res?.items) ? res.items
    : Array.isArray(res?.data?.items) ? res.data.items
    : Array.isArray(res?.toolkits) ? res.toolkits
    : Array.isArray(res?.apps) ? res.apps
    : Array.isArray(res?.data) ? res.data
    : Array.isArray(res) ? res : [];
}
function _composioPickCursor(res) {
  return res?.next_cursor || res?.nextCursor || res?.data?.next_cursor
      || res?.pagination?.next_cursor || res?.meta?.next_cursor || res?.page_info?.next_cursor || null;
}
async function _composioPaginated(basePath, { apiKey, limit = 1000, maxPages = 20 } = {}) {
  let cursor = null;
  let all = [];
  for (let i = 0; i < maxPages; i++) {
    const sep = basePath.includes('?') ? '&' : '?';
    const url = `${basePath}${sep}limit=${limit}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
    const res = await _composioApi(url, { apiKey });
    const items = _composioPickItems(res);
    if (items.length) all = all.concat(items);
    cursor = _composioPickCursor(res);
    if (!cursor) break;
  }
  return all;
}
async function _composioPaginatedVersioned(pathFactory, { apiKey, limit = 1000, maxPages = 20 } = {}) {
  const errors = [];
  for (const version of COMPOSIO_API_VERSIONS) {
    const path = typeof pathFactory === 'function' ? pathFactory(version) : String(pathFactory).replace('{v}', version);
    try { return { items: await _composioPaginated(path, { apiKey, limit, maxPages }), path, version }; }
    catch (e) { errors.push(`${path}: ${e.message || e}`); }
  }
  throw new Error(errors.join(' | '));
}
function _composioSlugFromConnection(c) {
  return String(
    c.toolkit?.slug || c.toolkit_slug || c.toolkitSlug || c.appUniqueId || c.app?.key
    || c.appName || c.app_name || c.toolkit?.name || c.auth_config?.toolkit?.slug
    || c.auth_config?.toolkit_slug || c.authConfig?.toolkit?.slug || ''
  ).toLowerCase();
}
function _composioIsActiveStatus(status) {
  const s = String(status || '').toUpperCase();
  return ['ACTIVE','CONNECTED','ENABLED','SUCCESS','VALID','ACTIVE_CONNECTED'].includes(s);
}
function _composioConnectionItem(c) {
  if (!c) return null;
  const status = c.status || c.state?.val?.status || c.state?.status || (c.is_disabled || c.isDisabled ? 'disabled' : 'active');
  return {
    id: c.id || c.nano_id || c.nanoid || c.uuid || c.connected_account_id || c.connectedAccountId,
    status,
    active: Boolean(c.is_active || c.isActive || c.active || _composioIsActiveStatus(status)),
    created_at: c.created_at || c.createdAt || null,
    updated_at: c.updated_at || c.updatedAt || null
  };
}
function _composioNormalizeToolkit(a, connByToolkit) {
  const meta = a.meta || a.metadata || {};
  const slug = String(a.slug || a.key || a.appKey || a.name_key || meta.slug || a.name || '').toLowerCase();
  const name = a.name || a.display_name || meta.display_name || a.title || slug;
  const logo = a.logo || a.icon || meta.logo || meta.icon || a.image || meta.image || '';
  const description = a.description || meta.description || a.short_description || meta.short_description || a.summary || '';
  const auth_modes = a.auth_schemes || a.auth_modes || a.authSchemes || a.auth_config_modes || meta.auth_schemes || meta.auth_modes || [];
  const managed_auth_modes = a.composio_managed_auth_schemes || a.managed_auth_schemes || meta.composio_managed_auth_schemes || [];
  const rawCategories = a.categories || meta.categories || [];
  const categories = Array.isArray(rawCategories) ? rawCategories.map(c => typeof c === 'string' ? c : (c?.name || c?.slug || c?.id || '')).filter(Boolean) : [];
  const inlineConn = _composioConnectionItem(a.connection?.connected_account || a.connection?.connectedAccount || a.connected_account || a.connectedAccount);
  const inlineActive = Boolean(a.connection?.is_active || a.connection?.isActive || a.connection?.active);
  const connections = (connByToolkit.get(slug) || []).concat(inlineConn ? [{ ...inlineConn, active: inlineConn.active || inlineActive }] : []);
  const activeConnections = connections.filter(c => c.active);
  return {
    slug, name, logo, description,
    auth_modes: Array.isArray(auth_modes) ? auth_modes : [],
    managed_auth_modes: Array.isArray(managed_auth_modes) ? managed_auth_modes : [],
    categories,
    no_auth: Boolean(a.no_auth || a.isNoAuth),
    connected: activeConnections.length > 0,
    pending: connections.some(c => !c.active && /INIT|PENDING|AUTH/i.test(c.status || '')),
    connections,
    active_connections: activeConnections
  };
}
async function _composioSessionToolkits(apiKey, userIdHint) {
  const user_id = _composioSafeUserId(userIdHint);
  const session = await _composioTryVersioned(v => `/api/${v}/tool_router/session`, { method:'POST', apiKey, body: { user_id } });
  const sessionId = _composioExtractSessionId(session.data);
  if (!sessionId) throw new Error('Composio no devolvió session_id para leer toolkits.');
  return await _composioPaginatedVersioned(v => `/api/${v}/tool_router/session/${encodeURIComponent(sessionId)}/toolkits`, { apiKey, limit: 50, maxPages: 40 });
}
async function composioListApps(repo, branch, token, userIdHint) {
  const apiKey = await _composioApiKey(repo, branch, token);
  if (!apiKey) {
    const consumerKey = await _composioConsumerApiKey(repo, branch, token);
    if (consumerKey) {
      return { apps: [], total: 0, connected_count: 0, pending_count: 0, catalog_error: 'Para ver y conectar apps en el panel necesitas añadir también una API key del Dashboard de Composio (ak_). La key consumer ck_ solo sirve para el MCP del agente.', connected_error: null, needs_rest_key: true, key_mode: _composioKeyKind(consumerKey) };
    }
    throw new Error('Composio no está conectado (falta API key). Conéctalo primero.');
  }

  // Shared user_id between panel and agent (defaults to "default" → matches
  // Composio's implicit user_id for meta-tools called from the agent MCP).
  const user_id = await _composioUserId(repo, branch, token, userIdHint);

  let catalog;
  try {
    try {
      catalog = await _composioSessionToolkits(apiKey, user_id);
    } catch {
      catalog = await _composioPaginatedVersioned(v => `/api/${v}/toolkits?sort_by=usage&include_deprecated=false`, { apiKey, limit: 1000, maxPages: 10 });
    }
  } catch (e) {
    throw new Error('No se pudo cargar el catálogo actual de Composio: ' + (e.message || e));
  }

  // Scope connected_accounts to the SAME user_id so the panel shows the
  // accounts the agent actually sees from its MCP context. Fall back to the
  // unscoped list if the filter is not supported by the current API version.
  let connected = [];
  let connected_error = null;
  try {
    const r = await _composioPaginatedVersioned(
      v => `/api/${v}/connected_accounts?user_ids=${encodeURIComponent(user_id)}`,
      { apiKey, limit: 1000, maxPages: 10 }
    );
    connected = r.items;
  } catch (e1) {
    try {
      const r = await _composioPaginatedVersioned(v => `/api/${v}/connected_accounts`, { apiKey, limit: 1000, maxPages: 10 });
      connected = r.items.filter(c => {
        const uid = String(c.user_id || c.userId || c.entity_id || c.entityId || '').toLowerCase();
        return !uid || uid === user_id;
      });
    } catch (e2) {
      connected_error = String(e2.message || e2);
    }
  }

  const connByToolkit = new Map();
  for (const c of connected) {
    const slug = _composioSlugFromConnection(c);
    if (!slug) continue;
    const item = _composioConnectionItem(c);
    if (!item) continue;
    if (!connByToolkit.has(slug)) connByToolkit.set(slug, []);
    connByToolkit.get(slug).push(item);
  }

  const seen = new Set();
  const out = catalog.items.map(a => _composioNormalizeToolkit(a, connByToolkit))
    .filter(a => a.slug && !seen.has(a.slug) && seen.add(a.slug))
    .sort((a,b) => Number(b.connected) - Number(a.connected) || Number(b.pending) - Number(a.pending) || a.name.localeCompare(b.name));

  return {
    apps: out,
    total: out.length,
    connected_count: out.filter(x=>x.connected).length,
    pending_count: out.filter(x=>x.pending).length,
    catalog_error: null,
    connected_error,
    needs_rest_key: false,
    key_mode: _composioKeyKind(apiKey),
    user_id
  };
}
function _composioExtractAuthConfigId(r) {
  return r?.auth_config?.id || r?.data?.auth_config?.id || r?.authConfig?.id
      || r?.auth_config?.nanoid || r?.authConfig?.nanoid || r?.nanoid || r?.nano_id
      || r?.id || r?.data?.id || r?.data?.nanoid || r?.auth_config_id || r?.authConfigId || null;
}
function _composioExtractRedirectUrl(r) {
  const candidates = [
    r?.redirect_url, r?.redirectUrl, r?.data?.redirect_url, r?.data?.redirectUrl,
    r?.connection_request?.redirect_url, r?.connectionRequest?.redirectUrl,
    r?.connection?.redirect_url, r?.connection?.redirectUrl,
    r?.connected_account?.redirect_url, r?.connected_account?.redirectUrl,
    r?.connectionData?.redirectUrl, r?.connectionData?.redirect_url,
    r?.connectionData?.val?.redirectUrl, r?.connectionData?.val?.redirect_url,
    r?.state?.val?.redirectUrl, r?.state?.val?.redirect_url,
    r?.auth_url, r?.authUrl, r?.oauth_url, r?.oauthUrl
  ].filter(Boolean);
  for (const raw of candidates) {
    const url = _composioNormalizeRedirectUrl(raw);
    if (url && !_composioIsLegacyDashboardUrl(url)) return url;
  }
  return null;
}
function _composioExtractConnectedAccountId(r) {
  return r?.connected_account_id || r?.connectedAccountId || r?.connected_account?.id
      || r?.data?.connected_account_id || r?.data?.connectedAccountId || r?.data?.id
      || r?.connection?.id || r?.id || null;
}
function _composioIsLegacyDashboardUrl(url) {
  try {
    const u = new URL(String(url));
    return ['app.composio.dev','platform.composio.dev'].includes(u.hostname) || /old|legacy/i.test(u.hostname + u.pathname);
  } catch { return false; }
}
function _composioNormalizeRedirectUrl(raw) {
  try {
    const u = new URL(String(raw));
    if (['app.composio.dev','platform.composio.dev'].includes(u.hostname) && /^\/link\//i.test(u.pathname)) {
      u.hostname = 'connect.composio.dev';
      u.protocol = 'https:';
    }
    return u.toString();
  } catch { return raw ? String(raw) : null; }
}
function _composioSafeUserId(userIdHint) {
  // Default to Composio's own default user ("default") so connections created
  // by the agent's MCP meta-tools (which use "default" implicitly) are visible
  // to the panel, and apps connected from the panel are usable by the agent.
  return String(userIdHint || 'default').toLowerCase().replace(/[^a-z0-9_.@-]+/g, '_').slice(0, 120) || 'default';
}
async function _composioUserId(repo, branch, token, hint) {
  // Priority: explicit hint > stored user_id in composio.json > env > "default".
  if (hint) return _composioSafeUserId(hint);
  try {
    const tokFile = await _composioTokenFile(repo, branch, token);
    if (tokFile.user_id) return _composioSafeUserId(tokFile.user_id);
  } catch {}
  if (process.env.COMPOSIO_USER_ID) return _composioSafeUserId(process.env.COMPOSIO_USER_ID);
  return 'default';
}
async function _composioSetUserId(repo, branch, token, userId) {
  const tokPath = `${DIR_TOKENS}/composio.json`;
  const tokFile = await readJson(repo, branch, tokPath, token, {}) || {};
  tokFile.user_id = _composioSafeUserId(userId);
  await writeJson(repo, branch, tokPath, tokFile, `mcp: composio user_id ${tokFile.user_id}`, token);
  return tokFile.user_id;
}
function _composioCallbackUrl(origin, slug) {
  const base = (origin || _baseUrl() || '').replace(/\/$/, '');
  if (!base) return undefined;
  const u = new URL(base + '/api/admin-mcp');
  u.searchParams.set('action', 'composio_callback');
  u.searchParams.set('slug', slug);
  return u.toString();
}
async function _composioFindAuthConfig(apiKey, slug) {
  const query = `toolkit_slug=${encodeURIComponent(slug)}&limit=100`;
  for (const version of COMPOSIO_API_VERSIONS) {
    try {
      const res = await _composioApi(`/api/${version}/auth_configs?${query}`, { apiKey });
      const items = _composioPickItems(res);
      const found = items.find(x => !x.is_disabled && !x.isDisabled && (x.auth_config?.is_composio_managed || x.is_composio_managed || x.auth_config?.type === 'use_composio_managed_auth')) || items[0];
      const id = found ? _composioExtractAuthConfigId(found) : null;
      if (id) return id;
    } catch {}
  }
  return null;
}
async function _composioGetOrCreateAuthConfig(repo, branch, token, apiKey, slug) {
  const tokPath = `${DIR_TOKENS}/composio.json`;
  const tokFile = await readJson(repo, branch, tokPath, token, {}) || {};
  tokFile.auth_configs = tokFile.auth_configs || {};
  if (tokFile.auth_configs[slug]) return tokFile.auth_configs[slug];

  let authConfigId = await _composioFindAuthConfig(apiKey, slug);
  if (!authConfigId) {
    const body = {
      toolkit: { slug },
      auth_config: {
        type: 'use_composio_managed_auth',
        credentials: {},
        restrict_to_following_tools: []
      }
    };
    try {
      const r = await _composioTryVersioned(v => `/api/${v}/auth_configs`, { method:'POST', apiKey, body });
      authConfigId = _composioExtractAuthConfigId(r.data);
    } catch (e) {
      authConfigId = await _composioFindAuthConfig(apiKey, slug);
      if (!authConfigId) throw e;
    }
  }
  if (!authConfigId) throw new Error(`Composio no devolvió auth_config_id para ${slug}`);
  tokFile.auth_configs[slug] = authConfigId;
  await writeJson(repo, branch, tokPath, tokFile, `mcp: composio auth_config ${slug}`, token);
  return authConfigId;
}
function _composioExtractSessionId(r) {
  return r?.session_id || r?.sessionId || r?.id || r?.data?.session_id || r?.data?.sessionId || null;
}
async function _composioSessionAuthorize(apiKey, slug, user_id, callback_url) {
  const sessionBody = {
    user_id,
    manage_connections: { enable: true, enable_connection_removal: true, enable_wait_for_connections: true }
  };
  const session = await _composioTryVersioned(v => `/api/${v}/tool_router/session`, { method:'POST', apiKey, body: sessionBody });
  const sessionId = _composioExtractSessionId(session.data);
  if (!sessionId) throw new Error('Composio no devolvió session_id para autorizar la app.');
  const linkBody = {
    toolkit: slug,
    alias: `${user_id}_${slug}`.replace(/[^a-z0-9_.@-]+/gi, '_').slice(0, 160),
    ...(callback_url ? { callback_url } : {})
  };
  const r = await _composioTryVersioned(v => `/api/${v}/tool_router/session/${encodeURIComponent(sessionId)}/link`, { method:'POST', apiKey, body: linkBody });
  const redirect_url = _composioExtractRedirectUrl(r.data);
  const connected_account_id = _composioExtractConnectedAccountId(r.data);
  if (!redirect_url) throw new Error('Composio creó la sesión de app pero no devolvió redirect_url. Respuesta: ' + JSON.stringify(r.data || {}).slice(0, 220));
  return { ok:true, redirect_url, connected_account_id, user_id, session_id: sessionId, path: r.path, flow:'tool_router_session_authorize' };
}
async function composioInitiateConnect(repo, branch, token, slug, userIdHint, callbackOrigin) {
  const apiKey = await _composioApiKey(repo, branch, token);
  if (!apiKey) throw new Error('Para conectar apps desde el panel necesitas una API key ak_ del Dashboard de Composio. La ck_ consumer solo activa el MCP del agente. Pega la ak_ en Conectores MCP → Composio sin borrar la ck_.');
  slug = String(slug||'').toLowerCase().trim();
  if (!slug) throw new Error('toolkit slug requerido');
  const user_id = await _composioUserId(repo, branch, token, userIdHint);

  const callback_url = _composioCallbackUrl(callbackOrigin, slug);
  try {
    return await _composioSessionAuthorize(apiKey, slug, user_id, callback_url);
  } catch (sessionErr) {
    // Current Composio docs recommend session.authorize() for app dashboards.
    // Keep the auth_config/link path as compatibility fallback for projects where
    // tool_router/session is not enabled yet.
  }

  const auth_config_id = await _composioGetOrCreateAuthConfig(repo, branch, token, apiKey, slug);
  const linkBody = {
    auth_config_id,
    user_id,
    alias: `${user_id}_${slug}`.replace(/[^a-z0-9_.@-]+/gi, '_').slice(0, 160),
    ...(callback_url ? { callback_url } : {})
  };

  try {
    const r = await _composioTryVersioned(v => `/api/${v}/connected_accounts/link`, { method:'POST', apiKey, body: linkBody });
    const redirect_url = _composioExtractRedirectUrl(r.data);
    const connected_account_id = _composioExtractConnectedAccountId(r.data);
    if (!redirect_url) {
      throw new Error('Composio creó la sesión pero no devolvió redirect_url. Respuesta: ' + JSON.stringify(r.data || {}).slice(0, 220));
    }
    return { ok:true, redirect_url, connected_account_id, auth_config_id, user_id, path: r.path };
  } catch (e) {
    // If the account is already active, treat reconnect as a success and let
    // the live dashboard show it instead of leaving a stale red error.
    try {
      const accounts = await _composioPaginatedVersioned(v => `/api/${v}/connected_accounts?toolkit_slugs=${encodeURIComponent(slug)}&user_ids=${encodeURIComponent(user_id)}`, { apiKey, limit: 100, maxPages: 2 });
      const active = accounts.items.find(c => _composioIsActiveStatus(c.status || c.state?.val?.status || c.state?.status));
      if (active) return { ok:true, already_connected:true, connected_account_id: _composioExtractConnectedAccountId(active), auth_config_id, user_id };
    } catch {}
    return {
      ok:false,
      error: String(e.message || e),
      manual_url: 'https://dashboard.composio.dev/connect-apps'
    };
  }
}

async function composioDisconnectApp(repo, branch, token, connectedAccountId) {
  const apiKey = await _composioApiKey(repo, branch, token);
  if (!apiKey) throw new Error('Composio no está conectado');
  if (!connectedAccountId) throw new Error('connected_account_id requerido');
  await _composioTryVersioned(v => `/api/${v}/connected_accounts/${encodeURIComponent(connectedAccountId)}`, { method: 'DELETE', apiKey });
  return { ok: true };
}
async function _composioListApps(repo, branch, token, cfg) {
  const apiKey = await _composioApiKey(repo, branch, token);
  if (!apiKey) return { items: [], error: new Error('Composio API key missing'), path: null };
  try {
    const r = await _composioPaginatedVersioned(v => `/api/${v}/toolkits?sort_by=usage&include_deprecated=false`, { apiKey, limit: 1000, maxPages: 10 });
    return { items: r.items, error: null, path: r.path };
  } catch (e) {
    return { items: [], error: e, path: null };
  }
}
async function composioConnect(repo, branch, token, apiKey) {
  if (!apiKey || String(apiKey).trim().length < 8) throw new Error('Composio: API key vacía o inválida');
  apiKey = String(apiKey).trim();
  const keyKind = _composioKeyKind(apiKey);
  const id = 'composio';
  const tokPath = `${DIR_TOKENS}/${id}.json`;
  const tokFile = await readJson(repo, branch, tokPath, token, {}) || {};
  let consumerKey = decryptSecret(tokFile.consumer_api_key_enc) || decryptSecret(tokFile.connect_api_key_enc);
  let restKey = decryptSecret(tokFile.rest_api_key_enc) || decryptSecret(tokFile.project_api_key_enc);
  const legacyKey = decryptSecret(tokFile.api_key_enc);
  if (!consumerKey && legacyKey && _composioKeyKind(legacyKey) === 'consumer') consumerKey = legacyKey;
  if (!restKey && legacyKey && _composioKeyKind(legacyKey) !== 'consumer') restKey = legacyKey;
  if (keyKind === 'consumer') consumerKey = apiKey;
  else if (keyKind === 'project') restKey = apiKey;
  else if (!consumerKey) consumerKey = apiKey;
  else restKey = apiKey;

  let cfg = await getConnector(repo, branch, token, id) || {};
  cfg = {
    ..._stripPrivate(cfg),
    id,
    name: cfg.name || 'Composio',
    icon: cfg.icon || '🟣',
    mcp_url: COMPOSIO_CONNECT_MCP_URL,
    virtual_platform: null,
    auth: {
      type: 'api_key_header',
      api_key_header_name: COMPOSIO_CONNECT_HEADER,
      api_key_masked: maskKey(consumerKey || restKey || apiKey),
      key_mode: keyKind,
      // Estado de AMBAS claves para que la UI no confunda ck_ y ak_ nunca más:
      keys: {
        consumer: consumerKey ? { present:true, masked: maskKey(consumerKey) } : { present:false },
        rest:     restKey     ? { present:true, masked: maskKey(restKey) }     : { present:false }
      }
    },
    status: 'connecting',
    tools_cache: (cfg.tools_cache && cfg.tools_cache.length) ? cfg.tools_cache : COMPOSIO_CONNECT_META_TOOLS
  };

  if (consumerKey) tokFile.consumer_api_key_enc = encryptSecret(consumerKey);
  if (restKey) tokFile.rest_api_key_enc = encryptSecret(restKey);
  // Legacy slot: keep it aligned with the MCP (consumer) key only. Storing the
  // ak_ here used to leak project keys into the x-consumer-api-key header.
  tokFile.api_key_enc = encryptSecret(consumerKey || restKey || apiKey);
  tokFile.auth_configs = tokFile.auth_configs || {};
  await writeJson(repo, branch, tokPath, tokFile, `mcp: composio key (${keyKind})`, token);
  await writeConnectorJson(repo, branch, cfg, `mcp: composio init`, token);

  // A fresh key means any warm in-memory session is void.
  _sessDrop(id);

  try {
    await mcpInitialize(repo, branch, token, cfg, { fresh: true });
    const tools = await mcpListTools(repo, branch, token, cfg);
    cfg.tools_cache = (tools && tools.length) ? tools : COMPOSIO_CONNECT_META_TOOLS;
    cfg.status = 'connected';
    cfg.last_connected = new Date().toISOString();
    cfg.last_error = '';
    cfg.last_warning = tools?.length ? '' : 'Composio Connect no devolvió tools/list; se muestran las 7 meta-herramientas oficiales.';
    cfg.last_source = COMPOSIO_CONNECT_MCP_URL;
    await writeConnectorJson(repo, branch, cfg, `mcp: composio connected (${(cfg.tools_cache||[]).length} tools)`, token);
    return _publicConnector(cfg);
  } catch (e) {
    // Composio Connect can still be usable even if an MCP client cache probe
    // fails. Validate the REST key and keep the dashboard/tools healthy.
    try {
      await composioListApps(repo, branch, token);
      cfg.tools_cache = COMPOSIO_CONNECT_META_TOOLS;
      cfg.status = 'connected';
      cfg.last_connected = new Date().toISOString();
      cfg.last_error = '';
      cfg.last_warning = `MCP probe omitido: ${String(e.message||e).slice(0,180)}`;
      cfg.last_source = COMPOSIO_CONNECT_MCP_URL;
      await writeConnectorJson(repo, branch, cfg, `mcp: composio connected fallback`, token);
      return _publicConnector(cfg);
    } catch (restErr) {
      cfg.status = 'failed';
      cfg.last_error = `Composio error: ${String(restErr.message || e.message || restErr || e).slice(0,240)}`;
      cfg.tools_cache = (cfg.tools_cache && cfg.tools_cache.length) ? cfg.tools_cache : COMPOSIO_CONNECT_META_TOOLS;
      await writeConnectorJson(repo, branch, cfg, `mcp: composio failed`, token);
      const err = new Error(cfg.last_error);
      err.connector = _publicConnector(cfg);
      throw err;
    }
  }
}

/* v47.2 — one-shot health report for the double-auth Composio setup.
   Answers, separately and truthfully: ¿funciona el MCP del agente (ck_)?
   ¿funciona el panel REST (ak_)? ¿qué falta o qué hay que cambiar? */
async function composioStatus(repo, branch, token) {
  const tokFile = await _composioTokenFile(repo, branch, token);
  const legacy = decryptSecret(tokFile.api_key_enc);
  let consumer = decryptSecret(tokFile.consumer_api_key_enc) || decryptSecret(tokFile.connect_api_key_enc) || null;
  let rest = decryptSecret(tokFile.rest_api_key_enc) || decryptSecret(tokFile.project_api_key_enc) || null;
  if (!consumer && legacy && _composioKeyKind(legacy) === 'consumer') consumer = legacy;
  if (!rest && legacy && _composioKeyKind(legacy) !== 'consumer') rest = legacy;
  if (!consumer && process.env.COMPOSIO_CONSUMER_API_KEY) consumer = process.env.COMPOSIO_CONSUMER_API_KEY;
  if (!rest) { for (const n of ['COMPOSIO_PROJECT_API_KEY','COMPOSIO_REST_API_KEY','COMPOSIO_API_KEY']) { if (process.env[n] && _composioKeyKind(process.env[n]) !== 'consumer') { rest = process.env[n]; break; } } }

  const out = {
    ok: true,
    user_id: await _composioUserId(repo, branch, token, null),
    consumer_key: consumer ? { present:true, masked: maskKey(consumer), kind: _composioKeyKind(consumer) } : { present:false },
    rest_key: rest ? { present:true, masked: maskKey(rest), kind: _composioKeyKind(rest) } : { present:false },
    mcp: null, rest: null, advice: []
  };

  // Probe 1 — MCP del agente (connect.composio.dev/mcp con x-consumer-api-key)
  const cfg = await getConnector(repo, branch, token, 'composio');
  if (cfg && cfg.mcp_url) {
    try {
      await mcpInitialize(repo, branch, token, cfg, { fresh: true });
      const tools = await mcpListTools(repo, branch, token, cfg);
      out.mcp = { ok:true, tools_count: (tools||[]).length || COMPOSIO_CONNECT_META_TOOLS.length };
    } catch (e) { out.mcp = { ok:false, error: String(e.message||e).slice(0,240) }; }
  } else {
    out.mcp = { ok:false, error: 'Conector composio no existe todavía. Pega tu key ck_ para crearlo.' };
  }

  // Probe 2 — REST del panel (backend.composio.dev con x-api-key)
  if (rest) {
    try {
      await _composioTryVersioned(v => `/api/${v}/toolkits?limit=1`, { apiKey: rest });
      out.rest = { ok:true };
    } catch (e) { out.rest = { ok:false, error: String(e.message||e).slice(0,240) }; }
  } else {
    out.rest = { ok:false, error: 'Sin API key ak_ del Dashboard.' };
  }

  if (!out.consumer_key.present) out.advice.push('Añade una key ck_ (Composio → AI Clients) para las meta-tools MCP del agente.');
  if (out.consumer_key.present && out.consumer_key.kind !== 'consumer') out.advice.push('La key guardada como consumer no empieza por ck_; el MCP del agente puede fallar. Pega una ck_ real.');
  if (!out.rest_key.present) out.advice.push('Añade una key ak_ (dashboard.composio.dev → Settings → API Keys) para catálogo y conexión de apps.');
  if (out.mcp && !out.mcp.ok && out.consumer_key.present) out.advice.push('El MCP del agente falla con la ck_ actual: regenera la key en Composio → AI Clients y vuelve a pegarla.');
  if (out.rest && !out.rest.ok && out.rest_key.present) out.advice.push('El REST del panel falla con la ak_ actual: regenera la key en el Dashboard y vuelve a pegarla.');
  if (out.mcp?.ok && out.rest?.ok) out.advice.push('Todo operativo: agente (ck_) y panel (ak_) funcionando con user_id "' + out.user_id + '".');
  return out;
}

/* v47.2 — generic live probe for any connector, with human reasons. */
async function diagConnector(repo, branch, token, id) {
  const cfg = await getConnector(repo, branch, token, id);
  if (!cfg) throw new Error('Conector no encontrado: ' + id);
  const report = { id: cfg.id, name: cfg.name, mcp_url: cfg.mcp_url, auth_type: cfg.auth?.type || 'none', steps: [] };
  try {
    await mcpInitialize(repo, branch, token, cfg, { fresh: true });
    report.steps.push({ step:'initialize', ok:true, protocol: _sessGet(cfg.id)?.protocolVersion || null, session: !!_sessGet(cfg.id)?.sid });
  } catch (e) {
    report.steps.push({ step:'initialize', ok:false, error: String(e.message||e).slice(0,300) });
    report.ok = false;
    cfg.status = 'failed'; cfg.last_error = String(e.message||e).slice(0,240);
    try { await writeConnectorJson(repo, branch, cfg, `mcp: diag failed ${cfg.id}`, token); } catch {}
    return report;
  }
  try {
    const tools = await mcpListTools(repo, branch, token, cfg);
    report.steps.push({ step:'tools/list', ok:true, tools_count: tools.length });
    report.ok = true;
    cfg.tools_cache = tools.length ? tools : cfg.tools_cache;
    cfg.status = 'connected'; cfg.last_error = ''; cfg.last_connected = new Date().toISOString();
    try { await writeConnectorJson(repo, branch, cfg, `mcp: diag ok ${cfg.id}`, token); } catch {}
  } catch (e) {
    report.steps.push({ step:'tools/list', ok:false, error: String(e.message||e).slice(0,300) });
    report.ok = false;
  }
  return report;
}
async function _composioVirtualCall(repo, branch, token, cfg, name, args) {
  const action_id = args?.action_id;
  if (!action_id) throw new Error('Composio virtual tool requires {action_id, parameters}');
  for (const path of [
    `/api/v3.1/actions/${encodeURIComponent(action_id)}/execute`,
    `/api/v3/actions/${encodeURIComponent(action_id)}/execute`
  ]) {
    try {
      const apiKey = await _composioApiKey(repo, branch, token);
      const data = await _composioApi(path, { method:'POST', apiKey, body: { input: args.parameters || {}, arguments: args.parameters || {} } });
      return { content: [{ type:'text', text: JSON.stringify(data) }] };
    } catch (e) { /* try next */ }
  }
  throw new Error('Composio execute failed for action_id=' + action_id);
}

/* ====================== Connections Hub (v47.2) ======================
   Catálogo curado + overrides investigados por IA + instalación 1-click,
   packs de golpe, suites, import/export JSON y registro Smithery.
   Editable por usuario Y por agente. Los secretos siguen el mismo camino
   cifrado de siempre (DIR_TOKENS, AES-256-GCM). */

async function _hubOverrides(repo, branch, token) {
  const out = {};
  const entries = await ghListDir(repo, branch, OVERRIDES_DIR, token);
  for (const e of entries) {
    if (e.type !== 'file' || !/\.json$/i.test(e.name)) continue;
    try {
      const o = await readJson(repo, branch, `${OVERRIDES_DIR}/${e.name}`, token, null);
      if (o) out[e.name.replace(/\.json$/i,'')] = o;
    } catch {}
  }
  return out;
}
function _hubMergeEntry(entry, override) {
  if (!override) return entry;
  const e = { ...entry, override_meta: { researched_at: override.researched_at || null, has_pending: !!override.pending, sources: override.sources || [] } };
  const ap = override.applied;
  if (ap) {
    if (ap.docs_url) e.docs_url = ap.docs_url;
    if (ap.notes) e.research_notes = ap.notes;
    const method = {};
    if (ap.mcp_url) { method.kind = 'remote_mcp'; method.mcp_url = ap.mcp_url; method.auth = ap.auth || { type:'none' }; }
    else if (ap.mcp_url_template) { method.kind = 'url_template'; method.mcp_url_template = ap.mcp_url_template; method.key_help = ap.key_help || ''; }
    if (method.kind) { method.source = 'research'; method.notes = ap.notes || ''; e.methods = [method, ...(entry.methods || [])]; }
    if (ap.key_help && e.methods?.[0]) e.methods[0].key_help = e.methods[0].key_help || ap.key_help;
    if (ap.setup_steps) e.setup_steps = ap.setup_steps;
  }
  if (override.pending) e.pending_suggestion = override.pending;
  return e;
}
async function hubCatalog(repo, branch, token, query) {
  const [overrides, connectors] = await Promise.all([
    _hubOverrides(repo, branch, token).catch(() => ({})),
    listConnectors(repo, branch, token).catch(() => [])
  ]);
  const connById = new Map(connectors.map(c => [c.id, c]));
  const custom = Object.keys(overrides)
    .filter(id => !CATALOG.some(e => e.id === id) && overrides[id]?.custom_entry)
    .map(id => ({ id, name: overrides[id].custom_entry.name || id, icon: overrides[id].custom_entry.icon || '🧩',
      category: overrides[id].custom_entry.category || 'personalizados', description: overrides[id].custom_entry.description || '',
      tags: overrides[id].custom_entry.tags || [], methods: [], custom: true }));
  let items = CATALOG.concat(custom).map(e => {
    const merged = _hubMergeEntry(e, overrides[e.id]);
    const conn = connById.get(e.id) || (e.alias_of ? connById.get(e.alias_of) : null)
      || (e.methods?.[0]?.kind === 'native_composio' ? connById.get('composio') : null);
    merged.installed = !!conn;
    merged.install_status = conn?.status || null;
    merged.tools_count = conn ? (conn.tools_cache || []).length : 0;
    return merged;
  });
  items = searchCatalog(items, query);
  return {
    items,
    packs: PACKS.map(p => ({ ...p, installed_count: p.items.filter(id => connById.has(id)).length })),
    suites: SUITES,
    connectors: connectors.map(c => ({ id: c.id, name: c.name, icon: c.icon, status: c.status, tools_count: (c.tools_cache||[]).length, mcp_url: c.mcp_url, catalog_id: c.catalog_id || null, last_error: c.last_error || '' }))
  };
}

async function _hubFindEntry(repo, branch, token, catalog_id) {
  const base = CATALOG.find(e => e.id === catalog_id) || null;
  const overrides = await _hubOverrides(repo, branch, token).catch(() => ({}));
  if (base) return _hubMergeEntry(base, overrides[catalog_id]);
  const o = overrides[catalog_id];
  if (o?.custom_entry) return _hubMergeEntry({ id: catalog_id, name: o.custom_entry.name || catalog_id, icon: o.custom_entry.icon || '🧩', methods: [] }, o);
  return null;
}

async function hubInstall(repo, branch, token, { catalog_id, method_index, api_key, url, redirect_origin }) {
  const entry = await _hubFindEntry(repo, branch, token, safeId(catalog_id));
  if (!entry) throw new Error('Entrada de catálogo desconocida: ' + catalog_id);
  const method = (entry.methods || [])[Number(method_index) || 0] || (entry.methods || [])[0];
  const built = buildConnectorFromCatalog(entry, method, { api_key, url });

  if (built.needs === 'composio') {
    const r = await composioInitiateConnect(repo, branch, token, built.toolkit, null, redirect_origin || '');
    return { ok: r.ok !== false, via: 'composio', toolkit: built.toolkit, ...r };
  }
  if (built.needs === 'native_composio') {
    return { ok:false, needs:'composio_keys', message:'Pega tu ck_ (y opcionalmente ak_) en el panel de Composio o usa add_external_platform.' };
  }
  if (built.needs === 'registry') {
    return { ok:false, needs:'registry', message:'Usa hub_search_smithery para buscar el servidor y añadirlo.' };
  }
  if (built.needs === 'api_only') {
    return { ok:false, needs:'api_only', docs_url: built.docs_url, message:'Este servicio no expone MCP remoto: úsalo con register_tool/http_request. Docs: ' + (built.docs_url || 's/d') };
  }
  if (built.needs === 'api_key') return { ok:false, needs:'api_key', key_help: built.key_help || entry.methods?.[0]?.key_help || '', catalog_id: entry.id };
  if (built.needs === 'url') return { ok:false, needs:'url', url_hint: built.url_hint || '', catalog_id: entry.id };

  // Save connector (encrypts api_key_value into DIR_TOKENS via saveConnector).
  const saved = await saveConnector(repo, branch, token, built.connector, `hub: install ${entry.id}`);

  if (built.needs === 'oauth') {
    const cfgFull = await getConnector(repo, branch, token, saved.id);
    const r = await getAuthUrl(repo, branch, token, cfgFull, redirect_origin || '');
    return { ok:true, needs_oauth:true, connector: _publicConnector(saved), ...r };
  }
  // No auth / api key ya puesta → probar conexión al vuelo.
  try {
    const cfgFull = await getConnector(repo, branch, token, saved.id);
    await mcpInitialize(repo, branch, token, cfgFull, { fresh: true });
    const tools = await mcpListTools(repo, branch, token, cfgFull);
    cfgFull.tools_cache = tools;
    cfgFull.status = 'connected';
    cfgFull.last_connected = new Date().toISOString();
    cfgFull.last_error = '';
    await writeConnectorJson(repo, branch, cfgFull, `hub: connected ${cfgFull.id}`, token);
    return { ok:true, connected:true, connector: _publicConnector(cfgFull), tools_count: tools.length };
  } catch (e) {
    return { ok:true, connected:false, connector: _publicConnector(saved), warning: 'Guardado, pero la conexión de prueba falló: ' + String(e.message||e).slice(0,200) };
  }
}

async function hubInstallPack(repo, branch, token, { pack_id, keys = {}, urls = {}, redirect_origin }) {
  const pack = PACKS.find(p => p.id === pack_id);
  if (!pack) throw new Error('Pack desconocido: ' + pack_id);
  const results = [];
  for (const id of pack.items) {
    try {
      const r = await hubInstall(repo, branch, token, { catalog_id: id, api_key: keys[id], url: urls[id], redirect_origin });
      results.push({ id, ...r });
    } catch (e) {
      results.push({ id, ok:false, error: String(e.message||e).slice(0,200) });
    }
  }
  return {
    ok: true, pack: pack.id,
    connected: results.filter(r => r.connected || r.redirect_url || r.needs_oauth).length,
    results
  };
}

async function hubImportJson(repo, branch, token, { json, auto_connect = true }) {
  const { servers, skipped } = parseImportedJson(json);
  const results = [];
  for (const s of servers) {
    try {
      const cfg = { id: safeId(s.name), name: s.name, icon: '🧩', mcp_url: s.mcp_url, auth: s.auth, status: 'disconnected', imported: true };
      const saved = await saveConnector(repo, branch, token, cfg, `hub: import ${cfg.id}`);
      let connected = false, warning = null, tools_count = 0;
      if (auto_connect) {
        try {
          const cfgFull = await getConnector(repo, branch, token, saved.id);
          await mcpInitialize(repo, branch, token, cfgFull, { fresh: true });
          const tools = await mcpListTools(repo, branch, token, cfgFull);
          cfgFull.tools_cache = tools; cfgFull.status = 'connected'; cfgFull.last_connected = new Date().toISOString();
          await writeConnectorJson(repo, branch, cfgFull, `hub: import connected ${cfgFull.id}`, token);
          connected = true; tools_count = tools.length;
        } catch (e) { warning = String(e.message||e).slice(0,180); }
      }
      results.push({ id: saved.id, name: s.name, ok:true, connected, tools_count, ...(warning?{warning}:{}) });
    } catch (e) {
      results.push({ name: s.name, ok:false, error: String(e.message||e).slice(0,200) });
    }
  }
  return { ok:true, imported: results.filter(r=>r.ok).length, results, skipped };
}

async function hubExport(repo, branch, token) {
  const connectors = await listConnectors(repo, branch, token);
  const mcpServers = {};
  for (const c of connectors) {
    if (!c.mcp_url) continue;
    const s = { url: c.mcp_url };
    if (c.auth?.type === 'api_key_header') s.headers = { [c.auth.api_key_header_name || 'Authorization']: '<TU_API_KEY>' };
    if (c.auth?.type === 'oauth2') s.note = 'OAuth: reconectar desde el nuevo cliente';
    mcpServers[c.id] = s;
  }
  return { ok:true, mcpServers, count: Object.keys(mcpServers).length };
}

async function hubSearchSmithery({ q, api_key }) {
  const key = api_key || process.env.SMITHERY_API_KEY || '';
  const url = 'https://registry.smithery.ai/servers?pageSize=24&q=' + encodeURIComponent(String(q||'').slice(0,120));
  const r = await fetch(url, { headers: { 'Accept':'application/json', ...(key ? { 'Authorization': 'Bearer ' + key } : {}) } });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Smithery registry ${r.status}: ${String(data?.message || data?.error || '').slice(0,160) || 'error'}${r.status===401?' — añade tu Smithery API key (smithery.ai → API keys) o SMITHERY_API_KEY en Vercel.':''}`);
  const servers = (data.servers || data.items || []).map(s => ({
    qualifiedName: s.qualifiedName || s.qualified_name || s.name,
    name: s.displayName || s.display_name || s.qualifiedName || s.name,
    description: String(s.description||'').slice(0,200),
    homepage: s.homepage || null,
    useCount: s.useCount || s.use_count || 0,
    mcp_url: `https://server.smithery.ai/${encodeURIComponent(s.qualifiedName || s.qualified_name || s.name)}/mcp`
  })).filter(s => s.qualifiedName);
  return { ok:true, servers, needs_key: !key };
}

/* ---- Investigación con IA (auto-mejora segura del catálogo) ----
   Usa el proveedor/modelo por defecto de la última conversación (lo envía el
   frontend/agente) + búsqueda web para redescubrir la forma de conexión
   actual de una herramienta. La sugerencia pasa por sanitizeResearchSuggestion
   (solo campos de datos, solo https) y queda PENDIENTE hasta aplicarse. */
async function hubResearch(repo, branch, token, { catalog_id, name, provider, model, user_keys = {} }) {
  const id = safeId(catalog_id || name);
  if (!id) throw new Error('Falta catalog_id o name');
  let entry = await _hubFindEntry(repo, branch, token, id);
  if (!entry) entry = { id, name: name || id, methods: [] };

  let ai = null;
  try { ai = await import('./admin-ai.js'); } catch (e) { throw new Error('No se pudo cargar el módulo de IA: ' + e.message); }
  if (!ai.aiQuickInvoke || !ai.aiWebSearch) throw new Error('admin-ai.js no expone aiQuickInvoke/aiWebSearch (¿versión antigua desplegada?)');

  // 1) Búsquedas web actuales
  const year = new Date().getFullYear();
  const queries = [
    `${entry.name} MCP server remote URL`,
    `${entry.name} API authentication OAuth API key documentation ${year}`
  ];
  const found = [];
  for (const q of queries) {
    try {
      const r = await ai.aiWebSearch({ query: q, max_results: 5, userKeys: user_keys });
      if (r?.results) found.push(...r.results.map(x => ({ ...x, q })));
    } catch {}
  }
  // 2) Leer las 3 mejores páginas (docs primero)
  const seen = new Set(); const pages = [];
  const ranked = found.sort((a,b) => (/docs|developer|\.dev|github/.test(b.url)?1:0) - (/docs|developer|\.dev|github/.test(a.url)?1:0));
  for (const f of ranked) {
    try {
      const host = new URL(f.url).hostname;
      if (seen.has(host) || !/^https:/.test(f.url)) continue;
      seen.add(host);
      const text = await fetchPageText(f.url, 5000);
      if (text) pages.push(`### ${f.title} (${f.url})\n${text}`);
      if (pages.length >= 3) break;
    } catch {}
  }
  if (entry.docs_url && !seen.has((()=>{ try { return new URL(entry.docs_url).hostname; } catch { return ''; } })())) {
    const t = await fetchPageText(entry.docs_url, 5000);
    if (t) pages.unshift(`### Docs oficiales (${entry.docs_url})\n${t}`);
  }
  const findings = [
    found.slice(0, 10).map(f => `- ${f.title} — ${f.url}\n  ${f.snippet||''}`).join('\n'),
    pages.join('\n\n')
  ].join('\n\n');

  // 3) LLM del usuario (por defecto: el de su última conversación)
  if (!provider || !model) throw new Error('Indica provider y model (el Hub usa por defecto los de tu última conversación).');
  const prompt = buildResearchPrompt(entry, entry.methods, findings);
  const r = await ai.aiQuickInvoke({ provider, model }, user_keys, [
    { role:'system', content: prompt.system },
    { role:'user', content: prompt.user }
  ]);
  const suggestion = sanitizeResearchSuggestion(extractJsonObject(r.text));

  // 4) Guardar como PENDIENTE (nunca se aplica sola)
  const path = `${OVERRIDES_DIR}/${id}.json`;
  const cur = await readJson(repo, branch, path, token, {}) || {};
  cur.pending = suggestion;
  cur.researched_at = new Date().toISOString();
  cur.researched_by = `${provider}:${model}`;
  cur.sources = found.slice(0, 8).map(f => f.url);
  if (!CATALOG.some(e => e.id === id) && !cur.custom_entry) cur.custom_entry = { name: entry.name };
  await writeJson(repo, branch, path, cur, `hub: research ${id}`, token);
  return { ok:true, catalog_id: id, suggestion, sources: cur.sources, researched_by: cur.researched_by };
}

async function hubApplyResearch(repo, branch, token, { catalog_id, update_connector = false }) {
  const id = safeId(catalog_id);
  const path = `${OVERRIDES_DIR}/${id}.json`;
  const cur = await readJson(repo, branch, path, token, null);
  if (!cur?.pending) throw new Error('No hay sugerencia pendiente para ' + id);
  cur.applied = sanitizeResearchSuggestion(cur.pending); // re-sanitiza por si el archivo fue tocado a mano
  cur.applied_at = new Date().toISOString();
  delete cur.pending;
  await writeJson(repo, branch, path, cur, `hub: apply research ${id}`, token);

  let connector_updated = false;
  if (update_connector) {
    const cfg = await getConnector(repo, branch, token, id);
    if (cfg) {
      if (cur.applied.mcp_url) cfg.mcp_url = cur.applied.mcp_url;
      if (cur.applied.auth) cfg.auth = { ...(cfg.auth || {}), ...cur.applied.auth };
      cfg.tools_cache = []; // forzar re-descubrimiento con la nueva config
      _sessDrop(cfg.id);
      await writeConnectorJson(repo, branch, cfg, `hub: research applied to connector ${id}`, token);
      connector_updated = true;
    }
  }
  return { ok:true, catalog_id: id, applied: cur.applied, connector_updated };
}

/* ====================== Public agent-facing API (used by admin-ai.js) */
export async function agentListConnectors(repo, branch, token) {
  const list = await listConnectors(repo, branch, token);
  return list.map(c => ({ id:c.id, name:c.name, status:c.status, tools_count:(c.tools_cache||[]).length, mcp_url:c.mcp_url }));
}
export async function agentListTools(repo, branch, token, id) {
  const cfg = await getConnector(repo, branch, token, id);
  if (!cfg) throw new Error('Unknown connector: ' + id);
  let tools = cfg.tools_cache;
  if (!tools || tools.length === 0) {
    // mcpListTools ya gestiona initialize + recuperación de sesión.
    tools = await mcpListTools(repo, branch, token, cfg);
    cfg.tools_cache = tools;
    await _touchConnector(repo, branch, token, cfg, { force: true, reason: 'cache tools' });
  }
  return tools;
}
export async function agentCallTool(repo, branch, token, id, tool_name, tool_args) {
  const cfg = await getConnector(repo, branch, token, id);
  if (!cfg) throw new Error('Unknown connector: ' + id);
  // v47.2: SIEMPRE pasa por withMcpRecovery (dentro de mcpCallTool): garantiza
  // initialize en instancias frías y reintenta una vez si la sesión caducó.
  // Antes se saltaba initialize si tools_cache estaba caliente → fallos mudos.
  const out = await mcpCallTool(repo, branch, token, cfg, tool_name, tool_args);
  if (cfg.status !== 'connected') { cfg.status = 'connected'; cfg.last_error = ''; }
  await _touchConnector(repo, branch, token, cfg, { reason: `used ${tool_name}` });
  return out;
}
export async function agentComposioStatus(repo, branch, token) {
  return composioStatus(repo, branch, token);
}
export async function agentDiagConnector(repo, branch, token, id) {
  return diagConnector(repo, branch, token, id);
}
/* Hub para el agente: descubrir, instalar, importar e investigar conectores. */
export async function agentHubCatalog(repo, branch, token, query) {
  const r = await hubCatalog(repo, branch, token, query);
  return {
    items: r.items.map(e => ({ id:e.id, name:e.name, category:e.category, description:e.description,
      installed:e.installed, install_status:e.install_status, methods:(e.methods||[]).map(m => ({ kind:m.kind, auth_type:m.auth?.type||null, key_help:m.key_help||null, url_hint:m.url_hint||null })),
      docs_url:e.docs_url||null })),
    packs: r.packs.map(p => ({ id:p.id, name:p.name, items:p.items, installed_count:p.installed_count })),
  };
}
export async function agentHubInstall(repo, branch, token, args) {
  return hubInstall(repo, branch, token, args || {});
}
export async function agentHubImportJson(repo, branch, token, json, auto_connect = true) {
  return hubImportJson(repo, branch, token, { json, auto_connect });
}
export async function agentHubResearch(repo, branch, token, args) {
  return hubResearch(repo, branch, token, args || {});
}
export async function agentHubApplyResearch(repo, branch, token, args) {
  return hubApplyResearch(repo, branch, token, args || {});
}
export { completeOAuthCallback };

function _baseUrl() {
  return process.env.PUBLIC_URL
    || (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : '')
    || '';
}

/* ====================== HTTP handler */
/* v214 · JSON que se incrusta dentro de un <script>: sin `<`, `>`, `&` ni separadores de línea Unicode, para que un parámetro de la
   dirección no pueda cerrar la etiqueta y ejecutar código en la página de retorno. */
const jsonForScript = (o) => JSON.stringify(o).replace(/[<>&\u2028\u2029]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));

export default async function handler(req, res) {
  res.setHeader('Cache-Control','no-store');
  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Origin','*');
    res.setHeader('Access-Control-Allow-Methods','POST,GET,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers','authorization,content-type');
    return res.status(204).end();
  }

  const projectId = process.env.FIREBASE_PROJECT_ID;
  const allowed = (process.env.ADMIN_EMAILS || '').split(',').map(s=>s.trim().toLowerCase()).filter(Boolean);
  const ghToken = process.env.GITHUB_TOKEN;
  const repo = process.env.GITHUB_REPO;
  const branch = process.env.GITHUB_BRANCH || 'main';
  if (!projectId || !ghToken || !repo) return res.status(500).json({ error:'Server not configured' });

  // GET = oauth callback shortcut
  if (req.method === 'GET') {
    const url = new URL(req.url, 'http://x');
    if (url.searchParams.get('action') === 'composio_callback') {
      const status = url.searchParams.get('status') || '';
      const connected_account_id = url.searchParams.get('connected_account_id') || '';
      const slug = url.searchParams.get('slug') || '';
      const payload = { type:'composio_oauth_done', status, connected_account_id, slug };
      return res.status(200).setHeader('Content-Type','text/html').end(
        `<html><body style="font-family:system-ui;padding:32px"><h2>${status === 'failed' ? '⚠️ Conexión no completada' : '✅ App conectada'}</h2><p>Puedes cerrar esta ventana.</p><script>try{window.opener&&window.opener.postMessage(${jsonForScript(payload)},'*');}catch(e){};setTimeout(()=>window.close(),900)</script></body></html>`);
    }
    if (url.searchParams.get('action') === 'oauth_callback') {
      const code = url.searchParams.get('code'); const state = url.searchParams.get('state');
      try {
        const r = await completeOAuthCallback(repo, branch, ghToken, code, state);
        return res.status(200).setHeader('Content-Type','text/html').end(
          `<html><body style="font-family:system-ui;padding:32px"><h2>✅ Conector conectado</h2><p>Puedes cerrar esta ventana.</p><script>try{window.opener&&window.opener.postMessage(${jsonForScript({type:'mcp_oauth_done', ...r})},'*');}catch(e){};setTimeout(()=>window.close(),1500)</script></body></html>`);
      } catch (e) {
        return res.status(400).setHeader('Content-Type','text/html').end(
          `<html><body style="font-family:system-ui;padding:32px"><h2>❌ Error OAuth</h2><pre>${String(e.message).replace(/[<>]/g,'')}</pre></body></html>`);
      }
    }
    return res.status(405).json({ error:'Use POST' });
  }
  if (req.method !== 'POST') return res.status(405).json({ error:'Method not allowed' });

  // Auth: Firebase bearer
  const authH = req.headers.authorization || '';
  const m = authH.match(/^Bearer\s+(.+)$/i);
  if (!m) return res.status(401).json({ error:'Missing bearer token' });
  let claims;
  try { claims = await verifyFirebaseIdToken(m[1], projectId); }
  catch (e) { return res.status(401).json({ error:'Invalid token: '+e.message }); }
  const email = (claims.email||'').toLowerCase();
  if (!claims.email_verified || (allowed.length && !allowed.includes(email))) {
    return res.status(403).json({ error:'Not allowed: '+email });
  }

  let body;
  try { if (req.body && typeof req.body === 'object') body = req.body;
    else { const chunks=[]; for await (const c of req) chunks.push(c); body = JSON.parse(Buffer.concat(chunks).toString('utf8')||'{}'); }
  } catch { return res.status(400).json({ error:'Bad JSON body' }); }

  const action = body?.action;
  try {
    switch (action) {
      case 'ping': return res.json({ ok:true, ts: Date.now() });
      case 'list_connectors': return res.json({ ok:true, items: await listConnectors(repo, branch, ghToken) });
      case 'get_connector': {
        const c = await getConnector(repo, branch, ghToken, body.id);
        return res.json({ ok:true, connector: c ? _publicConnector(c) : null });
      }
      case 'add_connector': {
        const cfg = body.config || {};
        if (!cfg.mcp_url && !cfg.virtual_platform) return res.status(400).json({ error:'mcp_url required' });
        cfg.status = cfg.status || 'disconnected';
        const saved = await saveConnector(repo, branch, ghToken, cfg, `mcp: add connector ${cfg.name||cfg.id||''}`);
        return res.json({ ok:true, id: saved.id, connector: _publicConnector(saved) });
      }
      case 'update_connector': {
        const cur = await getConnector(repo, branch, ghToken, body.id);
        if (!cur) return res.status(404).json({ error:'Not found' });
        const next = { ...cur, ...(body.patch||{}), id: cur.id };
        const saved = await saveConnector(repo, branch, ghToken, next, `mcp: update ${cur.id}`);
        return res.json({ ok:true, connector: _publicConnector(saved) });
      }
      case 'remove_connector': return res.json(await removeConnector(repo, branch, ghToken, body.id));
      case 'connect': {
        const cfg = await getConnector(repo, branch, ghToken, body.id);
        if (!cfg) return res.status(404).json({ error:'Not found' });
        // Virtual platforms don't speak MCP JSON-RPC. Re-run their
        // platform-specific connect/refresh instead of POSTing to their
        // REST root (which would 405).
        if (cfg.virtual_platform === 'composio') {
          const tokFile = await readJson(repo, branch, `${DIR_TOKENS}/${cfg.id}.json`, ghToken, {}) || {};
          const apiKey = decryptSecret(tokFile.api_key_enc);
          if (!apiKey) return res.status(400).json({ error:'Composio: API key missing. Re-add the platform.' });
          try {
            const refreshed = await composioConnect(repo, branch, ghToken, apiKey);
            return res.json({ ok:true, connector: refreshed, tools: refreshed.tools_cache || [] });
          } catch (e) {
            return res.status(502).json({ error: String(e.message||e), connector: e.connector || null });
          }
        }
        if (cfg.auth?.type === 'oauth2') {
          const tokFile = await readJson(repo, branch, `${DIR_TOKENS}/${cfg.id}.json`, ghToken, {}) || {};
          if (!tokFile.access_token_enc) {
            const origin = body.redirect_origin || (req.headers.origin || '');
            const r = await getAuthUrl(repo, branch, ghToken, cfg, origin);
            return res.json({ ok:true, needs_oauth:true, ...r });
          }
        }
        try {
          await mcpInitialize(repo, branch, ghToken, cfg, { fresh: true });
          const tools = await mcpListTools(repo, branch, ghToken, cfg);
          cfg.tools_cache = tools;
          cfg.status = 'connected';
          cfg.last_connected = new Date().toISOString();
          cfg.last_error = '';
          await writeConnectorJson(repo, branch, cfg, `mcp: connected ${cfg.id}`, ghToken);
          return res.json({ ok:true, connector: _publicConnector(cfg), tools });
        } catch (e) {
          cfg.status = 'failed'; cfg.last_error = String(e.message||e);
          try { await writeConnectorJson(repo, branch, cfg, `mcp: connect failed ${cfg.id}`, ghToken); } catch {}
          return res.status(502).json({ error: cfg.last_error });
        }
      }
      case 'list_tools': {
        const tools = await agentListTools(repo, branch, ghToken, body.id);
        return res.json({ ok:true, tools });
      }
      case 'call_tool': {
        const result = await agentCallTool(repo, branch, ghToken, body.id, body.tool_name, body.tool_args || {});
        return res.json({ ok:true, result });
      }
      case 'get_auth_url': {
        const cfg = await getConnector(repo, branch, ghToken, body.id);
        if (!cfg) return res.status(404).json({ error:'Not found' });
        const origin = body.redirect_origin || req.headers.origin || '';
        const r = await getAuthUrl(repo, branch, ghToken, cfg, origin);
        return res.json({ ok:true, ...r });
      }
      case 'refresh_token': {
        const cfg = await getConnector(repo, branch, ghToken, body.id);
        if (!cfg) return res.status(404).json({ error:'Not found' });
        const tokFile = await readJson(repo, branch, `${DIR_TOKENS}/${cfg.id}.json`, ghToken, {}) || {};
        const newT = await _oauthRefresh(repo, branch, ghToken, cfg, tokFile);
        return res.json({ ok: !!newT });
      }
      case 'add_external_platform': {
        const platform = String(body.platform||'').toLowerCase();
        if (platform === 'composio') {
          try {
            const connector = await composioConnect(repo, branch, ghToken, body.api_key);
            return res.json({ ok:true, connector, tools: connector.tools_cache || [] });
          } catch (e) {
            return res.status(502).json({ error: String(e.message||e), connector: e.connector || null });
          }
        }
        if (platform === 'smithery') {
          if (!body.mcp_url) return res.status(400).json({ error:'Smithery: falta mcp_url' });
          const cfg = { id:'smithery_'+safeId(body.name||Date.now()), name: body.name||'Smithery MCP', icon:'🔵', mcp_url: body.mcp_url, auth:{ type: body.api_key ? 'api_key_header':'none', api_key_header_name: body.header_name||'Authorization', api_key_value: body.api_key||null }, status:'disconnected' };
          const saved = await saveConnector(repo, branch, ghToken, cfg, `mcp: smithery ${cfg.id}`);
          return res.json({ ok:true, connector: _publicConnector(saved) });
        }
        return res.status(400).json({ error:'Unknown platform' });
      }
      case 'composio_list_apps': {
        try { return res.json({ ok:true, ...(await composioListApps(repo, branch, ghToken, body.user_id || null)) }); }
        catch (e) { return res.status(502).json({ error: String(e.message||e) }); }
      }
      case 'composio_initiate_connect': {
        try {
          const r = await composioInitiateConnect(repo, branch, ghToken, body.slug, body.user_id || null, body.redirect_origin || req.headers.origin || '');
          return res.json(r);
        } catch (e) { return res.status(502).json({ error: String(e.message||e) }); }
      }
      case 'composio_disconnect_app': {
        try { return res.json(await composioDisconnectApp(repo, branch, ghToken, body.connected_account_id)); }
        catch (e) { return res.status(502).json({ error: String(e.message||e) }); }
      }
      case 'composio_get_user_id': {
        try { return res.json({ ok:true, user_id: await _composioUserId(repo, branch, ghToken, null) }); }
        catch (e) { return res.status(502).json({ error: String(e.message||e) }); }
      }
      case 'composio_set_user_id': {
        try { return res.json({ ok:true, user_id: await _composioSetUserId(repo, branch, ghToken, body.user_id) }); }
        catch (e) { return res.status(502).json({ error: String(e.message||e) }); }
      }
      case 'composio_status': {
        try { return res.json(await composioStatus(repo, branch, ghToken)); }
        catch (e) { return res.status(502).json({ error: String(e.message||e) }); }
      }
      case 'diag_connector': {
        try { return res.json({ ok:true, report: await diagConnector(repo, branch, ghToken, body.id) }); }
        catch (e) { return res.status(502).json({ error: String(e.message||e) }); }
      }
      /* ---- Connections Hub ---- */
      case 'hub_catalog': {
        try { return res.json({ ok:true, ...(await hubCatalog(repo, branch, ghToken, body.query || '')) }); }
        catch (e) { return res.status(502).json({ error: String(e.message||e) }); }
      }
      case 'hub_install': {
        try {
          const r = await hubInstall(repo, branch, ghToken, {
            catalog_id: body.catalog_id, method_index: body.method_index,
            api_key: body.api_key, url: body.url,
            redirect_origin: body.redirect_origin || req.headers.origin || ''
          });
          return res.json(r);
        } catch (e) { return res.status(502).json({ error: String(e.message||e) }); }
      }
      case 'hub_install_pack': {
        try {
          const r = await hubInstallPack(repo, branch, ghToken, {
            pack_id: body.pack_id, keys: body.keys || {}, urls: body.urls || {},
            redirect_origin: body.redirect_origin || req.headers.origin || ''
          });
          return res.json(r);
        } catch (e) { return res.status(502).json({ error: String(e.message||e) }); }
      }
      case 'hub_import_json': {
        try { return res.json(await hubImportJson(repo, branch, ghToken, { json: body.json, auto_connect: body.auto_connect !== false })); }
        catch (e) { return res.status(400).json({ error: String(e.message||e) }); }
      }
      case 'hub_export': {
        try { return res.json(await hubExport(repo, branch, ghToken)); }
        catch (e) { return res.status(502).json({ error: String(e.message||e) }); }
      }
      case 'hub_search_smithery': {
        try { return res.json(await hubSearchSmithery({ q: body.q, api_key: body.api_key })); }
        catch (e) { return res.status(502).json({ error: String(e.message||e) }); }
      }
      case 'hub_research': {
        try {
          const r = await hubResearch(repo, branch, ghToken, {
            catalog_id: body.catalog_id, name: body.name,
            provider: body.provider, model: body.model,
            user_keys: body.user_keys || {}
          });
          return res.json(r);
        } catch (e) { return res.status(502).json({ error: String(e.message||e) }); }
      }
      case 'hub_apply_research': {
        try { return res.json(await hubApplyResearch(repo, branch, ghToken, { catalog_id: body.catalog_id, update_connector: !!body.update_connector })); }
        catch (e) { return res.status(502).json({ error: String(e.message||e) }); }
      }
      default: return res.status(400).json({ error:'Unknown action' });
    }
  } catch (e) {
    console.error('[admin-mcp] error', e);
    return res.status(500).json({ error: String(e.message||e) });
  }
}
