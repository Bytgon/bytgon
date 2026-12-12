// lib/shield-core.js — Escudo Bytgon v1 (núcleo)
// ============================================================================
// Sistema de seguridad por capas 100% OPCIONAL y ADITIVO.
//
// REGLA PRIMORDIAL: si el Escudo no está activado (nivel 0, o sin configurar,
// o en pausa), Bytgon se comporta EXACTAMENTE igual que sin este archivo.
// Nada se borra, nada se limita, ninguna función existente cambia.
//
// Niveles:
//   0 LIBRE     → sin seguridad. Todo como siempre. Ideal para empezar/probar.
//   1 AVISO     → solo avisos en el front (detecta claves en el chat, no bloquea).
//   2 PROTEGIDO → Cofre cifrado de API keys + enmascarado automático en chat.
//   3 BLINDADO  → + confirmaciones (auth fresca / código por email) y reglas
//                 de acceso (dispositivos / IPs) aplicables en servidor/edge.
//
// Almacenamiento: archivos bajo memory/.shield/ en el repo (vía lib/repo-core),
// SIEMPRE cifrados con AES-256-GCM. La clave maestra NUNCA se guarda en el repo:
// sale de la env SHIELD_MASTER_KEY o se deriva de CRON_SECRET/FIREBASE_PROJECT_ID.
// Funciona igual en Vercel, VPS y Desktop (modo local emula GitHub en disco).
//
// Anti-bloqueo (muy importante): el usuario JAMÁS puede quedarse fuera:
//   · Nivel 3 con reglas exige Kit de Recuperación confirmado antes de armarse.
//   · Al armar reglas: el dispositivo/IP actual se auto-incluye + 15 min de gracia.
//   · action=recovery-rollback (exento de todas las puertas) restaura la
//     configuración anterior con un código de un solo uso del Kit.
//   · Si la infraestructura falla, las puertas ABREN (fail-open) salvo que el
//     usuario active explícitamente el modo estricto.
// ============================================================================

import {
  createHmac, createHash, createCipheriv, createDecipheriv,
  randomBytes, scryptSync, timingSafeEqual, randomUUID,
} from 'node:crypto';
import { readFile as repoReadFile, commitFiles } from './repo-core.js';

/* ============================== Entorno ============================== */

export function repoEnv() {
  const token = process.env.GITHUB_TOKEN || '';
  const repo = process.env.GITHUB_REPO || '';
  const branch = process.env.GITHUB_BRANCH || 'main';
  return { token, repo, branch, ok: !!(token && repo) };
}

/* ============================ Clave maestra =========================== */
// Prioridad: SHIELD_MASTER_KEY (recomendado en nivel 3) → derivada de
// CRON_SECRET/FIREBASE_PROJECT_ID (cero configuración, igual que el token
// del Companion). sha256 → 32 bytes exactos.

const SEED_LABEL = 'bytgon-shield-v1';

export function masterKey() {
  const explicit = process.env.SHIELD_MASTER_KEY || '';
  if (explicit && explicit.length >= 8) {
    return createHash('sha256').update(explicit, 'utf8').digest();
  }
  // IMPORTANTE: el secreto derivado SOLO usa CRON_SECRET, que es privado.
  // NUNCA FIREBASE_PROJECT_ID como secreto (es un valor público y haría la
  // clave computable por cualquiera). El project id se usa solo como "sal"
  // no secreta dentro del seed.
  const secret = process.env.CRON_SECRET || '';
  if (!secret || secret.length < 8) return null;
  const seed = SEED_LABEL + '|' + (process.env.FIREBASE_PROJECT_ID || '') + '|' + (process.env.GITHUB_REPO || '');
  const base = createHmac('sha256', secret).update(seed, 'utf8').digest();
  return createHash('sha256').update(base).digest();
}

