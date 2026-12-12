// lib/net-guard.js — v225 · LA GUARDA DE RED: descargas del servidor a direcciones que elige OTRO
// ============================================================================
// Cuando el servidor baja una dirección que no ha escrito el dueño —la pide una página abierta en el Browser Lab, la da un usuario
// final, viene en una redirección— esa dirección puede apuntar HACIA DENTRO: al propio Bytgon por el bucle local (donde una
// petición sin cabeceras de proxy es «el dueño»), a los otros servicios de la máquina o a la red del proveedor. Antes se miraba solo
// el primer nombre y luego se seguían las redirecciones a ciegas.
//
// Aquí cada salto se valida igual:
//   1 · solo http y https, sin usuario:contraseña en la dirección;
//   2 · el nombre se resuelve UNA vez y TODAS sus direcciones tienen que ser públicas (si no resuelve, no se pasa: falla cerrado);
//   3 · la conexión se hace a ESA dirección ya comprobada (el nombre no se vuelve a resolver: adiós al cambio de DNS a mitad);
//   4 · las redirecciones se siguen a mano, volviendo al punto 1 en cada una;
//   5 · a las direcciones de la propia máquina solo se llega por los puertos web (80 y 443), donde hay un proxy delante que marca la
//       petición como «de fuera»;
//   6 · hay tope de tiempo y de tamaño (también después de descomprimir).
//
//   safeFetch(url, opts)   → { ok, status, headers:{get}, buffer, finalUrl, contentType, hops }     (todo en memoria, con tope)
//                            opts: method, headers, body, timeoutMs, maxBytes, maxRedirects, ownPorts, allowOrigins
//   safeStream(url, opts)  → { status, headers:{get}, stream, finalUrl, contentType, hops }         (para escribir a disco)
//   checkUrl(url, opts)    → { url, addresses }   o lanza GuardError                                (validar sin descargar)
//   classifyIp(ip)         → { ok:true, family } | { ok:false, why }
// Errores: GuardError con .code = 'blocked' | 'bad-url' | 'unresolved' | 'too-many-redirects' | 'too-large' | 'timeout' | 'network'.
// ============================================================================
import dns from 'node:dns';
import net from 'node:net';
import os from 'node:os';
import http from 'node:http';
import https from 'node:https';
import zlib from 'node:zlib';

export const GUARD_BUILD = '225.0';
export const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0 Safari/537.36 Bytgon/1.0';

export class GuardError extends Error {
  constructor(code, message, extra) { super(message); this.name = 'GuardError'; this.code = code; if (extra) Object.assign(this, extra); }
}
const blocked = (why, host) => new GuardError('blocked', 'Destino bloqueado: ' + why + (host ? ' (' + String(host).slice(0, 80) + ')' : '') + '.', { why });

