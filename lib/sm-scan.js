// lib/sm-scan.js — 🔎 EL ESCÁNER DE LO QUE VIAJA (v223)
// ============================================================================
// Antes de cerrar una semilla o una actualización, mira CADA archivo que va a
// salir de esta casa y busca dos cosas:
//
//   SECRETOS (paran la construcción)
//     · un valor de TU .env (o de tu entorno) con nombre de clave, contraseña o
//       testigo — la comprobación más fiable: no hay falsos positivos;
//     · un bloque de clave privada (-----BEGIN … PRIVATE KEY-----);
//     · una clave con el formato de un proveedor conocido (Anthropic, OpenAI,
//       Google, GitHub, Slack, AWS, Stripe, Groq, OpenRouter, Telegram…) que no
//       sea un ejemplo;
//     · (v227) una contraseña de aplicación —cuatro grupos de cuatro, como las de
//       Apple o Bluesky— escrita junto a un nombre de contraseña; una sesión
//       guardada (cookies); y todo lo anterior cuando va escondido en base64.
//
//   RASTRO DE ESTA INSTALACIÓN (se informa; no para nada)
//     · los correos de los dueños, el nombre del equipo, los dominios propios,
//       rutas de /home/<usuario>/ y las palabras que el dueño añada en
//       .bytgon-sync/semilla-rastro.json  → { "palabras": ["…"] }
//
// NUNCA devuelve ni escribe el valor encontrado: de cada hallazgo salen el
// archivo, la línea, el tipo y una huella corta (`id`) que sirve para decir
// «esto no es un secreto» (.bytgon-sync/semilla-permitidos.json → { "ids": [] }).
// Sin dependencias. No toca la red. No escribe nada (salvo `permitir()`).
// ============================================================================

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

export const SCAN_BUILD = '227.0';
export const ALLOW_FILE = '.bytgon-sync/semilla-permitidos.json';
export const TRACE_FILE = '.bytgon-sync/semilla-rastro.json';

const TEXT_EXT = /\.(js|mjs|cjs|ts|tsx|jsx|html|htm|json|md|css|txt|sh|py|svg|webmanifest|ya?ml|bat|command|diff|env|example|ini|conf|toml|xml|csv|ps1|rb|php|go|java|kt|gradle|plist|properties)$/i;
const MAX_SCAN_BYTES = 8 * 1024 * 1024;
/* v227 · un archivo «codificado» no es un binario cualquiera: es texto que esconde lo que lleva. Se mira (decodificado). */
const ENCODED_EXT = /\.(b64|base64)$/i;

