// shield-middleware.js — Escudo Bytgon: puerta Edge para Vercel (PLANTILLA)
// ============================================================================
// ⚠️ Este archivo con ESTE nombre NO hace nada (Vercel lo ignora). Es la
// plantilla de la puerta Edge del nivel 3 BLINDADO. Se activa SOLO si tú:
//   1) Pulsas "Activar puerta Edge" en /shield.html (lo copia a middleware.js), y
//   2) Pones la variable de entorno SHIELD_EDGE=1 en Vercel (doble seguro).
// Desactivar: botón "Desactivar puerta Edge" (borra middleware.js) o quitar la env.
//
// Qué hace activada: antes de cada petición /api/* protegida comprueba tus
// reglas (IPs admitidas / dispositivos registrados). Si no se cumplen → 403.
// Con el Escudo en pausa, nivel <3 o reglas desarmadas → deja pasar TODO.
// Si algo falla internamente → deja pasar (fail-open) salvo modo estricto.
// /api/shield (incluida la recuperación con tu Kit) JAMÁS se bloquea.
// ============================================================================

export const config = { matcher: '/api/:path*' };

const te = new TextEncoder();
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

async function sha256(bytes) { return new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)); }
async function hmac(keyBytes, msg) {
  const k = await crypto.subtle.importKey('raw', keyBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, te.encode(msg)));
}

// Réplica EXACTA de lib/shield-core.js → masterKey() (mismos bytes).
// El secreto derivado usa SOLO CRON_SECRET (privado); FIREBASE_PROJECT_ID es
// público y solo entra como sal en el seed, nunca como clave.
async function masterKey() {
  const explicit = process.env.SHIELD_MASTER_KEY || '';
  if (explicit && explicit.length >= 8) return sha256(te.encode(explicit));
  const secret = process.env.CRON_SECRET || '';
  if (!secret || secret.length < 8) return null;
  const seed = 'bytgon-shield-v1|' + (process.env.FIREBASE_PROJECT_ID || '') + '|' + (process.env.GITHUB_REPO || '');
  const base = await hmac(te.encode(secret), seed);
  return sha256(base);
}
async function policyToken(mk) { return 'bsp_' + hex(await hmac(mk, 'policy|policy-v1')).slice(0, 40); }
async function deviceSign(mk, id) { return hex(await hmac(mk, 'dev|' + id)).slice(0, 32); }
function timingEqual(a, b) { let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i); return r === 0; }

/* ------------------------------- IP / CIDR ------------------------------- */
function ipToLong(ip) {
  const m = String(ip || '').trim().match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return null;
  const p = m.slice(1).map(Number);
  if (p.some((x) => x > 255)) return null;
  return ((p[0] << 24) >>> 0) + (p[1] << 16) + (p[2] << 8) + p[3];
}
function ipMatches(ip, rule) {
  const r = String(rule || '').trim();
  if (!r) return false;
  if (r === ip) return true;
  if (r.includes(':') || ip.includes(':')) return r === ip;
  const [net, bitsStr] = r.split('/');
  if (bitsStr === undefined) return false;
  const bits = parseInt(bitsStr, 10);
  const ipL = ipToLong(ip), netL = ipToLong(net);
  if (ipL === null || netL === null || !(bits >= 0 && bits <= 32)) return false;
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
  return (ipL & mask) === (netL & mask);
}

/* --------------------------- normalización de ruta ------------------------ */
// Igual que lib/shield-core normalizePath: evita bypass con %-encoding, barras
// duplicadas, barra final o mayúsculas.
function normalizePath(raw) {
  let p = String(raw || '').split('?')[0].split('#')[0];
  for (let i = 0; i < 3; i++) { try { const d = decodeURIComponent(p); if (d === p) break; p = d; } catch { break; } }
  p = p.replace(/\\/g, '/').replace(/\/{2,}/g, '/');
  if (p.length > 1) p = p.replace(/\/+$/, '');
  return p.toLowerCase();
}