/* ───────────────────────────── clasificar una dirección IP ───────────────────────────── */
function v4num(ip) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(String(ip)); if (!m) return null;
  const p = m.slice(1).map(Number); if (p.some((x) => x > 255)) return null;
  return ((p[0] * 256 + p[1]) * 256 + p[2]) * 256 + p[3];
}
const V4_BLOCKS = [
  ['0.0.0.0', 8, 'dirección «esta red»'], ['10.0.0.0', 8, 'red privada'], ['100.64.0.0', 10, 'red compartida del proveedor'],
  ['127.0.0.0', 8, 'bucle local'], ['169.254.0.0', 16, 'enlace local (metadatos del proveedor)'], ['172.16.0.0', 12, 'red privada'],
  ['192.0.0.0', 24, 'rango reservado'], ['192.0.2.0', 24, 'rango de documentación'], ['192.88.99.0', 24, 'rango reservado'],
  ['192.168.0.0', 16, 'red privada'], ['198.18.0.0', 15, 'rango de pruebas'], ['198.51.100.0', 24, 'rango de documentación'],
  ['203.0.113.0', 24, 'rango de documentación'], ['224.0.0.0', 4, 'multidifusión'], ['240.0.0.0', 4, 'rango reservado'],
].map(([base, bits, why]) => ({ base: v4num(base), size: 2 ** (32 - bits), why }));
function classifyV4(ip) {
  const n = v4num(ip); if (n == null) return { ok: false, why: 'dirección no válida' };
  for (const b of V4_BLOCKS) if (n >= b.base && n < b.base + b.size) return { ok: false, why: b.why };
  return { ok: true, family: 4 };
}
/** IPv6 en texto → 8 grupos de 16 bits, o null. Admite «::» y cola IPv4 con puntos. */
export function expand6(ip) {
  let s = String(ip || '').trim().toLowerCase(); if (!s) return null;
  if (s[0] === '[' && s[s.length - 1] === ']') s = s.slice(1, -1);
  const z = s.indexOf('%'); if (z >= 0) s = s.slice(0, z);            // zona («%eth0»)
  if (!/^[0-9a-f:.]+$/.test(s) || s.indexOf(':') < 0) return null;
  let tail = [];
  const lastColon = s.lastIndexOf(':'); const last = s.slice(lastColon + 1);
  if (last.indexOf('.') >= 0) { const n = v4num(last); if (n == null) return null; tail = [Math.floor(n / 65536), n % 65536]; s = s.slice(0, lastColon + 1) + '0:0'; }
  const dbl = s.split('::'); if (dbl.length > 2) return null;
  const head = dbl[0] ? dbl[0].split(':') : []; const rest = dbl.length === 2 ? (dbl[1] ? dbl[1].split(':') : []) : null;
  let groups;
  if (rest === null) groups = head;
  else { const fill = 8 - head.length - rest.length; if (fill < 1) return null; groups = head.concat(new Array(fill).fill('0'), rest); }
  if (groups.length !== 8) return null;
  const out = groups.map((g) => (/^[0-9a-f]{1,4}$/.test(g) ? parseInt(g, 16) : NaN)); if (out.some((x) => Number.isNaN(x))) return null;
  if (tail.length) { out[6] = tail[0]; out[7] = tail[1]; }
  return out;
}
const v4of = (hi, lo) => [hi >> 8, hi & 255, lo >> 8, lo & 255].join('.');
function classifyV6(ip) {
  const h = expand6(ip); if (!h) return { ok: false, why: 'dirección no válida' };
  const zeros = (a, b) => h.slice(a, b).every((x) => x === 0);
  if (zeros(0, 8)) return { ok: false, why: 'dirección sin especificar' };
  if (zeros(0, 7) && h[7] === 1) return { ok: false, why: 'bucle local' };
  if (zeros(0, 5) && h[5] === 0xffff) { const r = classifyV4(v4of(h[6], h[7])); return r.ok ? { ok: true, family: 6, v4: v4of(h[6], h[7]) } : r; }   // ::ffff:a.b.c.d
  if (zeros(0, 6)) return { ok: false, why: 'rango reservado' };                                                 // ::a.b.c.d (en desuso)
  if (h[0] === 0x64 && h[1] === 0xff9b && zeros(2, 6)) { const r = classifyV4(v4of(h[6], h[7])); return r.ok ? { ok: true, family: 6, v4: v4of(h[6], h[7]) } : r; }   // NAT64
  if (h[0] === 0x64 && h[1] === 0xff9b) return { ok: false, why: 'rango reservado' };
  if (h[0] === 0x100 && zeros(1, 4)) return { ok: false, why: 'rango de descarte' };
  if (h[0] === 0x2001 && h[1] < 0x200) return { ok: false, why: 'rango reservado (túneles y pruebas)' };          // 2001::/23 (Teredo…)
  if (h[0] === 0x2001 && h[1] === 0xdb8) return { ok: false, why: 'rango de documentación' };
  if (h[0] === 0x2002) return { ok: false, why: 'túnel 6to4' };
  if ((h[0] & 0xfe00) === 0xfc00) return { ok: false, why: 'red privada' };                                       // fc00::/7
  if ((h[0] & 0xffc0) === 0xfe80) return { ok: false, why: 'enlace local' };                                      // fe80::/10
  if ((h[0] & 0xffc0) === 0xfec0) return { ok: false, why: 'rango reservado' };                                   // fec0::/10
  if ((h[0] & 0xff00) === 0xff00) return { ok: false, why: 'multidifusión' };
  if ((h[0] & 0xe000) !== 0x2000) return { ok: false, why: 'dirección no enrutable' };                            // fuera de 2000::/3
  return { ok: true, family: 6 };
}
/** ¿Se puede conectar a esta IP desde una descarga que no controla el dueño? */
export function classifyIp(ip) {
  let s = String(ip || '').trim(); if (s[0] === '[' && s[s.length - 1] === ']') s = s.slice(1, -1);
  if (net.isIPv4(s)) return classifyV4(s);
  if (net.isIPv6(s)) return classifyV6(s);
  return { ok: false, why: 'dirección no válida' };
}
/** Forma canónica para comparar dos direcciones (IPv4 tal cual; IPv6 expandida; la IPv4 «mapeada» cuenta como IPv4). */
export function canonIp(ip) {
  let s = String(ip || '').trim(); if (s[0] === '[' && s[s.length - 1] === ']') s = s.slice(1, -1);
  if (net.isIPv4(s)) return s;
  const h = expand6(s); if (!h) return s.toLowerCase();
  if (h.slice(0, 5).every((x) => x === 0) && h[5] === 0xffff) return v4of(h[6], h[7]);
  return h.map((x) => x.toString(16)).join(':');
}