export function masterKeyInfo() {
  const explicit = !!(process.env.SHIELD_MASTER_KEY && process.env.SHIELD_MASTER_KEY.length >= 8);
  const derived = !explicit && !!(process.env.CRON_SECRET && process.env.CRON_SECRET.length >= 8);
  return { available: !!masterKey(), dedicated: explicit, derived };
}

/* ============================== Cifrado =============================== */
// Formato compacto: "sv1.<iv b64url>.<ct b64url>.<tag b64url>"

const b64u = (buf) => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = (s) => Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64');

export function encryptText(plain, key = masterKey()) {
  if (!key) throw new Error('Escudo: no hay clave maestra disponible (configura CRON_SECRET o SHIELD_MASTER_KEY)');
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([c.update(String(plain), 'utf8'), c.final()]);
  return `sv1.${b64u(iv)}.${b64u(ct)}.${b64u(c.getAuthTag())}`;
}

export function decryptText(box, key = masterKey()) {
  if (!key) throw new Error('Escudo: no hay clave maestra disponible');
  const parts = String(box || '').split('.');
  if (parts.length !== 4 || parts[0] !== 'sv1') throw new Error('Escudo: formato cifrado desconocido');
  const d = createDecipheriv('aes-256-gcm', key, unb64u(parts[1]));
  d.setAuthTag(unb64u(parts[3]));
  return Buffer.concat([d.update(unb64u(parts[2])), d.final()]).toString('utf8');
}

export function hmacHex(data, label = 'sig', key = masterKey()) {
  if (!key) return null;
  return createHmac('sha256', key).update(label + '|' + data, 'utf8').digest('hex');
}

export function sha256Hex(s) { return createHash('sha256').update(String(s), 'utf8').digest('hex'); }

function safeEqualHex(a, b) {
  try {
    const ba = Buffer.from(String(a), 'hex'), bb = Buffer.from(String(b), 'hex');
    return ba.length === bb.length && ba.length > 0 && timingSafeEqual(ba, bb);
  } catch { return false; }
}

/* --------- hashes lentos para códigos (recuperación / email) --------- */
export function slowHash(code, saltHex) {
  const salt = saltHex ? Buffer.from(saltHex, 'hex') : randomBytes(16);
  const h = scryptSync(String(code).trim(), salt, 32, { N: 16384, r: 8, p: 1 });
  return { salt: salt.toString('hex'), hash: h.toString('hex') };
}
export function slowVerify(code, saltHex, hashHex) {
  try { return safeEqualHex(slowHash(code, saltHex).hash, hashHex); } catch { return false; }
}

/* =========================== Almacén cifrado ========================== */
// Cada archivo del Escudo es JSON: { shield:'v1', box:'sv1....' }
// donde box = AES-256-GCM(JSON del contenido real).

const DIR = 'memory/.shield';
export const PATHS = {
  config:   `${DIR}/config.json`,
  vault:    `${DIR}/vault.json`,
  recovery: `${DIR}/recovery.json`,
  codes:    `${DIR}/codes.json`,
  audit:    `${DIR}/audit.json`,
  history:  (seq) => `${DIR}/history/${String(seq).padStart(5, '0')}.json`,
};

const _cache = new Map(); // path -> { at, data }
const CACHE_MS = 15_000;
export function bustCache(path) { if (path) _cache.delete(path); else _cache.clear(); }

export async function loadBox(path, { fresh = false } = {}) {
  const now = Date.now();
  if (!fresh) {
    const c = _cache.get(path);
    if (c && now - c.at < CACHE_MS) return c.data;
  }
  const { token, repo, branch, ok } = repoEnv();
  if (!ok) return null;
  let data = null;
  try {
    const f = await repoReadFile(repo, branch, token, path);
    const wrapper = JSON.parse(f.text || '{}');
    if (wrapper && wrapper.box) data = JSON.parse(decryptText(wrapper.box));
  } catch (e) {
    if (e && e.status === 404) data = null; else throw e;
  }
  _cache.set(path, { at: now, data });
  return data;
}

