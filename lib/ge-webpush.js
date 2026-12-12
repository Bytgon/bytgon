// lib/ge-webpush.js — Bytgon Gestoría · v201 · WEB PUSH sin dependencias (RFC 8030 + RFC 8291 + RFC 8292): claves VAPID P-256,
// JWT ES256, cifrado aes128gcm (ECDH + HKDF + AES-128-GCM) y envío al servicio push del navegador (Chrome, Firefox, Safari, Edge;
// también en móvil como PWA). Las claves se guardan en data/gestoria/vapid.json.
import crypto from 'node:crypto'; import fs from 'node:fs'; import path from 'node:path';
const ROOT = () => process.env.BYTGON_PROJECT_ROOT || process.cwd();
const VAPID_FILE = () => path.join(ROOT(), 'data', 'gestoria', 'vapid.json');
const b64u = (buf) => Buffer.from(buf).toString('base64url');
const fromB64u = (s) => Buffer.from(String(s || '').replace(/-/g, '+').replace(/_/g, '/'), 'base64');
/** par de claves VAPID (público sin comprimir 65 bytes, privado 32 bytes) */
export function generateVapid() { const ecdh = crypto.createECDH('prime256v1'); ecdh.generateKeys(); return { publicKey: b64u(ecdh.getPublicKey()), privateKey: b64u(ecdh.getPrivateKey()), created_at: new Date().toISOString() }; }
export function vapidKeys() { try { const k = JSON.parse(fs.readFileSync(VAPID_FILE(), 'utf8')); if (k && k.publicKey && k.privateKey) return k; } catch {} const k = generateVapid(); fs.mkdirSync(path.dirname(VAPID_FILE()), { recursive: true }); fs.writeFileSync(VAPID_FILE(), JSON.stringify(k, null, 2), { mode: 0o600 }); return k; }
function privateKeyObject(keys) { const pub = fromB64u(keys.publicKey); const priv = fromB64u(keys.privateKey); const jwk = { kty: 'EC', crv: 'P-256', x: b64u(pub.subarray(1, 33)), y: b64u(pub.subarray(33, 65)), d: b64u(priv) }; return crypto.createPrivateKey({ key: jwk, format: 'jwk' }); }
/** cabecera Authorization: vapid t=<JWT>, k=<clave pública> */
export function vapidAuth(endpoint, keys, { subject = 'mailto:admin@bytgon.local', ttlSec = 12 * 3600 } = {}) { const aud = new URL(endpoint).origin; const header = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' })); const payload = b64u(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + ttlSec, sub: subject })); const sig = crypto.sign('sha256', Buffer.from(header + '.' + payload), { key: privateKeyObject(keys), dsaEncoding: 'ieee-p1363' }); return `vapid t=${header}.${payload}.${b64u(sig)}, k=${keys.publicKey}`; }
function hkdf(salt, ikm, info, len) { return Buffer.from(crypto.hkdfSync('sha256', ikm, salt, info, len)); }
/** cifra el payload para una suscripción {endpoint, keys:{p256dh, auth}} → { body, headers } (aes128gcm) */
export function encrypt(subscription, payload) {
  const uaPub = fromB64u(subscription.keys.p256dh); const authSecret = fromB64u(subscription.keys.auth); if (uaPub.length !== 65 || authSecret.length !== 16) throw new Error('claves de suscripción no válidas');
  const ecdh = crypto.createECDH('prime256v1'); ecdh.generateKeys(); const asPub = ecdh.getPublicKey(); const shared = ecdh.computeSecret(uaPub);
  const salt = crypto.randomBytes(16); const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0'), uaPub, asPub]); const ikm = hkdf(authSecret, shared, keyInfo, 32);
  const cek = hkdf(salt, ikm, Buffer.from('Content-Encoding: aes128gcm\0'), 16); const nonce = hkdf(salt, ikm, Buffer.from('Content-Encoding: nonce\0'), 12);
  const data = Buffer.concat([Buffer.from(typeof payload === 'string' ? payload : JSON.stringify(payload), 'utf8'), Buffer.from([2])]); const rs = Math.max(data.length + 16 + 1, 4096);
  const cipher = crypto.createCipheriv('aes-128-gcm', cek, nonce); const ct = Buffer.concat([cipher.update(data), cipher.final(), cipher.getAuthTag()]);
  const hdr = Buffer.alloc(16 + 4 + 1); salt.copy(hdr, 0); hdr.writeUInt32BE(rs, 16); hdr[20] = asPub.length; const body = Buffer.concat([hdr, asPub, ct]);
  return { body, headers: { 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', 'Content-Length': String(body.length) } };
}
/** envía una notificación; devuelve { ok, status, gone } (gone=true → la suscripción caducó, hay que borrarla) */
export async function send(subscription, payload, { keys = vapidKeys(), ttl = 86400, urgency = 'normal', topic = null, subject = undefined, timeoutMs = 15000 } = {}) {
  if (!subscription || !subscription.endpoint) return { ok: false, error: 'suscripción sin endpoint' };
  try { const { body, headers } = encrypt(subscription, payload); const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), timeoutMs); const r = await fetch(subscription.endpoint, { method: 'POST', headers: { ...headers, TTL: String(ttl), Urgency: urgency, ...(topic ? { Topic: String(topic).slice(0, 32) } : {}), Authorization: vapidAuth(subscription.endpoint, keys, subject ? { subject } : {}) }, body, signal: ctrl.signal }); clearTimeout(t); const txt = r.ok ? '' : await r.text().catch(() => ''); return { ok: r.ok, status: r.status, gone: r.status === 404 || r.status === 410, error: r.ok ? undefined : (txt || ('HTTP ' + r.status)).slice(0, 200) }; }
  catch (e) { return { ok: false, error: String(e && e.message || e).slice(0, 200) }; }
}
/** autoprueba del cifrado: el receptor (simulado con la clave privada del navegador) debe descifrar el mismo texto */
export function selfTest() { const ua = crypto.createECDH('prime256v1'); ua.generateKeys(); const auth = crypto.randomBytes(16); const sub = { endpoint: 'https://push.example/x', keys: { p256dh: b64u(ua.getPublicKey()), auth: b64u(auth) } }; const msg = JSON.stringify({ title: 'Hola', body: 'prueba ñ€' }); const { body } = encrypt(sub, msg); const salt = body.subarray(0, 16); const rs = body.readUInt32BE(16); const idlen = body[20]; const asPub = body.subarray(21, 21 + idlen); const ct = body.subarray(21 + idlen); const shared = ua.computeSecret(asPub); const ikm = hkdf(auth, shared, Buffer.concat([Buffer.from('WebPush: info\0'), ua.getPublicKey(), asPub]), 32); const cek = hkdf(salt, ikm, Buffer.from('Content-Encoding: aes128gcm\0'), 16); const nonce = hkdf(salt, ikm, Buffer.from('Content-Encoding: nonce\0'), 12); const dec = crypto.createDecipheriv('aes-128-gcm', cek, nonce); dec.setAuthTag(ct.subarray(ct.length - 16)); const plain = Buffer.concat([dec.update(ct.subarray(0, ct.length - 16)), dec.final()]); const out = plain.subarray(0, plain.length - 1).toString('utf8'); return { ok: out === msg && plain[plain.length - 1] === 2 && rs === 4096, decoded: out }; }
export default { generateVapid, vapidKeys, vapidAuth, encrypt, send, selfTest };