/* ───────────────────────────── las direcciones de la propia máquina ───────────────────────────── */
let _own = { at: 0, set: new Set() }; let _ownFn = null;
export function ownAddresses() {
  if (_ownFn) return new Set(Array.from(_ownFn()).map(canonIp));
  if (Date.now() - _own.at < 60000) return _own.set;
  const set = new Set();
  try { const ifs = os.networkInterfaces(); for (const k of Object.keys(ifs)) for (const a of ifs[k] || []) if (a && a.address) set.add(canonIp(a.address)); } catch {}
  _own = { at: Date.now(), set }; return set;
}
const OWN_PORTS = [80, 443];

/* ───────────────────────────── resolver y validar un destino ───────────────────────────── */
let _resolver = null;   // solo para los bancos: (hostname) => Promise<[{ address, family }]>
function lookupAll(hostname) {
  if (_resolver) return Promise.resolve().then(() => _resolver(hostname));
  return dns.promises.lookup(hostname, { all: true, verbatim: true });
}
function parseUrl(url) {
  let u; try { u = new URL(String(url)); } catch { throw new GuardError('bad-url', 'Dirección no válida.'); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new GuardError('bad-url', 'Solo se admiten direcciones http y https.');
  if (u.username || u.password) { u.username = ''; u.password = ''; }
  if (!u.hostname) throw new GuardError('bad-url', 'Dirección sin nombre de servidor.');
  if (u.port === '0') throw new GuardError('bad-url', 'Puerto no válido.');
  return u;
}
function bare(hostname) { const h = String(hostname || ''); return (h[0] === '[' && h[h.length - 1] === ']') ? h.slice(1, -1) : h; }
/**
 * Valida un destino: devuelve { url (URL), port, addresses:[{ address, family }] } con direcciones ya comprobadas (IPv4 primero),
 * o lanza GuardError. `ownPorts` = puertos por los que sí se puede llegar a la propia máquina (los del proxy web).
 */
export async function checkUrl(url, { ownPorts = OWN_PORTS, allowOrigins = null } = {}) {
  const u = parseUrl(url);
  /* un origen que el DUEÑO ha dado por bueno (su propio sitio, con enlace firmado) se admite aunque sea local; lo demás, no */
  const trusted = Array.isArray(allowOrigins) && allowOrigins.indexOf(u.origin) >= 0;
  const host = bare(u.hostname).toLowerCase().replace(/\.$/, '');
  const port = u.port ? Number(u.port) : (u.protocol === 'https:' ? 443 : 80);
  let addrs;
  if (net.isIP(host)) addrs = [{ address: host, family: net.isIPv6(host) ? 6 : 4 }];
  else {
    if (!trusted && (host === 'localhost' || /\.(localhost|local|internal|lan|home|intranet|corp)$/.test(host))) throw blocked('nombre de red interna', host);
    try { addrs = await lookupAll(host); } catch (e) { throw new GuardError('unresolved', 'No se pudo resolver «' + host.slice(0, 80) + '».'); }
    if (!Array.isArray(addrs)) addrs = addrs ? [addrs] : [];
    addrs = addrs.filter((a) => a && a.address);
    if (!addrs.length) throw new GuardError('unresolved', 'No se pudo resolver «' + host.slice(0, 80) + '».');
  }
  const own = ownAddresses();
  for (const a of addrs) {
    a.family = net.isIPv6(bare(a.address)) ? 6 : 4;
    if (trusted) continue;
    const c = classifyIp(a.address);
    if (!c.ok) throw blocked(c.why, host);                                    /* una sola dirección interna invalida el nombre entero */
    if (own.has(canonIp(a.address)) && ownPorts.indexOf(port) < 0) throw blocked('un servicio interno de este mismo servidor', host + ':' + port);
  }
  addrs.sort((x, y) => x.family - y.family);
  return { url: u, port, addresses: addrs };
}

/* ───────────────────────────── una petición a UNA dirección ya comprobada ───────────────────────────── */
function requestOnce(u, addr, port, { method, headers, body, deadline }) {
  return new Promise((resolve, reject) => {
    const left = deadline - Date.now(); if (left <= 0) return reject(new GuardError('timeout', 'Tiempo agotado.'));
    const isTls = u.protocol === 'https:'; const mod = isTls ? https : http;
    const host = bare(u.hostname);
    const pinned = (hostname, opts, cb) => { if (typeof opts === 'function') { cb = opts; opts = {}; } if (opts && opts.all) cb(null, [{ address: addr.address, family: addr.family }]); else cb(null, addr.address, addr.family); };
    const h = Object.assign({}, headers); h.Host = u.host;
    if (body != null && h['Content-Length'] == null && h['content-length'] == null) h['Content-Length'] = Buffer.byteLength(body);
    let done = false; const fin = (fn, v) => { if (done) return; done = true; clearTimeout(timer); fn(v); };
    let req;
    try {
      req = mod.request({ protocol: u.protocol, hostname: host, port, path: (u.pathname || '/') + (u.search || ''), method, headers: h, lookup: pinned, agent: false,
        ...(isTls && !net.isIP(host) ? { servername: host } : {}) });
    } catch (e) { return reject(new GuardError('network', String(e && e.message || e))); }
    const timer = setTimeout(() => { try { req.destroy(new Error('timeout')); } catch {} fin(reject, new GuardError('timeout', 'Tiempo agotado.')); }, left);
    req.on('socket', (sock) => {
      const check = () => { try { const ra = sock.remoteAddress; if (ra && canonIp(ra) !== canonIp(addr.address)) { req.destroy(new Error('pin')); fin(reject, blocked('la conexión no fue a la dirección comprobada', host)); } } catch {} };
      if (sock.connecting) sock.once('connect', check); else check();
    });
    req.on('response', (res) => fin(resolve, res));
    req.on('error', (e) => fin(reject, e instanceof GuardError ? e : new GuardError('network', String(e && e.message || e).slice(0, 200))));
    if (body != null && method !== 'GET' && method !== 'HEAD') req.write(body);
    req.end();
  });
}
const REDIRECT = new Set([301, 302, 303, 307, 308]);
/**
 * Abre `url` siguiendo redirecciones A MANO y validando cada salto. Devuelve la respuesta final SIN leer:
 *   { status, raw (IncomingMessage), headers:{ get(nombre) }, finalUrl, hops:[url…] }
 */
export async function openSafe(url, { method = 'GET', headers = {}, body = null, timeoutMs = 25000, maxRedirects = 8, ownPorts = OWN_PORTS, allowOrigins = null } = {}) {
  const deadline = Date.now() + Math.min(Math.max(Number(timeoutMs) || 25000, 1000), 120000);
  let cur = String(url); let m = String(method || 'GET').toUpperCase(); let b = body; const hops = [];
  const base = { 'User-Agent': UA, 'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8', 'Accept-Language': 'es-ES,es;q=0.9,en;q=0.8', 'Accept-Encoding': 'gzip, deflate, br' };
  let hdr = Object.assign({}, base, headers);
  for (let i = 0; i <= maxRedirects; i++) {
    const t = await checkUrl(cur, { ownPorts, allowOrigins });
    hops.push(t.url.href);
    let res = null, lastErr = null;
    for (const addr of t.addresses.slice(0, 3)) {
      try { res = await requestOnce(t.url, addr, t.port, { method: m, headers: hdr, body: b, deadline }); break; }
      catch (e) { lastErr = e; if (e instanceof GuardError && (e.code === 'blocked' || e.code === 'timeout')) break; }
    }
    if (!res) throw lastErr || new GuardError('network', 'No se pudo conectar.');
    const loc = res.headers && res.headers.location;
    if (REDIRECT.has(res.statusCode) && loc) {
      try { res.resume(); res.destroy(); } catch {}
      let next; try { next = new URL(String(loc), t.url).href; } catch { throw new GuardError('bad-url', 'Redirección a una dirección no válida.'); }
      if (res.statusCode === 303 || ((res.statusCode === 301 || res.statusCode === 302) && m !== 'GET' && m !== 'HEAD')) {
        m = 'GET'; b = null; hdr = Object.assign({}, hdr); delete hdr['Content-Type']; delete hdr['content-type']; delete hdr['Content-Length']; delete hdr['content-length'];
      }
      try { if (new URL(next).origin !== t.url.origin) { hdr = Object.assign({}, hdr); delete hdr.Authorization; delete hdr.authorization; delete hdr.Cookie; delete hdr.cookie; } } catch {}
      cur = next; continue;
    }
    const H = res.headers || {};
    return { status: res.statusCode, raw: res, headers: { get: (n) => { const v = H[String(n).toLowerCase()]; return v == null ? null : (Array.isArray(v) ? v.join(', ') : String(v)); } }, finalUrl: t.url.href, hops };
  }
  throw new GuardError('too-many-redirects', 'Demasiadas redirecciones.');
}
function decoded(raw, enc) {
  const e = String(enc || '').toLowerCase().trim();
  if (!e || e === 'identity') return raw;
  let z = null;
  if (e === 'gzip' || e === 'x-gzip') z = zlib.createGunzip();
  else if (e === 'deflate') z = zlib.createInflate();
  else if (e === 'br') z = zlib.createBrotliDecompress();
  if (!z) return raw;
  raw.on('error', (err) => z.destroy(err)); raw.pipe(z); return z;
}
/** Como openSafe, pero entrega el cuerpo ya descomprimido como flujo (para escribir a disco con el tope del que llama). */
export async function safeStream(url, opts = {}) {
  const r = await openSafe(url, opts);
  return { status: r.status, headers: r.headers, stream: decoded(r.raw, r.headers.get('content-encoding')), finalUrl: r.finalUrl, contentType: r.headers.get('content-type') || '', hops: r.hops };
}
/** Descarga entera en memoria con tope de tamaño (medido DESPUÉS de descomprimir) y de tiempo. */
export async function safeFetch(url, opts = {}) {
  const maxBytes = Math.min(Math.max(Number(opts.maxBytes) || 40 * 1024 * 1024, 1024), 512 * 1024 * 1024);
  const t0 = Date.now(); const total = Math.min(Math.max(Number(opts.timeoutMs) || 25000, 1000), 120000);
  const r = await openSafe(url, opts);
  const stream = decoded(r.raw, r.headers.get('content-encoding'));
  const buffer = await new Promise((resolve, reject) => {
    const chunks = []; let n = 0; let over = false;
    const timer = setTimeout(() => { try { r.raw.destroy(); } catch {} reject(new GuardError('timeout', 'Tiempo agotado.')); }, Math.max(1000, total - (Date.now() - t0)));
    stream.on('data', (c) => { if (over) return; n += c.length; if (n > maxBytes) { over = true; clearTimeout(timer); try { r.raw.destroy(); } catch {} return reject(new GuardError('too-large', 'La respuesta pasa del tamaño máximo (' + Math.round(maxBytes / 1048576) + ' MB).')); } chunks.push(c); });
    stream.on('end', () => { clearTimeout(timer); if (!over) resolve(Buffer.concat(chunks)); });
    stream.on('error', (e) => { clearTimeout(timer); if (!over) reject(e instanceof GuardError ? e : new GuardError('network', String(e && e.message || e).slice(0, 200))); });
  });
  return { ok: true, status: r.status, headers: r.headers, buffer, finalUrl: r.finalUrl, contentType: r.headers.get('content-type') || '', hops: r.hops };
}

/* solo para los bancos (no hay forma de llegar aquí desde una petición) */
export const __test = { setResolver(fn) { _resolver = fn || null; }, setOwn(fn) { _ownFn = fn || null; _own = { at: 0, set: new Set() }; }, classifyV4, classifyV6 };