export async function saveBox(path, data, message) {
  const { token, repo, branch, ok } = repoEnv();
  if (!ok) throw new Error('Escudo: falta GITHUB_TOKEN/GITHUB_REPO para guardar (el Escudo necesita el almacén del repo)');
  const wrapper = { shield: 'v1', note: 'Cifrado AES-256-GCM. La clave NO está en el repo.', box: encryptText(JSON.stringify(data)) };
  await commitFiles(repo, branch, token, [{ path, content: JSON.stringify(wrapper, null, 2) }],
    { message: (message || `shield: actualizar ${path}`).slice(0, 200) });
  _cache.set(path, { at: Date.now(), data });
  return true;
}

/* ============================ Configuración =========================== */

export const LEVELS = { 0: 'LIBRE', 1: 'AVISO', 2: 'PROTEGIDO', 3: 'BLINDADO' };

export function defaultConfig() {
  return {
    schema: 1,
    level: 0,
    paused: false,
    seq: 0,
    updatedAt: null,
    updatedBy: null,
    prevHash: null,
    chat: {
      autoMask: true,        // nivel≥2: enmascara claves detectadas en el chat
      allowSendRaw: true,    // el usuario SIEMPRE puede elegir "enviar sin proteger"
    },
    vault: {
      requireFreshAuthReveal: true,   // revelar una clave exige login reciente (nivel 3)
      requireEmailCodeReveal: false,  // ...y además código por email (opcional)
      agentApply: false,              // el agente puede APLICAR llaves (sin verlas)
    },
    rules: {
      enforce: false,               // puertas de servidor/edge (solo nivel 3)
      strict: false,                // fail-closed si la infraestructura falla (opcional)
      requireAll: true,             // deben cumplirse TODAS las capas activadas
      devices: { enabled: false, list: [] },   // [{id,label,created}]
      ips: { enabled: false, list: [] },       // ["1.2.3.4", "10.0.0.0/8"]
      emailConfirmChanges: false,   // cambios de config exigen código por email
      graceUntil: 0,                // ventana de gracia tras armar (anti-bloqueo)
      protectedPaths: [
        '/api/admin-ai', '/api/admin-save', '/api/admin-repo', '/api/admin-env',
        '/api/admin-vercel', '/api/admin-mcp', '/api/social-keys', '/api/admin-subagents',
        '/api/admin-browser', '/api/upload-zip',
      ],
    },
    recovery: { kitCreatedAt: null, kitConfirmed: false, codesLeft: 0 },
  };
}

// Rutas que JAMÁS se bloquean (anti-bloqueo y funciones básicas):
export const NEVER_GATED = [
  '/api/shield', '/api/ping', '/api/contact', '/api/asset', '/api/owner',
  '/api/desktop-session', '/api/mobile-pair', '/api/github-device',
  '/api/setup-save', '/api/setup-status', '/api/setup-validate', '/api/admin-cron',
];

export async function loadConfig(opts) {
  const data = await loadBox(PATHS.config, opts).catch(() => null);
  if (!data) return { ...defaultConfig(), _missing: true };
  const def = defaultConfig();
  return {
    ...def, ...data,
    chat: { ...def.chat, ...(data.chat || {}) },
    vault: { ...def.vault, ...(data.vault || {}) },
    rules: { ...def.rules, ...(data.rules || {}), devices: { ...def.rules.devices, ...((data.rules || {}).devices || {}) }, ips: { ...def.rules.ips, ...((data.rules || {}).ips || {}) } },
    recovery: { ...def.recovery, ...(data.recovery || {}) },
  };
}

export function configHash(cfg) {
  const { _missing, ...clean } = cfg || {};
  return sha256Hex(JSON.stringify(clean));
}