/* formatos de proveedor (el grupo 1, si existe, es el testigo; si no, toda la coincidencia) */
export const SECRET_RULES = [
  { id: 'clave-privada', que: 'bloque de clave privada', re: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |ENCRYPTED |PGP )?PRIVATE KEY(?: BLOCK)?-----/g, always: true },
  { id: 'anthropic', que: 'clave de Anthropic', re: /\bsk-ant-(?:api|admin|oat)\d{0,2}-[A-Za-z0-9_-]{32,}/g },
  { id: 'openrouter', que: 'clave de OpenRouter', re: /\bsk-or-v1-[a-f0-9]{48,}/g },
  { id: 'openai', que: 'clave de OpenAI', re: /\bsk-(?:proj|svcacct|admin)-[A-Za-z0-9_-]{40,}|\bsk-[A-Za-z0-9]{40,}\b/g },
  { id: 'google', que: 'clave de API de Google', re: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { id: 'github', que: 'testigo de GitHub', re: /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{50,})\b/g },
  { id: 'slack', que: 'testigo de Slack', re: /\bxox[abeprs]-[A-Za-z0-9-]{20,}/g },
  { id: 'aws', que: 'clave de acceso de AWS', re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
  { id: 'stripe', que: 'clave de Stripe', re: /\b(?:sk|rk)_live_[A-Za-z0-9]{20,}\b/g },
  { id: 'groq', que: 'clave de Groq', re: /\bgsk_[A-Za-z0-9]{40,}\b/g },
  { id: 'replicate', que: 'testigo de Replicate', re: /\br8_[A-Za-z0-9]{30,}\b/g },
  { id: 'huggingface', que: 'testigo de Hugging Face', re: /\bhf_[A-Za-z0-9]{30,}\b/g },
  { id: 'resend', que: 'clave de Resend', re: /\bre_[A-Za-z0-9]{8,}_[A-Za-z0-9]{16,}\b/g },
  { id: 'composio', que: 'clave de Composio', re: /\bak_[A-Za-z0-9_-]{20,}\b/g },
  { id: 'telegram', que: 'testigo de un bot de Telegram', re: /\b\d{8,10}:AA[A-Za-z0-9_-]{32,}\b/g },
  { id: 'sendgrid', que: 'clave de SendGrid', re: /\bSG\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{30,}\b/g },
  { id: 'npm', que: 'testigo de npm', re: /\bnpm_[A-Za-z0-9]{36}\b/g },
  { id: 'xai', que: 'clave de xAI', re: /\bxai-[A-Za-z0-9]{60,}\b/g },
  { id: 'vercel', que: 'testigo de Vercel', re: /\bvercel_[A-Za-z0-9]{24,}\b/g },
  /* v227 · una contraseña de aplicación (Apple, Bluesky…: cuatro grupos de cuatro) escrita junto a un nombre de contraseña. Es corta
     y sin mayúsculas: la regla general de abajo no la alcanza. (Una viajó meses en un guion de firma y en un flujo de GitHub.) */
  { id: 'contrasena-de-app', que: 'contraseña de aplicación escrita en el archivo', check: appPassword,
    re: /(?:[Pp][Aa][Ss][Ss](?:[Ww][Oo][Rr][Dd]|[Ww][Dd])?|[Pp][Ww][Dd]|[Cc][Oo][Nn][Tt][Rr][Aa][Ss][Ee](?:[Nn]|ñ|Ñ)[Aa])[A-Za-z0-9_]*["'`]?\s*[:=]\s*["'`]?([a-z0-9]{4}(?:-[a-z0-9]{4}){3})(?![A-Za-z0-9-])/g },
  /* v227 · una sesión guardada: el tarro de cookies que deja una herramienta de publicación. Es una credencial aunque no lo parezca. */
  { id: 'sesion-guardada', que: 'sesión guardada de una cuenta (cookies)', always: true, re: /!ruby\/object:HTTP::Cookie\b|\bname:\s*myac(?:info)\b|\bmyac(?:info)=[A-Za-z0-9]/g },
  /* «nombre de clave = valor largo y con pinta de azar»: cubre a los proveedores sin formato propio */
  { id: 'asignada', que: 'valor asignado a algo que se llama clave, testigo o secreto', generic: true,
    re: /(?:api[_-]?key|apikey|secret|token|passwd|password|bearer|authorization|private[_-]?key|client[_-]?secret|access[_-]?key)["'`]?\s*[:=]\s*["'`]((?:Bearer\s+)?[A-Za-z0-9][A-Za-z0-9_\-./+=]{27,})["'`]/gi },
];

/* lo que delata a un EJEMPLO (no a un secreto) */
const FAKE_RE = /(x{4,}|\.{4,}|0{6,}|1234|abcd|ejemplo|example|sample|demo|test|fake|falso|falsa|dummy|pega|placeholder|your|tu[_-]|mi[_-]|changeme|cambia|redacted|oculto|secreto|secret|token|clave|key|password|contrase|\$\{|<|>|\{\{|%s|process\.env|import\.meta)/i;

export function entropy(s) {
  const f = new Map(); for (const ch of s) f.set(ch, (f.get(ch) || 0) + 1);
  let h = 0; for (const n of f.values()) { const p = n / s.length; h -= p * Math.log2(p); }
  return h;
}
function classes(s) { return (/[a-z]/.test(s) ? 1 : 0) + (/[A-Z]/.test(s) ? 1 : 0) + (/[0-9]/.test(s) ? 1 : 0); }
/** ¿tiene pinta de secreto de verdad? (largo, variado, sin palabras de ejemplo) */
export function looksReal(tok, { generic = false } = {}) {
  const t = String(tok).replace(/^Bearer\s+/i, '');
  if (t.length < 16) return false;
  if (FAKE_RE.test(t)) return false;
  if (/^(.)\1+$/.test(t)) return false;
  if (new Set(t).size < 10) return false;
  if (generic) {
    /* una ruta, una dirección o un identificador con palabras no es un secreto */
    if (/^[a-z]+(?:[-_./][a-z]+)+$/i.test(t)) return false;
    if (/^(?:https?:)?\/\//i.test(t) || t.split('/').length > 3 || /\.(js|json|html|png|md|css|svg)$/i.test(t)) return false;
    if (classes(t) < 3 || !/\d.*\d.*\d/.test(t)) return false;
    return entropy(t) >= 4.0;
  }
  return entropy(t) >= 3.4;
}
/** v227 · ¿es una contraseña de aplicación de verdad? (no un ejemplo: xxxx-…, abcd-…, ni cuatro veces lo mismo) */
export function appPassword(tok) {
  const t = String(tok); const flat = t.replace(/-/g, '');
  if (!/^[a-z0-9]{4}(?:-[a-z0-9]{4}){3}$/.test(t) || FAKE_RE.test(t) || /^(.)\1+$/.test(flat)) return false;
  const g = t.split('-'); if (new Set(g).size < 4) return false;          /* grupos repetidos: un ejemplo */
  return new Set(flat).size >= 8;                                          /* dieciséis caracteres al azar casi nunca repiten tanto */
}
/** v227 · si el texto ENTERO es base64 (un archivo .b64, o un bloque largo sin nada más), lo devuelve decodificado; si no, null. */
export function decodeBase64Blob(text) {
  const t = String(text || '').trim();
  if (t.length < 120 || t.length > MAX_SCAN_BYTES) return null;
  const lines = t.split(/\r?\n/); if (!lines.every((l, i) => /^[A-Za-z0-9+/]+={0,2}$/.test(l) && (i === lines.length - 1 || !l.includes('=')))) return null;
  const flat = lines.join(''); if (flat.length % 4 === 1 || !/[0-9+/=]/.test(flat) || !/[a-z]/.test(flat) || !/[A-Z]/.test(flat)) return null;   /* una palabra larga no es base64 */
  let buf; try { buf = Buffer.from(flat, 'base64'); } catch { return null; }
  if (buf.length < 60 || buf.subarray(0, Math.min(buf.length, 4096)).includes(0)) return null;   /* lo de dentro es binario: no hay texto que mirar */
  const out = buf.toString('utf8'); const bad = (out.match(/\uFFFD/g) || []).length;
  return bad > out.length * 0.02 ? null : out;
}
export function findingId(rel, tok) { return crypto.createHash('sha256').update(rel + '\n' + tok).digest('hex').slice(0, 12); }
function lineOf(text, idx) { let n = 1; for (let i = 0; i < idx; i++) if (text.charCodeAt(i) === 10) n++; return n; }
function mask(tok) { const t = String(tok); return t.slice(0, 4) + '…(' + t.length + ' caracteres)'; }

/* ───────────── lo que sabe esta casa de sí misma ───────────── */

const SECRET_NAME = /(KEY|TOKEN|SECRET|PASSWORD|PASSWD|PASS|PRIVATE|CREDENTIAL|AUTH|SID|WEBHOOK|SIGNING|SALT)/i;
const NOT_SECRET_NAME = /^(PORT|HOST|NODE_ENV|TZ|LANG|PATH|HOME|PWD|SHELL|USER|TERM)$|(_URL|_URI|_DOMAIN|_HOST|_EMAIL|_MODEL|_REGION|_PATH|_DIR|_FILE|_BIN|_ID|_NAME|_ORG|_PROJECT|_MODE|_LEVEL|_TTL|_PORT)$/i;

export function parseEnvText(text) {
  const out = {};
  for (const raw of String(text || '').split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(raw);
    if (!m) continue;
    let v = m[2].trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    else v = v.replace(/\s+#.*$/, '');
    if (v) out[m[1]] = v;
  }
  return out;
}

/** Reúne lo que NO debe viajar de esta instalación. `env` = { NOMBRE: valor } (el .env y el entorno). */
export function houseContext({ root, env = null, extraWords = null, owners = null, hostnames = null } = {}) {
  const ctx = { secrets: [], trace: [] };
  let vars = env;
  if (!vars) {
    vars = {};
    try { Object.assign(vars, parseEnvText(fs.readFileSync(path.join(root, '.env'), 'utf8'))); } catch {}
  }
  const seen = new Set();
  for (const [name, val0] of Object.entries(vars || {})) {
    const val = String(val0 || '').trim();
    if (val.length < 16 || seen.has(val)) continue;
    if (NOT_SECRET_NAME.test(name) && !SECRET_NAME.test(name)) continue;
    if (!SECRET_NAME.test(name) && !(val.length >= 24 && classes(val) >= 3 && entropy(val) >= 4.2)) continue;
    if (/^(true|false|null|undefined)$/i.test(val) || /^https?:\/\//i.test(val) || /^[\w.+-]+@[\w.-]+\.[a-z]{2,}$/i.test(val)) continue;
    seen.add(val); ctx.secrets.push({ name, value: val });
  }
  const tr = new Map();
  const add = (w, que) => { const s = String(w || '').trim(); if (s.length >= 5 && !tr.has(s.toLowerCase())) tr.set(s.toLowerCase(), { word: s, que }); };
  let own = owners;
  if (!own) {
    own = [];
    try { const j = JSON.parse(fs.readFileSync(path.join(root, 'memory/.desktop/owners.json'), 'utf8')); for (const e of (j.emails || j.owners || [])) own.push(typeof e === 'string' ? e : (e && e.email)); for (const d of Object.values(j.devices || {})) if (d && d.email) own.push(d.email); } catch {}
  }
  for (const e of own) if (/@/.test(String(e))) add(e, 'correo de un dueño');
  for (const [name, val] of Object.entries(vars || {})) { if (!/EMAIL/i.test(name)) continue; for (const m of String(val || '').match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g) || []) add(m, 'correo de tu entorno'); }
  const hosts = hostnames || (() => {
    const h = [];
    try { h.push(os.hostname()); } catch {}
    for (const k of ['BYTGON_PUBLIC_URL', 'PUBLIC_URL', 'SITE_URL']) { const v = (vars && vars[k]) || process.env[k]; if (v) { try { h.push(new URL(v).hostname); } catch {} } }
    try { const j = JSON.parse(fs.readFileSync(path.join(root, '.bytgon-sync/instalacion.json'), 'utf8')); for (const k of ['dominio', 'domain', 'host']) if (j && j[k]) h.push(String(j[k]).replace(/^https?:\/\//, '').split('/')[0]); } catch {}
    return h;
  })();
  for (const h of hosts) { const s = String(h || '').toLowerCase(); if (s && !/^(localhost|127\.|0\.0\.0\.0|::1)/.test(s) && /[a-z]/.test(s)) add(s, 'nombre o dominio de este equipo'); }
  let words = extraWords;
  if (!words) { words = []; try { const j = JSON.parse(fs.readFileSync(path.join(root, TRACE_FILE), 'utf8')); if (Array.isArray(j.palabras)) words = j.palabras; } catch {} }
  for (const w of words) add(w, 'palabra de tu lista');
  ctx.trace = [...tr.values()];
  return ctx;
}

export function loadAllowed(root) {
  try { const j = JSON.parse(fs.readFileSync(path.join(root, ALLOW_FILE), 'utf8')); return new Set(Array.isArray(j.ids) ? j.ids.map(String) : []); } catch { return new Set(); }
}
/** «esto no es un secreto»: se recuerda por su huella corta (nunca el valor) */
export function permitir(root, ids = []) {
  const set = loadAllowed(root);
  for (const id of ids) if (/^[a-f0-9]{12}$/.test(String(id))) set.add(String(id));
  const file = path.join(root, ALLOW_FILE);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ nota: 'Hallazgos del escáner de semillas que el dueño marcó como «no es un secreto». Solo huellas, nunca valores.', ids: [...set].sort() }, null, 2));
  return set.size;
}

/* ───────────── el escáner ───────────── */

const HOME_RE = /\/home\/([a-z_][a-z0-9_-]{1,30})\//g;
const HOME_GENERIC = new Set(['user', 'usuario', 'tu', 'tuusuario', 'ubuntu', 'bytgon-demo', 'ejemplo', 'example', 'me', 'you', 'pi', 'runner', 'node', 'app', 'deploy', 'nombre']);

/** Escanea un archivo (ya saneado, tal como viajaría). Devuelve { secrets:[], trace:[] } sin valores. */
export function scanText(rel, text, ctx = { secrets: [], trace: [] }, { allowed = new Set(), ignore = null, inner = false } = {}) {
  const secrets = []; const trace = [];
  const pushSecret = (tok, idx, rule, que) => {
    if (ignore && ignore.has(tok)) return;   /* un valor público conocido (los que el saneado sabe sustituir) */
    const id = findingId(rel, tok);
    if (secrets.some((s) => s.id === id)) return;
    /* de un valor del .env no se enseña ni el principio: basta el nombre de la variable */
    secrets.push({ id, path: rel, line: lineOf(text, idx), rule, que, hint: rule === 'env' ? '(' + String(tok).length + ' caracteres)' : mask(tok), allowed: allowed.has(id) });
  };
  for (const s of ctx.secrets) {
    let i = text.indexOf(s.value);
    while (i >= 0) { pushSecret(s.value, i, 'env', 'el valor de ' + s.name + ' de tu .env'); i = text.indexOf(s.value, i + s.value.length); }
  }
  for (const r of SECRET_RULES) {
    r.re.lastIndex = 0; let m;
    while ((m = r.re.exec(text))) {
      const tok = m[1] || m[0];
      if (!r.always && !(r.check ? r.check(tok) : looksReal(tok, { generic: !!r.generic }))) continue;
      if (ctx.secrets.some((s) => s.value === tok)) continue;
      pushSecret(tok, m.index, r.id, r.que);
      if (secrets.length > 200) break;
    }
  }
  /* v227 · lo que va escondido en base64 se mira decodificado, con las mismas reglas (una sola vez: lo de dentro no se vuelve a abrir) */
  if (!inner) {
    const dec = decodeBase64Blob(text);
    if (dec) for (const s of scanText(rel, dec, { secrets: ctx.secrets, trace: [] }, { allowed, ignore, inner: true }).secrets) {
      if (!secrets.some((x) => x.id === s.id)) secrets.push({ ...s, line: 1, que: s.que + ' (escondido en base64)' });
    }
  }
  if (ctx.trace.length) {
    const low = text.toLowerCase();
    for (const t of ctx.trace) {
      let n = 0, first = -1, i = low.indexOf(t.word.toLowerCase());
      while (i >= 0) { if (first < 0) first = i; n++; i = low.indexOf(t.word.toLowerCase(), i + t.word.length); }
      if (n) trace.push({ path: rel, que: t.que, word: t.word, n, line: lineOf(text, first) });
    }
  }
  { const homes = new Map(); HOME_RE.lastIndex = 0; let m;
    while ((m = HOME_RE.exec(text))) { if (HOME_GENERIC.has(m[1].toLowerCase())) continue; if (/:\/\/\S*$/.test(text.slice(Math.max(0, m.index - 200), m.index))) continue;   /* v257 · dentro de una dirección web (…/home/…) no es una carpeta personal */ const k = '/home/' + m[1] + '/'; const o = homes.get(k) || { n: 0, first: m.index }; o.n++; homes.set(k, o); }
    for (const [k, o] of homes) trace.push({ path: rel, que: 'ruta de una carpeta personal', word: k, n: o.n, line: lineOf(text, o.first) });
  }
  return { secrets, trace };
}

/**
 * Escanea un plan de semilla o de actualización.
 *   plan.entries = [{ path, size, action: 'copy'|'sanitize' }] · plan.generated = [{ path, content }]
 *   read(rel) → Buffer del archivo TAL COMO VIAJA (ya saneado si toca); por defecto lo lee de `root`.
 *   ignore    → Set de valores públicos conocidos que no cuentan (p. ej. los que el saneado sabe sustituir).
 */
export function scanPlan(plan, { root, read = null, ctx = null, allowed = null, onLog = () => {}, sanitize = null, ignore = null } = {}) {
  const C = ctx || houseContext({ root });
  const A = allowed || loadAllowed(root);
  const out = { build: SCAN_BUILD, files: 0, skipped: 0, secrets: [], trace: [], context: { secrets: C.secrets.length, trace: C.trace.length } };
  const one = (rel, buf) => {
    if (!buf || buf.length > MAX_SCAN_BYTES) { out.skipped++; return; }
    /* binario: si en el primer tramo hay un byte nulo, no es texto */
    const head = buf.subarray(0, Math.min(buf.length, 4096)); if (head.includes(0)) { out.skipped++; return; }
    let text = buf.toString('utf8');
    if (sanitize) text = sanitize(rel, text);
    const r = scanText(rel, text, C, { allowed: A, ignore });
    out.files++; out.secrets.push(...r.secrets); out.trace.push(...r.trace);
  };
  let n = 0;
  for (const e of plan.entries || []) {
    if (!TEXT_EXT.test(e.path) && !ENCODED_EXT.test(e.path) && !/(^|\/)\.[A-Za-z0-9_.-]+$/.test(e.path) && path.extname(e.path)) { out.skipped++; continue; }
    let buf = null; try { buf = read ? read(e.path, e) : fs.readFileSync(path.join(root, e.path)); } catch { out.skipped++; continue; }
    one(e.path, buf);
    if (++n % 400 === 0) onLog(`escaneando… ${n}/${(plan.entries || []).length}`);
  }
  for (const g of plan.generated || []) one(g.path, Buffer.from(String(g.content || ''), 'utf8'));
  out.blocking = out.secrets.filter((s) => !s.allowed);
  return out;
}

/** Resumen corto del rastro: por palabra y los archivos que más llevan (para el registro y el resultado) */
export function traceSummary(trace, top = 8) {
  const byWord = new Map(); const byFile = new Map();
  for (const t of trace) {
    const w = byWord.get(t.word) || { word: t.word, que: t.que, n: 0, files: 0 }; w.n += t.n; w.files++; byWord.set(t.word, w);
    byFile.set(t.path, (byFile.get(t.path) || 0) + t.n);
  }
  return {
    hits: trace.reduce((a, t) => a + t.n, 0), files: byFile.size,
    words: [...byWord.values()].sort((a, b) => b.n - a.n).slice(0, 20),
    top: [...byFile.entries()].sort((a, b) => b[1] - a[1]).slice(0, top).map(([p, n]) => ({ path: p, n })),
  };
}

/** Líneas listas para el registro de un trabajo (sin valores) */
export function reportLines(scan, { maxSecrets = 12 } = {}) {
  const L = [];
  const blk = scan.blocking || [];
  if (blk.length) {
    L.push(`⛔ ${blk.length} posible${blk.length === 1 ? '' : 's'} secreto${blk.length === 1 ? '' : 's'} en lo que iba a viajar:`);
    for (const s of blk.slice(0, maxSecrets)) L.push(`   · ${s.path}:${s.line} — ${s.que} [${s.id}]`);
    if (blk.length > maxSecrets) L.push(`   · … y ${blk.length - maxSecrets} más`);
  } else L.push(`🔎 escáner: ${scan.files} archivos de texto revisados · ningún secreto` + (scan.secrets.length ? ` (${scan.secrets.length} marcado${scan.secrets.length === 1 ? '' : 's'} por ti como «no es un secreto»)` : ''));
  const t = traceSummary(scan.trace);
  if (t.hits) L.push(`👣 rastro de esta instalación en lo que viaja: ${t.hits} menciones en ${t.files} archivos (` + t.words.slice(0, 5).map((w) => `«${w.word}» ×${w.n}`).join(' · ') + ') — se informa, no para la construcción');
  return L;
}