function edgeIp(request) {
  // En Vercel, x-real-ip lo fija la plataforma (el cliente no puede falsearlo).
  // Si no está, tomamos el ÚLTIMO valor de XFF (resistente a prepend), no el 1º.
  const xr = request.headers.get('x-real-ip');
  if (xr) return xr.trim();
  const xff = request.headers.get('x-forwarded-for') || '';
  const list = xff.split(',').map((s) => s.trim()).filter(Boolean);
  return list.length ? list[list.length - 1] : 'unknown';
}

/* ---------------------------- caché de política --------------------------- */
let _pol = { at: 0, data: null };
let _lastStrict = false; // recordado para poder fail-closed aunque la política no cargue
const POL_TTL = 60_000;

async function getPolicy(origin, mk) {
  const now = Date.now();
  if (_pol.data && now - _pol.at < POL_TTL) return _pol.data;
  const tok = await policyToken(mk);
  const r = await fetch(origin + '/api/shield?action=policy', { headers: { 'X-Shield-Policy': tok } });
  if (!r.ok) throw new Error('policy ' + r.status);
  const data = await r.json();
  _pol = { at: now, data };
  _lastStrict = !!data.strict; // recuerda para poder bloquear si luego la política no carga
  return data;
}

function getCookie(req, name) {
  const raw = req.headers.get('cookie') || '';
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i > -1 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}

const block = (reason) => new Response(JSON.stringify({
  ok: false, shield: true,
  error: 'Escudo Bytgon: acceso bloqueado por tus reglas (' + reason + ').',
  hint: 'Si eres tú: entra desde un dispositivo/IP admitido o usa tu Kit de Recuperación en /shield.html.',
}), { status: 403, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' } });

/* ================================ middleware =============================== */

export default async function middleware(request) {
  let strict = false;
  try {
    if (process.env.SHIELD_EDGE !== '1') return; // interruptor maestro: sin env, no-op total
    const url = new URL(request.url);
    const path = normalizePath(url.pathname);
    if (request.method === 'OPTIONS') return;
    if (path === '/api/shield' || path.startsWith('/api/shield/')) return; // salvavidas: siempre pasa
    strict = _lastStrict; // por si getPolicy falla más abajo
    const mk = await masterKey();
    if (!mk) return;
    const pol = await getPolicy(url.origin, mk);
    strict = !!pol.strict;
    if (!pol.enforce) return;
    if (pol.graceUntil && Date.now() < pol.graceUntil) return;
    if ((pol.neverGated || []).some((p) => path === p || path.startsWith(p + '/'))) return;
    if (!(pol.protectedPaths || []).some((p) => path === p || path.startsWith(p + '/'))) return;
    // El cron interno sigue funcionando siempre:
    const cron = request.headers.get('x-cron-secret');
    if (cron && process.env.CRON_SECRET && cron === process.env.CRON_SECRET) return;

    const checks = [];
    if (pol.devices && pol.devices.enabled) {
      const tok = request.headers.get('x-shield-device') || getCookie(request, 'bshield_dev') || '';
      const [id, sig] = tok.split('.');
      let pass = false;
      if (id && sig && (pol.devices.ids || []).includes(id)) {
        const good = await deviceSign(mk, id);
        pass = good.length === sig.length && timingEqual(good, sig);
      }
      checks.push({ layer: 'dispositivo', pass });
    }
    if (pol.ips && pol.ips.enabled) {
      const ip = edgeIp(request);
      checks.push({ layer: 'ip', pass: (pol.ips.list || []).some((r) => ipMatches(ip, r)) });
    }
    if (!checks.length) return;
    const okAll = checks.every((c) => c.pass), okAny = checks.some((c) => c.pass);
    if (pol.requireAll !== false ? okAll : okAny) return;
    return block(checks.filter((c) => !c.pass).map((c) => c.layer).join('+'));
  } catch {
    // Fail-open: un fallo interno JAMÁS tumba tu Bytgon… salvo que pidieras modo estricto.
    if (strict) return block('error-modo-estricto');
    return;
  }
}