export async function saveConfig(next, byEmail, message) {
  const prev = await loadConfig({ fresh: true });
  const snapshotSeq = prev.seq || 0;
  // Instantánea de la config anterior (para poder VOLVER ATRÁS siempre)
  if (!prev._missing) {
    await saveBox(PATHS.history(snapshotSeq), prev, `shield: instantánea #${snapshotSeq}`).catch(() => {});
  }
  const { _missing, ...clean } = next;
  clean.seq = snapshotSeq + 1;
  clean.updatedAt = new Date().toISOString();
  clean.updatedBy = byEmail || null;
  clean.prevHash = prev._missing ? null : configHash(prev);
  await saveBox(PATHS.config, clean, message || `shield: config #${clean.seq} (nivel ${clean.level})`);
  return clean;
}

/* =============================== Cofre ================================ */
// vault = { entries: { nombre: { v:'sv1...'|('cp1...' envuelto), kind, envKey,
//   passLayer, hint, note, createdAt, updatedAt } } }
// 'cp1....' = cifrado EXTRA en el navegador con la frase del usuario
// (el servidor jamás ve el valor real de esas entradas).

export async function loadVault(opts) {
  return (await loadBox(PATHS.vault, opts)) || { entries: {} };
}

export function vaultPublicList(vault) {
  const out = [];
  for (const [name, e] of Object.entries(vault.entries || {})) {
    out.push({
      name, kind: e.kind || 'generic', envKey: e.envKey || null,
      passLayer: !!e.passLayer, hint: e.hint || null, note: e.note || null,
      createdAt: e.createdAt || null, updatedAt: e.updatedAt || null,
    });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

export function normalizeVaultName(name) {
  const n = String(name || '').trim().toLowerCase().replace(/[^a-z0-9_.-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
  return n || null;
}

export async function vaultSet({ name, value, kind = 'generic', envKey = null, passLayer = false, note = null }) {
  const n = normalizeVaultName(name);
  if (!n) throw new Error('Nombre de entrada inválido');
  const raw = String(value || '');
  if (!raw) throw new Error('Valor vacío');
  const vault = await loadVault({ fresh: true });
  const prevEntry = vault.entries[n];
  const isClientBlob = raw.startsWith('cp1.');
  vault.entries[n] = {
    v: encryptText(raw), // si es cp1..., queda doblemente cifrado
    kind: ['provider', 'generic', 'social', 'infra'].includes(kind) ? kind : 'generic',
    envKey: envKey ? String(envKey).trim().replace(/[^A-Za-z0-9_]/g, '').slice(0, 80) || null : null,
    passLayer: !!passLayer || isClientBlob,
    hint: (!passLayer && !isClientBlob && raw.length >= 8) ? '…' + raw.slice(-4) : null,
    note: note ? String(note).slice(0, 200) : null,
    createdAt: prevEntry?.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  await saveBox(PATHS.vault, vault, `shield: cofre · guardar "${n}"`);
  return { name: n, updated: !!prevEntry };
}

// Guarda VARIAS entradas en UN solo commit (evita timeouts y rate-limit).
export async function vaultSetMany(items) {
  const vault = await loadVault({ fresh: true });
  const results = [];
  for (const it of (items || [])) {
    const n = normalizeVaultName(it.name);
    const raw = String(it.value || '');
    if (!n) { results.push({ name: it.name, ok: false, error: 'nombre inválido' }); continue; }
    if (!raw) { results.push({ name: n, ok: false, error: 'valor vacío' }); continue; }
    const prevEntry = vault.entries[n];
    const isClientBlob = raw.startsWith('cp1.');
    vault.entries[n] = {
      v: encryptText(raw),
      kind: ['provider', 'generic', 'social', 'infra'].includes(it.kind) ? it.kind : 'generic',
      envKey: it.envKey ? String(it.envKey).trim().replace(/[^A-Za-z0-9_]/g, '').slice(0, 80) || null : null,
      passLayer: !!it.passLayer || isClientBlob,
      hint: (!it.passLayer && !isClientBlob && raw.length >= 8) ? '…' + raw.slice(-4) : null,
      note: it.note ? String(it.note).slice(0, 200) : null,
      createdAt: prevEntry?.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    results.push({ name: n, ok: true, updated: !!prevEntry });
  }
  if (results.some((r) => r.ok)) {
    await saveBox(PATHS.vault, vault, `shield: cofre · importar ${results.filter((r) => r.ok).length} entrada(s)`);
  }
  return results;
}

export async function vaultDelete(name) {
  const n = normalizeVaultName(name);
  const vault = await loadVault({ fresh: true });
  if (!vault.entries[n]) return { deleted: false };
  delete vault.entries[n];
  await saveBox(PATHS.vault, vault, `shield: cofre · borrar "${n}"`);
  return { deleted: true };
}

export async function vaultGetPlain(name) {
  const n = normalizeVaultName(name);
  const vault = await loadVault();
  const e = vault.entries[n];
  if (!e) return null;
  return { name: n, value: decryptText(e.v), passLayer: !!e.passLayer, kind: e.kind, envKey: e.envKey || null };
  // Nota: si passLayer, "value" es el blob cp1... (el servidor no puede ir más allá).
}

/* ========================= Kit de Recuperación ======================== */
// 5 códigos de un solo uso. Solo se guardan hashes lentos.
// El texto plano se muestra UNA vez y se lo lleva el usuario.

export function generateRecoveryCodes(count = 5) {
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // sin caracteres confusos
  const codes = [];
  for (let i = 0; i < count; i++) {
    let c = 'BYT';
    for (let g = 0; g < 3; g++) {
      c += '-';
      for (let k = 0; k < 4; k++) c += alphabet[randomBytes(1)[0] % alphabet.length];
    }
    codes.push(c);
  }
  return codes;
}

export async function recoveryKitNew() {
  const codes = generateRecoveryCodes(5);
  const stored = codes.map((c) => { const { salt, hash } = slowHash(c); return { salt, hash, used: false }; });
  await saveBox(PATHS.recovery, { createdAt: new Date().toISOString(), codes: stored }, 'shield: nuevo kit de recuperación');
  return codes;
}

export async function recoveryConsume(code) {
  const rec = await loadBox(PATHS.recovery, { fresh: true });
  if (!rec || !Array.isArray(rec.codes)) return { ok: false, reason: 'sin-kit' };
  const norm = String(code || '').trim().toUpperCase();
  for (let i = 0; i < rec.codes.length; i++) {
    const c = rec.codes[i];
    if (!c.used && slowVerify(norm, c.salt, c.hash)) {
      rec.codes[i].used = true;
      rec.codes[i].usedAt = new Date().toISOString();
      await saveBox(PATHS.recovery, rec, 'shield: código de recuperación usado');
      return { ok: true, left: rec.codes.filter((x) => !x.used).length };
    }
  }
  return { ok: false, reason: 'código-inválido-o-usado' };
}

export async function recoveryCheck(code) {
  const rec = await loadBox(PATHS.recovery);
  if (!rec || !Array.isArray(rec.codes)) return false;
  const norm = String(code || '').trim().toUpperCase();
  return rec.codes.some((c) => !c.used && slowVerify(norm, c.salt, c.hash));
}

export async function recoveryCodesLeft() {
  const rec = await loadBox(PATHS.recovery);
  if (!rec || !Array.isArray(rec.codes)) return 0;
  return rec.codes.filter((c) => !c.used).length;
}

/* ========================== Códigos por email ========================= */
// 6 dígitos, 10 min, un solo uso, hash lento. Envío con Resend (igual que
// api/contact.js). Si no hay RESEND_API_KEY, la capa de email simplemente
// no está disponible (y la UI lo explica; nunca rompe nada).

const CODE_TTL_MS = 10 * 60_000;

export function emailAvailable() { return !!process.env.RESEND_API_KEY; }

export async function emailCodeSend(toEmail, purpose = 'confirm') {
  if (!emailAvailable()) return { ok: false, reason: 'sin-email' };
  const code = String(100000 + (randomBytes(4).readUInt32BE(0) % 900000));
  const { salt, hash } = slowHash(code);
  const store = (await loadBox(PATHS.codes, { fresh: true })) || { codes: [] };
  const now = Date.now();
  store.codes = (store.codes || []).filter((c) => now - c.at < CODE_TTL_MS); // limpia caducados
  const recent = store.codes.filter((c) => c.to === toEmail && now - c.at < 60_000);
  if (recent.length >= 2) return { ok: false, reason: 'demasiados-envíos' };
  store.codes.push({ to: toEmail, purpose, salt, hash, at: now, used: false });
  await saveBox(PATHS.codes, store, 'shield: código de email emitido');

  const FROM = process.env.SHIELD_FROM_EMAIL || process.env.CONTACT_FROM_EMAIL || 'Bytgon <onboarding@resend.dev>';
  const html = `<div style="font-family:sans-serif;max-width:480px">
    <h2>🛡️ Escudo Bytgon</h2>
    <p>Tu código de confirmación (${purpose}):</p>
    <p style="font-size:32px;letter-spacing:6px;font-weight:bold">${code}</p>
    <p>Caduca en 10 minutos. Si no fuiste tú, alguien intenta cambiar tu seguridad: entra al panel del Escudo.</p></div>`;
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: FROM, to: [toEmail], subject: '🛡️ Código del Escudo Bytgon', html }),
  });
  if (!r.ok) {
    // reintento con remitente de respaldo permitido por Resend
    const r2 = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: 'Bytgon <onboarding@resend.dev>', to: [toEmail], subject: '🛡️ Código del Escudo Bytgon', html }),
    });
    if (!r2.ok) return { ok: false, reason: 'envío-falló' };
  }
  return { ok: true };
}

export async function emailCodeVerify(toEmail, code, purpose = 'confirm') {
  const store = (await loadBox(PATHS.codes, { fresh: true })) || { codes: [] };
  const now = Date.now();
  for (let i = store.codes.length - 1; i >= 0; i--) {
    const c = store.codes[i];
    if (c.to === toEmail && c.purpose === purpose && !c.used && now - c.at < CODE_TTL_MS
        && slowVerify(String(code || '').trim(), c.salt, c.hash)) {
      store.codes[i].used = true;
      await saveBox(PATHS.codes, store, 'shield: código de email verificado');
      return true;
    }
  }
  return false;
}

export async function notifyEmail(toEmail, subject, bodyHtml) {
  if (!emailAvailable() || !toEmail) return { ok: false };
  const FROM = process.env.SHIELD_FROM_EMAIL || process.env.CONTACT_FROM_EMAIL || 'Bytgon <onboarding@resend.dev>';
  try {
    await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: FROM, to: [toEmail], subject, html: bodyHtml }),
    });
    return { ok: true };
  } catch { return { ok: false }; }
}

/* ============================ Dispositivos ============================ */
// token = "<id>.<firma>" donde firma = HMAC(master,'dev|'+id) hex[0:32].
// El id vive en el navegador; la lista de ids admitidos, en la config.

export function deviceSign(id) {
  const h = hmacHex(String(id), 'dev');
  return h ? h.slice(0, 32) : null;
}
export function deviceTokenFor(id) {
  const sig = deviceSign(id);
  return sig ? `${id}.${sig}` : null;
}
export function deviceTokenValid(token) {
  const [id, sig] = String(token || '').split('.');
  if (!id || !sig) return null;
  const good = deviceSign(id);
  if (!good) return null;
  const a = Buffer.from(sig, 'utf8'), b = Buffer.from(good, 'utf8');
  return (a.length === b.length && timingSafeEqual(a, b)) ? id : null;
}
export function newDeviceId() { return randomUUID().replace(/-/g, '').slice(0, 20); }

/* ============================= IP / CIDR ============================== */

function ipToLong(ip) {
  const m = String(ip || '').trim().match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return null;
  const parts = m.slice(1).map(Number);
  if (parts.some((p) => p > 255)) return null;
  return ((parts[0] << 24) >>> 0) + (parts[1] << 16) + (parts[2] << 8) + parts[3];
}

export function ipMatches(ip, rule) {
  const r = String(rule || '').trim();
  if (!r) return false;
  if (r === ip) return true;
  if (r.includes(':') || ip.includes(':')) return r === ip; // IPv6: solo igualdad exacta
  const [net, bitsStr] = r.split('/');
  if (bitsStr === undefined) return false;
  const bits = parseInt(bitsStr, 10);
  const ipL = ipToLong(ip), netL = ipToLong(net);
  if (ipL === null || netL === null || !(bits >= 0 && bits <= 32)) return false;
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
  return (ipL & mask) === (netL & mask);
}

function normIp(v) { return String(v || '').trim().replace(/^::ffff:/i, ''); }
function isPrivateOrLoopback(ip) {
  const v = normIp(ip);
  if (!v) return false;
  if (v === '127.0.0.1' || v === '::1' || v.toLowerCase() === 'localhost') return true;
  if (/^10\./.test(v) || /^192\.168\./.test(v)) return true;
  const m = v.match(/^172\.(\d+)\./); if (m) { const o = +m[1]; if (o >= 16 && o <= 31) return true; }
  if (/^(fc|fd|fe80:)/i.test(v)) return true;
  return false;
}

// IP real resistente a spoofing de X-Forwarded-For: solo confiamos en XFF si el
// peer inmediato (socket) es un proxy local/privado (nginx del mismo host, que
// AÑADE el IP real al FINAL con $proxy_add_x_forwarded_for → tomamos el ÚLTIMO).
// En plataformas serverless (Vercel) sin socket fiable, usamos x-real-ip (que la
// plataforma controla y el cliente no puede falsear) antes que XFF.
export function requestIp(req) {
  const h = req.headers || {};
  const ra = normIp(req.socket && req.socket.remoteAddress);
  const xff = h['x-forwarded-for'] || h['X-Forwarded-For'];
  if (xff && (isPrivateOrLoopback(ra) || !ra)) {
    if (!ra) {
      const xr = h['x-real-ip'];
      if (xr) return normIp(xr); // serverless: x-real-ip lo pone la plataforma
    }
    const list = String(xff).split(',').map(normIp).filter(Boolean);
    if (list.length) return list[list.length - 1];
  }
  if (ra) return ra;
  const xr = h['x-real-ip'];
  return xr ? normIp(xr) : 'unknown';
}

/* ========================= Evaluación de reglas ======================= */
// Devuelve { allow, reason, layer }. Fail-open salvo strict.

// Normaliza una ruta para que las comparaciones no se puedan esquivar con
// %-encoding, barras duplicadas, barra final o mayúsculas (server.js decodifica
// y colapsa al resolver el handler, así que aquí igualamos ese comportamiento).
export function normalizePath(raw) {
  let p = String(raw || '').split('?')[0].split('#')[0];
  for (let i = 0; i < 3; i++) { // decodifica en cascada por si viene doble-encoded
    try { const d = decodeURIComponent(p); if (d === p) break; p = d; } catch { break; }
  }
  p = p.replace(/\\/g, '/').replace(/\/{2,}/g, '/');
  if (p.length > 1) p = p.replace(/\/+$/, '');
  return p.toLowerCase();
}

export function evaluateAccess(cfg, info) {
  try {
    if (!cfg || cfg.paused || (cfg.level | 0) < 3 || !cfg.rules?.enforce) return { allow: true, reason: 'escudo-inactivo' };
    const path = normalizePath(info.path);
    if (!path.startsWith('/api/')) return { allow: true, reason: 'no-api' };
    if (info.method === 'OPTIONS') return { allow: true, reason: 'preflight' };
    if (NEVER_GATED.some((p) => path === p || path.startsWith(p + '/'))) return { allow: true, reason: 'ruta-exenta' };
    const protectedPaths = cfg.rules.protectedPaths || [];
    if (!protectedPaths.some((p) => path === p || path.startsWith(p + '/'))) return { allow: true, reason: 'ruta-no-protegida' };
    if (cfg.rules.graceUntil && Date.now() < cfg.rules.graceUntil) return { allow: true, reason: 'gracia' };
    // El cron interno sigue funcionando siempre (lleva su propio secreto):
    if (info.cronSecret && process.env.CRON_SECRET && info.cronSecret === process.env.CRON_SECRET) {
      return { allow: true, reason: 'cron' };
    }

    const checks = [];
    if (cfg.rules.devices?.enabled) {
      const id = info.deviceToken ? deviceTokenValid(info.deviceToken) : null;
      const listed = id && (cfg.rules.devices.list || []).some((d) => d.id === id);
      checks.push({ layer: 'dispositivo', pass: !!listed });
    }
    if (cfg.rules.ips?.enabled) {
      const pass = (cfg.rules.ips.list || []).some((r) => ipMatches(info.ip || '', r));
      checks.push({ layer: 'ip', pass });
    }
    if (!checks.length) return { allow: true, reason: 'sin-capas-activas' };
    const allPass = checks.every((c) => c.pass);
    const anyPass = checks.some((c) => c.pass);
    const ok = cfg.rules.requireAll ? allPass : anyPass;
    if (ok) return { allow: true, reason: 'reglas-ok' };
    const failed = checks.filter((c) => !c.pass).map((c) => c.layer).join('+');
    return { allow: false, reason: 'bloqueado', layer: failed };
  } catch (e) {
    // Fail-open salvo modo estricto: la seguridad jamás rompe Bytgon por un error interno.
    if (cfg && cfg.rules && cfg.rules.strict) return { allow: false, reason: 'error-estricto' };
    return { allow: true, reason: 'error-failopen' };
  }
}

/* ============================== Auditoría ============================= */
// Cadena de integridad: cada entrada lleva h = sha256(prevH + entrada).

const AUDIT_MAX = 400;

export async function auditLog(action, byEmail, detail = {}) {
  try {
    const log = (await loadBox(PATHS.audit, { fresh: true })) || { chain: [] };
    const prevH = log.chain.length ? log.chain[log.chain.length - 1].h : 'genesis';
    const entry = { at: new Date().toISOString(), action, by: byEmail || null, detail };
    entry.h = sha256Hex(prevH + JSON.stringify({ at: entry.at, action, by: entry.by, detail }));
    log.chain.push(entry);
    if (log.chain.length > AUDIT_MAX) log.chain = log.chain.slice(-AUDIT_MAX);
    await saveBox(PATHS.audit, log, `shield: auditoría · ${action}`);
  } catch { /* la auditoría nunca rompe la operación principal */ }
}

export async function auditList(limit = 100) {
  const log = (await loadBox(PATHS.audit)) || { chain: [] };
  const chain = log.chain.slice(-Math.max(1, Math.min(limit, AUDIT_MAX)));
  // verificación de cadena (los huecos por recorte se toleran)
  let okChain = true;
  for (let i = 1; i < chain.length; i++) {
    const e = chain[i];
    const expect = sha256Hex(chain[i - 1].h + JSON.stringify({ at: e.at, action: e.action, by: e.by, detail: e.detail }));
    if (e.h !== expect) { okChain = false; break; }
  }
  return { entries: chain.reverse(), chainOk: okChain };
}

/* ===================== Token de política (edge/gates) ================== */

export function policyToken() {
  const h = hmacHex('policy-v1', 'policy');
  return h ? 'bsp_' + h.slice(0, 40) : null;
}
